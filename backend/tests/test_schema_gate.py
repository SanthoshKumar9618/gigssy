"""S6: a new worker waits for the API's migration instead of failing events."""

from __future__ import annotations

from typing import Any

import pytest

from gigssy.config import get_settings
from gigssy.shared.db import create_sync_db_engine, create_sync_session_factory
from gigssy.shared.schema_version import CodeRevisions
from gigssy.workers import schema_gate
from gigssy.workers.schema_gate import SchemaBehind, wait_for_schema
from tests.test_unlocks import _db_ready

CODE = CodeRevisions("0024_new", frozenset({"0023_old", "0024_new"}))


class FakeClock:
    def __init__(self) -> None:
        self.now = 0.0
        self.sleeps: list[float] = []

    def sleep(self, seconds: float) -> None:
        self.sleeps.append(seconds)
        self.now += seconds


def _gate(revisions: list[Any], monkeypatch: pytest.MonkeyPatch, wait: float = 60) -> FakeClock:
    """Each check reads the next revision; an Exception instance means 'database down'."""
    answers = iter(revisions)

    def read(_sf: Any) -> str | None:
        value = next(answers)
        if isinstance(value, Exception):
            raise value
        return value  # type: ignore[no-any-return]

    monkeypatch.setattr(schema_gate, "database_revision_sync", read)
    clock = FakeClock()
    wait_for_schema(None, CODE, wait, every=5, sleep=clock.sleep, clock=lambda: clock.now)  # type: ignore[arg-type]
    return clock


def test_starts_at_once_when_the_schema_is_current(monkeypatch: pytest.MonkeyPatch) -> None:
    assert _gate(["0024_new"], monkeypatch).sleeps == []


def test_waits_through_the_migration_and_a_database_blip(monkeypatch: pytest.MonkeyPatch) -> None:
    clock = _gate(["0023_old", ConnectionError("boot"), "0023_old", "0024_new"], monkeypatch)
    assert clock.sleeps == [5, 5, 5]


def test_a_newer_schema_is_fine(monkeypatch: pytest.MonkeyPatch) -> None:
    assert _gate(["0025_from_a_newer_release"], monkeypatch).sleeps == []


def test_gives_up_after_the_wait_so_the_host_restarts_it(monkeypatch: pytest.MonkeyPatch) -> None:
    with pytest.raises(SchemaBehind, match="0023_old"):
        _gate(["0023_old"] * 20, monkeypatch, wait=12)


@pytest.mark.skipif(not _db_ready(), reason="no Postgres with the Gigssy schema")
def test_reads_the_local_database_revision() -> None:
    engine = create_sync_db_engine(get_settings().database_url)
    try:
        sf = create_sync_session_factory(engine)
        wait_for_schema(sf, wait_seconds=0)  # local DB is at head: returns at once
    finally:
        engine.dispose()
