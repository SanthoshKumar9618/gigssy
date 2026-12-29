"""S4: the outbox relay. No transaction while handlers run, retries with growing waits,
dead letters per handler, events of one aggregate in order. Needs the local database."""

from __future__ import annotations

import json
import threading
import time
import uuid
from collections.abc import Iterator
from typing import Any

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError, OperationalError

from gigssy.config import get_settings
from gigssy.modules.identity.infra.postgres import SqlUsers
from gigssy.modules.notifications.application.dispatch import EventBus
from gigssy.shared.db import create_sync_db_engine, create_sync_session_factory, worker_pool
from gigssy.shared.kernel import Conflict, StaleWrite
from gigssy.shared.resilience import CircuitOpen, TransientError
from gigssy.workers.relay import (
    MAX_ATTEMPTS,
    DeadLetters,
    SqlOutboxRelay,
    SqlProcessedEvents,
    is_transient_db,
    wait_before_retry,
)
from tests.test_jobs import _client, _user
from tests.test_unlocks import _db_ready


# ---------------------------------------------------------------- no database needed
def test_waits_grow_up_to_an_hour_with_some_spread() -> None:
    assert [round(wait_before_retry(n, 0.5)) for n in range(1, 9)] == [
        10, 30, 90, 270, 810, 2430, 3600, 3600,
    ]  # fmt: skip
    assert wait_before_retry(1, 0.0) == pytest.approx(8.0)
    assert wait_before_retry(1, 1.0) == pytest.approx(12.0)


def test_which_failures_are_worth_a_retry() -> None:
    lost = OperationalError("SELECT 1", {}, Exception("server closed the connection"))
    broken = IntegrityError("INSERT", {}, Exception("duplicate key"))
    assert (
        is_transient_db(lost)
        and is_transient_db(TransientError())
        and is_transient_db(CircuitOpen())
        and is_transient_db(StaleWrite("saved by another event first"))
    )
    assert not is_transient_db(Conflict("rating already submitted"))
    assert not is_transient_db(broken) and not is_transient_db(ValueError("bug"))


# ---------------------------------------------------------------- with the database
needs_db = pytest.mark.skipif(not _db_ready(), reason="no Postgres with the Gigssy schema")


@pytest.fixture
def db() -> Iterator[Any]:
    engine = create_sync_db_engine(get_settings().database_url, worker_pool(4))
    yield engine
    engine.dispose()


@pytest.fixture
def kind() -> Iterator[str]:
    """An event type of this test only, so the relay never touches other tests' events."""
    name = f"S4Test{uuid.uuid4().hex[:10]}"
    yield name
    sf = create_sync_session_factory(create_sync_db_engine(get_settings().database_url))
    with sf.begin() as s:
        ids = (
            s.execute(text("SELECT event_id FROM ops.outbox WHERE event_type = :t"), {"t": name})
            .scalars()
            .all()
        )
        s.execute(text("DELETE FROM ops.dead_letters WHERE event_id = ANY(:i)"), {"i": ids})
        s.execute(text("DELETE FROM ops.processed_events WHERE event_id = ANY(:i)"), {"i": ids})
        s.execute(text("DELETE FROM ops.outbox WHERE event_type = :t"), {"t": name})


def _add(engine: Any, event_type: str, aggregate: uuid.UUID | None = None, **payload: Any) -> Any:
    eid = uuid.uuid4()
    with create_sync_session_factory(engine).begin() as s:
        s.execute(
            text(
                "INSERT INTO ops.outbox (event_id, event_type, aggregate_type, aggregate_id, "
                "payload) VALUES (:e, :t, 'test', :a, CAST(:p AS jsonb))"
            ),
            {"e": eid, "t": event_type, "a": aggregate or uuid.uuid4(), "p": json.dumps(payload)},
        )
    return eid


def _row(engine: Any, eid: uuid.UUID) -> Any:
    with create_sync_session_factory(engine)() as s:
        return (
            s.execute(
                text(
                    "SELECT published_at, claimed_until, available_at, attempts, last_error "
                    "FROM ops.outbox WHERE event_id = :e"
                ),
                {"e": eid},
            )
            .mappings()
            .one()
        )


def _relay(engine: Any, bus: EventBus, kind: str, threads: int = 4) -> SqlOutboxRelay:
    sf = create_sync_session_factory(engine)
    bus.processed = SqlProcessedEvents(sf)
    bus.transient = is_transient_db
    return SqlOutboxRelay(bus, sf, threads=threads, event_types=(kind,))


def _make_due(engine: Any, eid: uuid.UUID) -> None:
    with create_sync_session_factory(engine).begin() as s:
        s.execute(
            text("UPDATE ops.outbox SET available_at = now() WHERE event_id = :e"), {"e": eid}
        )


@needs_db
def test_a_slow_alert_does_not_hold_up_an_unlock_and_holds_no_transaction(
    db: Any, kind: str
) -> None:
    """The plan's test: a slow 500-person alert, with an unlock arriving meanwhile."""
    release, unlocked = threading.Event(), threading.Event()
    seen_during_alert: list[int] = []

    def slow_alert(e: Any) -> None:
        if e.payload["what"] == "alert":
            assert release.wait(10), "test never released the alert"
        else:
            unlocked.set()

    bus = EventBus()
    bus.subscribe(kind, "notifications.nearby", slow_alert)
    relay = _relay(db, bus, kind)
    alert = _add(db, kind, what="alert")
    relay.pump()
    start = time.monotonic()
    unlock = _add(db, kind, what="unlock")  # arrives while the alert is still sending
    relay.pump()
    assert unlocked.wait(5)
    assert time.monotonic() - start < 2, "the unlock waited for the alert"
    # The unlock's own row is still being marked done: give that a moment on a busy PC. A connection
    # held by the alert would stay out the whole time, because the alert is still waiting.
    until = time.monotonic() + 3
    while db.pool.checkedout() and time.monotonic() < until:
        time.sleep(0.02)
    seen_during_alert.append(db.pool.checkedout())
    release.set()
    relay.drain()
    relay.close()
    assert seen_during_alert == [0], "a connection (and its transaction) stayed open"
    assert _row(db, alert)["published_at"] and _row(db, unlock)["published_at"]


@needs_db
def test_events_of_one_aggregate_run_in_order(db: Any, kind: str) -> None:
    order: list[int] = []
    bus = EventBus()
    bus.subscribe(kind, "h", lambda e: (time.sleep(0.05), order.append(e.payload["n"])))
    agg = uuid.uuid4()
    for n in range(1, 6):
        _add(db, kind, agg, n=n)
    relay = _relay(db, bus, kind)
    assert relay.drain() == 5
    relay.close()
    assert order == [1, 2, 3, 4, 5]


@needs_db
def test_two_events_about_one_person_at_the_same_moment_both_count(db: Any, kind: str) -> None:
    """A gig marked done and its rating reach the same person's row together (29 Dec 2026: the
    rating was given up after one try, so the average never changed)."""
    who = uuid.UUID(_user(_client(), "Two events")["user_id"])
    sf = create_sync_session_factory(db)
    calls = {"n": 0}

    def rating(_: Any) -> None:
        calls["n"] += 1
        with sf.begin() as mine, sf() as other:
            users, theirs = SqlUsers(mine), SqlUsers(other)
            user = users.get(who)
            if calls["n"] == 1:  # the other event saves between our read and our write
                same = theirs.get(who)
                same.set_public_stats(same.rating_avg, same.rating_count, 7)
                theirs.save(same)
                other.commit()
            user.set_public_stats(4.5, 2)
            users.save(user)

    bus = EventBus()
    bus.subscribe(kind, "identity.rating_summary", rating)
    relay = _relay(db, bus, kind)
    eid = _add(db, kind)
    relay.drain()
    assert _row(db, eid)["published_at"] is None  # waits for its next try, not given up
    _make_due(db, eid)
    relay.drain()
    relay.close()
    assert _row(db, eid)["published_at"] is not None and calls["n"] == 2
    with sf() as s:
        after = SqlUsers(s).get(who)
        assert (float(after.rating_avg or 0), after.rating_count, after.jobs_done) == (4.5, 2, 7)


@needs_db
def test_a_short_failure_is_retried_later_and_nothing_is_sent_twice(db: Any, kind: str) -> None:
    pushes: list[uuid.UUID] = []
    calls = {"n": 0}

    def flaky(e: Any) -> None:
        calls["n"] += 1
        if calls["n"] == 1:
            raise OperationalError("UPDATE", {}, Exception("statement timeout"))

    bus = EventBus()
    bus.subscribe(kind, "notifications.push", lambda e: pushes.append(e.event_id))
    bus.subscribe(kind, "jobs.mark_unlocked", flaky)
    relay = _relay(db, bus, kind)
    eid = _add(db, kind)
    relay.drain()
    row = _row(db, eid)
    assert row["published_at"] is None and row["claimed_until"] is None
    assert row["attempts"] == 1 and "jobs.mark_unlocked" in row["last_error"]
    assert row["available_at"] is not None  # waits about 10 s; drain does not wait for it

    _make_due(db, eid)
    relay.drain()
    relay.close()
    assert _row(db, eid)["published_at"] is not None
    assert calls["n"] == 2 and pushes == [eid]  # the push ran once, not on the retry


@needs_db
def test_a_bug_parks_only_its_handler_and_replay_runs_only_that_one(db: Any, kind: str) -> None:
    pushes: list[uuid.UUID] = []
    broken = {"on": True}

    def buggy(e: Any) -> None:
        if broken["on"]:
            raise KeyError("payload has no job_id")

    bus = EventBus()
    bus.subscribe(kind, "payments.refund", buggy)
    bus.subscribe(kind, "notifications.push", lambda e: pushes.append(e.event_id))
    relay = _relay(db, bus, kind)
    eid = _add(db, kind)
    relay.drain()
    assert _row(db, eid)["published_at"] is not None  # the queue moves on
    assert pushes == [eid]  # the other handler still ran
    store = DeadLetters(bus, create_sync_session_factory(db))
    (parked,) = [d for d in store.list(True, 200) if d["event_id"] == eid]
    assert parked["handler"] == f"relay:{kind}:payments.refund" and parked["attempts"] == 1

    broken["on"] = False  # the bug is fixed and deployed
    assert store.replay(parked["id"]) == "replayed"
    assert pushes == [eid]  # replay did not push again
    relay.close()


@needs_db
def test_a_failure_that_never_passes_ends_as_a_dead_letter(db: Any, kind: str) -> None:
    bus = EventBus()
    bus.subscribe(kind, "notifications.push", lambda e: (_ for _ in ()).throw(TransientError()))
    relay = _relay(db, bus, kind)
    eid = _add(db, kind)
    with create_sync_session_factory(db).begin() as s:
        s.execute(
            text("UPDATE ops.outbox SET attempts = :a WHERE event_id = :e"),
            {"a": MAX_ATTEMPTS - 1, "e": eid},
        )
    relay.drain()
    relay.close()
    assert _row(db, eid)["published_at"] is not None
    with create_sync_session_factory(db)() as s:
        attempts = (
            s.execute(text("SELECT attempts FROM ops.dead_letters WHERE event_id = :e"), {"e": eid})
            .scalars()
            .all()
        )
    assert attempts == [MAX_ATTEMPTS]


@needs_db
def test_two_workers_never_claim_the_same_event_and_a_lost_claim_comes_back(
    db: Any, kind: str
) -> None:
    ids = {_add(db, kind) for _ in range(6)}
    one, two = _relay(db, EventBus(), kind), _relay(db, EventBus(), kind)
    a = {r["event_id"] for r in one._claim(limit=3)}
    b = {r["event_id"] for r in two._claim(limit=10)}
    assert len(a) == 3 and a.isdisjoint(b) and a | b == ids

    lost = next(iter(a))  # that worker died: its claim runs out
    with create_sync_session_factory(db).begin() as s:
        s.execute(
            text(
                "UPDATE ops.outbox SET claimed_until = now() - interval '1 s' WHERE event_id = :e"
            ),
            {"e": lost},
        )
    assert [r["event_id"] for r in two._claim(limit=10)] == [lost]
