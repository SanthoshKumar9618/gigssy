"""S2: limits on connections, threads and password hashing. No database needed."""

from __future__ import annotations

import runpy
import threading
import time
from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest

from gigssy.config import (
    get_settings,
    positive_int,
    resolve_db_pool_max,
    resolve_direct_database_url,
)
from gigssy.modules.identity.application.passwords import PasswordLogin
from gigssy.modules.identity.infra.adapters import Argon2Passwords, LimitedPasswords, ServerBusy
from gigssy.shared.db import create_async_db_engine, create_sync_db_engine, worker_pool
from gigssy.workers.relay import RELAY_THREADS

BACKEND = Path(__file__).resolve().parents[1]
URL = "postgresql+asyncpg://u:p@127.0.0.1:1/none"


# ---------------------------------------------------------------- settings
def test_numbers_must_be_whole_and_at_least_one() -> None:
    assert positive_int({}, "API_THREADS", 10) == 10
    assert positive_int({"API_THREADS": " 4 "}, "API_THREADS", 10) == 4
    for bad in ("0", "-1", "ten", "2.5"):
        with pytest.raises(ValueError, match="API_THREADS"):
            positive_int({"API_THREADS": bad}, "API_THREADS", 10)


def test_the_pool_is_always_larger_than_the_number_of_threads() -> None:
    assert resolve_db_pool_max({}, 10) == 12
    assert resolve_db_pool_max({"DB_POOL_MAX": "11"}, 10) == 11
    with pytest.raises(ValueError, match="DB_POOL_MAX"):
        resolve_db_pool_max({"DB_POOL_MAX": "10"}, 10)


def test_direct_url_is_optional_and_never_mixed_with_supabase() -> None:
    assert resolve_direct_database_url({}) == ""
    env = {"DATABASE_DIRECT_URL": "postgresql://u:p@h/d"}
    assert resolve_direct_database_url(env) == "postgresql+asyncpg://u:p@h/d"
    assert resolve_direct_database_url({**env, "DB_TARGET": "supabase"}) == ""


# ---------------------------------------------------------------- connections
def _most(pool: Any) -> int:
    return int(pool.size() + pool._max_overflow)


def test_connection_budget_fits_a_100_connection_database_during_a_deploy(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Old and new copies run side by side for a moment, so everything counts twice."""
    for name in ("WEB_CONCURRENCY", "API_THREADS", "DB_POOL_MAX"):
        monkeypatch.delenv(name, raising=False)
    processes = runpy.run_path(str(BACKEND / "gunicorn.conf.py"))["workers"]
    sync = _most(create_sync_db_engine(URL, resolve_db_pool_max({}, 10)).pool)
    small = _most(create_async_db_engine(URL).pool)
    worker = _most(create_sync_db_engine(URL, worker_pool(RELAY_THREADS)).pool)
    assert (processes, sync, small, worker) == (2, 12, 2, 7)  # S4: 4 relay threads
    one_set = processes * (sync + small + 1) + worker  # + 1 = the live chat listener
    assert one_set * 2 == 74  # 80% of 100 is 80


def test_the_app_applies_the_thread_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    from anyio import to_thread
    from fastapi.testclient import TestClient

    from gigssy.main import create_app

    app = create_app(
        replace(get_settings(), app_env="test", database_url=URL, api_threads=4, db_pool_max=5)
    )

    @app.get("/_threads")
    async def threads() -> float:
        return to_thread.current_default_thread_limiter().total_tokens

    with TestClient(app) as client:
        assert client.get("/_threads").json() == 4
    assert _most(app.state.identity.session_factory.kw["bind"].pool) == 5


def test_live_chat_listens_on_the_direct_url(monkeypatch: pytest.MonkeyPatch) -> None:
    from fastapi.testclient import TestClient

    from gigssy import main

    seen: list[str] = []

    class Bridge:
        def __init__(self, dsn: str, _hub: Any) -> None:
            seen.append(dsn)

        async def start(self) -> None: ...
        async def stop(self) -> None: ...

    monkeypatch.setattr(main, "PgNotifyBridge", Bridge)
    base = replace(get_settings(), app_env="test", database_url=URL, database_direct_url="")
    for cfg in (base, replace(base, database_direct_url=URL + "2")):
        with TestClient(main.create_app(cfg)):
            pass
    assert seen == [URL, URL + "2"]


# ---------------------------------------------------------------- password hashing
class SlowHasher(Argon2Passwords):
    """Counts how many checks run at the same time, and how many hashes were made."""

    def __init__(self, seconds: float) -> None:
        self.seconds, self.now, self.most, self.hashes = seconds, 0, 0, 0
        self._lock = threading.Lock()

    def verify(self, password_hash: str, password: str) -> bool:
        with self._lock:
            self.now += 1
            self.most = max(self.most, self.now)
        time.sleep(self.seconds)
        with self._lock:
            self.now -= 1
        return True

    def hash(self, password: str) -> str:
        self.hashes += 1
        return "h"


def test_only_so_many_passwords_are_checked_at_once_and_all_are_served() -> None:
    slow = SlowHasher(0.03)
    limited = LimitedPasswords(slow, 2)
    done: list[bool] = []
    threads = [
        threading.Thread(target=lambda: done.append(limited.verify("h", "p"))) for _ in range(10)
    ]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert done == [True] * 10
    assert slow.most == 2


def test_a_full_queue_says_busy_and_the_slot_comes_back() -> None:
    limited = LimitedPasswords(SlowHasher(0.3), 1, wait_seconds=0.02)
    first = threading.Thread(target=limited.verify, args=("h", "p"))
    first.start()
    time.sleep(0.1)
    with pytest.raises(ServerBusy) as err:
        limited.verify("h", "p")
    assert (err.value.code, err.value.http_status) == ("SERVER_BUSY", 503)
    first.join()
    assert limited.verify("h", "p") is True


def test_a_slot_comes_back_after_an_error() -> None:
    class Broken(SlowHasher):
        def verify(self, password_hash: str, password: str) -> bool:
            raise RuntimeError("boom")

    limited = LimitedPasswords(Broken(0), 1, wait_seconds=0.02)
    for _ in range(2):
        with pytest.raises(RuntimeError):
            limited.verify("h", "p")


def test_a_sign_in_request_makes_no_extra_hash() -> None:
    from gigssy.modules.identity.infra.wiring import build_identity

    identity = build_identity(replace(get_settings(), app_env="test"), lambda: None)  # type: ignore[arg-type]
    identity.hasher = counter = SlowHasher(0)
    login = identity.password_login()
    assert isinstance(login, PasswordLogin) and login.dummy_hash.startswith("$argon2id$")
    assert counter.hashes == 0


# ---------------------------------------------------------------- container
def test_keep_alive_is_longer_than_the_proxys_60_seconds(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("PORT", "9123")
    monkeypatch.setenv("WEB_CONCURRENCY", "1")
    conf = runpy.run_path(str(BACKEND / "gunicorn.conf.py"))
    assert (conf["bind"], conf["workers"]) == ("0.0.0.0:9123", 1)
    assert conf["keepalive"] > 60
