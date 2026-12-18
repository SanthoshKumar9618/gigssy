"""S3: admins can see whether the worker is running (needs the local database)."""

from __future__ import annotations

from dataclasses import replace
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from gigssy.config import get_settings
from gigssy.main import create_app
from gigssy.shared.db import create_sync_db_engine, create_sync_session_factory
from gigssy.workers.heartbeat import Heartbeat
from tests.test_trust import _make_reviewer
from tests.test_unlocks import _db_ready

pytestmark = pytest.mark.skipif(not _db_ready(), reason="no Postgres with the Gigssy schema")


@pytest.fixture
def sf() -> Any:
    engine = create_sync_db_engine(get_settings().database_url)
    factory = create_sync_session_factory(engine)
    with factory() as s, s.begin():
        s.execute(text("DELETE FROM ops.worker_heartbeats"))
    yield factory
    with factory() as s, s.begin():
        s.execute(text("DELETE FROM ops.worker_heartbeats"))
    engine.dispose()


def _seen(client: TestClient, auth: dict[str, str]) -> Any:
    kpis = client.get("/admin/v1/kpis", headers=auth).json()
    return kpis["worker_last_seen_seconds"], kpis["outbox_oldest_seconds"]


def test_no_worker_says_never_then_a_beat_shows_it_running(sf: Any) -> None:
    with TestClient(create_app(replace(get_settings(), app_env="test"))) as client:
        auth = _make_reviewer(client)["auth"]
        assert _seen(client, auth)[0] is None
        beat = Heartbeat(sf, "test-host:1")
        beat.beat()
        seen, outbox = _seen(client, auth)
        assert 0 <= seen <= 5 and outbox >= 0
        beat.beat()  # the same worker: still one row
        with sf() as s:
            assert s.execute(text("SELECT count(*) FROM ops.worker_heartbeats")).scalar() == 1
        beat.stop()
        assert _seen(client, auth)[0] is None  # stopped = not running


def test_a_silent_worker_shows_its_age_and_old_rows_are_cleared(sf: Any) -> None:
    with sf() as s, s.begin():
        s.execute(
            text(
                "INSERT INTO ops.worker_heartbeats (worker_id, started_at, beat_at) VALUES "
                "('hung:1', now() - interval '1 hour', now() - interval '10 minutes'), "
                "('gone:2', now() - interval '9 days', now() - interval '8 days')"
            )
        )
    Heartbeat(sf, "new:3").prune()
    with sf() as s:
        ids = s.execute(text("SELECT worker_id FROM ops.worker_heartbeats")).scalars().all()
    assert ids == ["hung:1"]
    with TestClient(create_app(replace(get_settings(), app_env="test"))) as client:
        seen, _ = _seen(client, _make_reviewer(client)["auth"])
    assert 590 <= seen <= 620
