"""A5: after the password, staff enter a code from an authenticator app. Until then no staff page
answers; ten recovery codes for a lost phone; another admin, or the server, resets it."""

from __future__ import annotations

import base64
import threading
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import parse_qs, urlsplit

import pytest
from fastapi.testclient import TestClient

from gigssy import staff_role
from gigssy.config import InsecureConfiguration, get_settings
from gigssy.main import create_app
from gigssy.modules.identity.domain import totp
from tests.test_dpdp import _relay, _sql, _uid, _user

URL = "/admin/v1/second-step"


# ---------------------------------------------------------------- the codes themselves
@pytest.mark.parametrize(
    ("at", "code"),
    [
        (59, "287082"), (1111111109, "081804"), (1111111111, "050471"),
        (1234567890, "005924"), (2000000000, "279037"), (20000000000, "353130"),
    ],
)  # fmt: skip
def test_codes_match_the_examples_in_rfc_6238(at: int, code: str) -> None:
    key = b"12345678901234567890"
    assert totp.code_at(key, totp.step_of(datetime.fromtimestamp(at, UTC))) == code


def test_a_code_counts_one_window_early_or_late_and_only_once() -> None:
    key, now = totp.new_key(), datetime(2026, 12, 31, 12, 0, 10, tzinfo=UTC)
    step = totp.step_of(now)
    for off, ok in ((-2, False), (-1, True), (0, True), (1, True), (2, False)):
        assert (totp.matching_step(key, totp.code_at(key, step + off), now) is not None) is ok
    assert totp.matching_step(key, totp.code_at(key, step), now, after=step) is None
    assert totp.matching_step(key, "١٢٣٤٥٦", now) is None  # other digits: no crash


def test_staging_and_production_do_not_start_without_it() -> None:
    for env in ("staging", "production"):
        with pytest.raises(InsecureConfiguration, match="STAFF_SECOND_STEP=false"):
            replace(
                get_settings(), app_env=env, staff_second_step=False
            ).assert_safe_for_environment()


# ---------------------------------------------------------------- with the database
def _db_ready() -> bool:
    try:
        return bool(_sql("select 1 from pg_tables where tablename = 'staff_second_step'"))
    except Exception:
        return False


needs_db = pytest.mark.skipif(not _db_ready(), reason="no Postgres at migration 0041")


class _Clock:
    ahead = timedelta()

    def now(self) -> datetime:
        return datetime.now(UTC) + self.ahead


@contextmanager
def _client() -> Iterator[Any]:
    app = create_app(replace(get_settings(), app_env="test", staff_second_step=True))
    app.state.identity.clock = _Clock()
    with TestClient(app) as client:
        yield client


def _wait(client: Any, seconds: int = 60) -> None:
    client.app.state.identity.clock.ahead += timedelta(seconds=seconds)


def _code(client: Any, key: str) -> str:
    raw = base64.b32decode(key)
    return totp.code_at(raw, totp.step_of(client.app.state.identity.clock.now()))


def _post(client: Any, who: dict[str, Any], path: str, **body: Any) -> Any:
    return client.post(URL + path, json=body, headers=who["auth"])


def _status(client: Any, who: dict[str, Any]) -> dict[str, Any]:
    r = client.get(URL, headers=who["auth"])
    assert r.status_code == 200, r.text
    out: dict[str, Any] = r.json()
    return out


def _opens(client: Any, who: dict[str, Any]) -> tuple[int, str | None]:
    r = client.get("/admin/v1/kpis", headers=who["auth"])
    return r.status_code, r.json().get("code")


def _set_up(client: Any, who: dict[str, Any], code: str | None = None) -> tuple[str, list[str]]:
    r = _post(client, who, "/setup", **({"code": code} if code else {}))
    assert r.status_code == 200, r.text
    key: str = r.json()["key"]
    done = _post(client, who, "/setup/confirm", code=_code(client, key))
    assert done.status_code == 200, done.text
    return key, done.json()["recovery_codes"]


def _again(client: Any, who: dict[str, Any]) -> dict[str, Any]:
    """A second sign-in of the same person."""
    identity = client.app.state.identity
    from gigssy.modules.identity.application.passwords import _start_session

    with identity._uow() as uow:
        user = uow.users.get(_uid(who))
    pair = _start_session(identity.sessions, identity.tokens, user)
    return who | {
        "refresh_token": pair.refresh_token,
        "auth": {"Authorization": f"Bearer {pair.access_token}"},
    }


def _refreshed(client: Any, who: dict[str, Any]) -> dict[str, Any]:
    r = client.post("/v1/auth/refresh", json={"refresh_token": who["refresh_token"]})
    assert r.status_code == 200, r.text
    return who | r.json() | {"auth": {"Authorization": f"Bearer {r.json()['access_token']}"}}


def _audit(who: dict[str, Any]) -> list[str]:
    rows = _sql(
        "select action from ops.audit_log where entity_id = $1 and action like 'staff.%' "
        "order by id",
        _uid(who),
    )
    return [r["action"] for r in rows]


@needs_db
def test_every_staff_endpoint_is_closed_until_the_code() -> None:
    """Read from the app itself, so an endpoint added later is covered too."""
    with _client() as client:
        me = _user(client, "Closed Charu", "admin")
        checked = 0
        for path, methods in client.app.openapi()["paths"].items():
            if not path.startswith(("/admin/v1", "/internal")) or path.startswith(URL):
                continue
            url = path
            for part in [p for p in path.split("/") if p.startswith("{")]:
                url = url.replace(part, str(uuid.uuid4()))
            for method in methods:
                r = client.request(method, url, headers=me["auth"])
                assert (r.status_code, r.json()["code"]) == (403, "SECOND_STEP_NEEDED"), path
                checked += 1
        assert checked > 60


@needs_db
def test_set_up_then_the_code_at_the_next_sign_in() -> None:
    with _client() as client:
        me = _user(client, "Setup Sana", "reviewer")
        assert _status(client, me) == {
            "required": True, "set_up": False, "passed": False, "recovery_codes_left": 0
        }  # fmt: skip
        start = _post(client, me, "/setup").json()
        link = urlsplit(start["link"])
        assert (link.scheme, link.netloc) == ("otpauth", "totp")
        assert parse_qs(link.query)["secret"] == [start["key"]]
        assert parse_qs(link.query)["issuer"] == ["Gigssy staff (test)"]
        assert _post(client, me, "/setup/confirm", code="000000").status_code == 422
        assert _opens(client, me)[0] == 403  # started is not set up

        key, codes = _set_up(client, me)
        assert len(set(codes)) == 10
        assert _opens(client, me) == (200, None)
        # A refresh keeps it; the app and other sign-ins don't have it.
        me = _refreshed(client, me)
        assert _opens(client, me)[0] == 200
        other = _again(client, me)
        assert _opens(client, other) == (403, "SECOND_STEP_NEEDED")
        assert client.get("/v1/me", headers=other["auth"]).status_code == 200
        # The code that set it up can't be used again; the next one can, once.
        used = _code(client, key)
        assert _post(client, other, "/verify", code=used).json()["code"] == "SECOND_STEP_WRONG_CODE"
        _wait(client)
        code = _code(client, key)
        assert _post(client, other, "/verify", code=f"{code[:3]} {code[3:]}").status_code == 204
        assert _opens(client, other)[0] == 200
        assert _post(client, _again(client, me), "/verify", code=code).status_code == 422

        # Nothing readable in the database.
        row = _sql("select key_enc from identity.staff_second_step where user_id = $1", _uid(me))[0]
        assert key.encode() not in bytes(row["key_enc"])
        _relay(client)
        inbox = _sql(
            "select title from notify.inbox where user_id = $1 and type = 'second_step_changed'",
            _uid(me),
        )
        assert [r["title"] for r in inbox] == ["Your staff sign-in code is set up"]
        assert _audit(me) == ["staff.second_step_set_up"]


@needs_db
def test_it_is_asked_again_after_twelve_hours_and_ends_with_the_sign_out() -> None:
    with _client() as client:
        me = _user(client, "Twelve Tara", "admin")
        _set_up(client, me)
        _wait(client, 11 * 3600)
        assert _opens(client, me)[0] == 200
        _wait(client, 2 * 3600)
        assert _opens(client, me) == (403, "SECOND_STEP_NEEDED")
        assert not _status(client, me)["passed"]

        out = client.post("/v1/auth/logout", json={"refresh_token": me["refresh_token"]})
        assert out.status_code == 204
        assert _opens(client, me)[0] == 401  # the access token alone is worth nothing now


@needs_db
def test_a_recovery_code_works_once_and_new_ones_replace_the_old() -> None:
    with _client() as client:
        me = _user(client, "Recovery Rhea", "admin")
        key, codes = _set_up(client, me)
        other = _again(client, me)
        assert _post(client, other, "/verify", code=codes[0].lower()).status_code == 204
        assert _status(client, other)["recovery_codes_left"] == 9
        assert _post(client, _again(client, me), "/verify", code=codes[0]).status_code == 422

        _wait(client)
        fresh = _post(client, me, "/recovery-codes", code=_code(client, key))
        assert fresh.status_code == 200
        assert _status(client, me)["recovery_codes_left"] == 10
        assert _post(client, _again(client, me), "/verify", code=codes[1]).status_code == 422
        new = fresh.json()["recovery_codes"][0]
        assert _post(client, _again(client, me), "/verify", code=new).status_code == 204
        assert "staff.recovery_code_used" in _audit(me)


@needs_db
def test_five_wrong_codes_stop_it_for_fifteen_minutes() -> None:
    with _client() as client:
        me = _user(client, "Locked Leela", "reviewer")
        key, codes = _set_up(client, me)
        _wait(client)
        thief = _again(client, me)
        # At the same moment: none of the guesses may be lost in the count.
        seen: list[int] = []
        tries = [
            threading.Thread(
                target=lambda: seen.append(
                    _post(client, thief, "/verify", code="AAAAA-AAAAA").status_code
                )
            )
            for _ in range(5)
        ]
        for t in tries:
            t.start()
        for t in tries:
            t.join()
        assert seen == [422] * 5
        for good in (_code(client, key), codes[0]):
            r = _post(client, thief, "/verify", code=good)
            assert (r.status_code, r.json()["code"]) == (429, "SECOND_STEP_LOCKED")
        _wait(client, 16 * 60)
        assert _post(client, thief, "/verify", code=_code(client, key)).status_code == 204


@needs_db
def test_a_new_phone_needs_the_old_code_and_closes_the_other_consoles() -> None:
    with _client() as client:
        me = _user(client, "Moving Mira", "admin")
        key, _ = _set_up(client, me)
        other = _again(client, me)
        _wait(client)
        assert _post(client, other, "/verify", code=_code(client, key)).status_code == 204
        assert _post(client, me, "/setup").status_code == 422  # an open console is not enough
        assert _post(client, _again(client, me), "/setup").status_code == 422

        _wait(client)
        start = _post(client, me, "/setup", code=_code(client, key)).json()
        _wait(client)
        # Until the new key is proved the old one works.
        assert _post(client, _again(client, me), "/verify", code=_code(client, key)).is_success
        done = _post(client, me, "/setup/confirm", code=_code(client, start["key"]))
        assert done.status_code == 200
        assert (_opens(client, me)[0], _opens(client, other)[0]) == (200, 403)
        _wait(client)
        late = _again(client, me)
        assert _post(client, late, "/verify", code=_code(client, key)).status_code == 422
        assert _post(client, late, "/verify", code=_code(client, start["key"])).status_code == 204


@needs_db
def test_another_admin_resets_it() -> None:
    with _client() as client:
        boss, me = _user(client, "Boss Bina", "admin"), _user(client, "Lost Lata", "admin")
        reviewer = _user(client, "Rev Ravi", "reviewer")
        for who in (boss, reviewer):
            _set_up(client, who)

        def reset(by: dict[str, Any], of: dict[str, Any], why: str = "Lost phone, seen") -> int:
            path = f"/admin/v1/staff/{of['user_id']}/second-step/reset"
            return int(client.post(path, json={"reason": why}, headers=by["auth"]).status_code)

        assert reset(boss, me) == 409  # nothing to reset
        key, codes = _set_up(client, me)
        assert (reset(boss, boss), reset(reviewer, me), reset(boss, me, "")) == (403, 403, 422)
        rows = client.get("/admin/v1/staff", headers=boss["auth"]).json()
        assert next(r for r in rows if r["user_id"] == me["user_id"])["second_step_since"]

        assert reset(boss, me) == 204
        assert _opens(client, me)[0] == 401  # signed out at once, not in 15 minutes
        back = _again(client, me)
        assert _status(client, back)["set_up"] is False
        _wait(client)
        assert _post(client, back, "/verify", code=codes[1]).status_code == 409
        _set_up(client, back)
        assert _opens(client, back)[0] == 200
        assert _audit(me)[-2:] == ["staff.second_step_reset", "staff.second_step_set_up"]


@needs_db
def test_only_staff_and_only_a_current_token() -> None:
    with _client() as client:
        me, person = _user(client, "Old Token Om", "admin"), _user(client, "Not Staff")
        assert client.get(URL, headers=person["auth"]).status_code == 403
        assert client.get(URL).status_code == 401
        old = client.app.state.identity.tokens.issue(_uid(me), frozenset({"admin", "reviewer"}))
        # Made before the update: 401, so the console refreshes it by itself.
        assert _opens(client, me | {"auth": {"Authorization": f"Bearer {old}"}})[0] == 401


@needs_db
def test_the_only_admin_is_helped_on_the_server(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    with _client() as client:
        me = _user(client, "Only Omana", "admin")
        identity = client.app.state.identity
        with identity._uow() as uow:
            phone = identity.cipher.decrypt(uow.users.get(_uid(me)).phone_enc)
        args = ["--phone", phone, "--reset-second-step"]
        with pytest.raises(SystemExit, match="no authenticator"):
            staff_role.main(args)
        _set_up(client, me)
        monkeypatch.setattr("builtins.input", lambda _: "no")
        with pytest.raises(SystemExit, match="Cancelled"):
            staff_role.main(args)
        assert _opens(client, me)[0] == 200
        monkeypatch.setattr("builtins.input", lambda _: "yes")
        staff_role.main(args)
        assert "Done." in capsys.readouterr().out
        assert _opens(client, me)[0] == 401
        assert _audit(me)[-1] == "staff.second_step_reset"
