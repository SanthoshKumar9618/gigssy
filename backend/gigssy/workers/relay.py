"""Outbox relay (doc 8): ops.outbox -> EventBus handlers -> published_at.

S4 (18 Dec 2026). No transaction is open while handlers run (they call FCM, MSG91, Razorpay):

1. **Claim** (short transaction): the oldest open event of each aggregate that is due and not
   claimed gets ``claimed_until = now() + LEASE``. Two workers never claim the same row, and a
   worker that dies lets its claim run out, so another picks the event up.
2. **Deliver** on one of ``threads`` threads, outside any transaction. The events of one job
   or order run one after another, in order; different ones run side by side, so a slow
   500-person alert can't hold up a payment's unlock.
3. **Finish** (short transaction): done -> ``published_at``. A short failure (database blip,
   vendor down) -> ``available_at`` = now + a growing wait, up to ``MAX_ATTEMPTS``. A bug or
   bad payload (poison message) -> that one handler is parked in ``ops.dead_letters`` for an
   admin to replay; the event's other handlers still run.

Each handler that finished an event is written to ``ops.processed_events``, so a retry runs
only the handlers that failed: nothing is sent twice.
"""

from __future__ import annotations

import json
import random
import threading
import uuid
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any

from gigssy.modules.notifications.application.dispatch import EventBus, HandlerFailure, is_transient
from gigssy.shared.kernel import DomainEvent, StaleWrite
from gigssy.shared.observability import get_logger

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

logger = get_logger(__name__)

LEASE_SECONDS = 600  # a claim runs out after 10 min: longer than any handler should take
MAX_ATTEMPTS = 8  # short failures: waits of 10 s, 30 s, 90 s ... up to 1 h, about 3 h in all
FIRST_WAIT_SECONDS = 10.0
MAX_WAIT_SECONDS = 3600.0
RELAY_THREADS = 4

# The oldest open event of each aggregate, if it is due and nobody holds it. ``busy``: the
# aggregates this process is already working on. Rows are re-checked by the UPDATE, so two
# workers racing for one row: the second finds it claimed and skips it.
CLAIM_SQL = """
WITH heads AS (
    SELECT DISTINCT ON (aggregate_id) seq, aggregate_id, claimed_until, available_at
    FROM ops.outbox
    WHERE published_at IS NULL
      AND (CAST(:aggregate AS uuid) IS NULL OR aggregate_id = CAST(:aggregate AS uuid))
      AND (CAST(:types AS text[]) IS NULL OR event_type = ANY(CAST(:types AS text[])))
    ORDER BY aggregate_id, seq
), due AS (
    SELECT seq FROM heads
    WHERE (claimed_until IS NULL OR claimed_until < now())
      AND (available_at IS NULL OR available_at <= now())
      AND NOT (aggregate_id = ANY(CAST(:busy AS uuid[])))
    ORDER BY seq
    LIMIT :limit
)
UPDATE ops.outbox o
SET claimed_until = now() + make_interval(secs => :lease), attempts = o.attempts + 1
FROM due
WHERE o.seq = due.seq AND o.published_at IS NULL
  AND (o.claimed_until IS NULL OR o.claimed_until < now())
RETURNING o.seq, o.event_id, o.event_type, o.event_version, o.aggregate_type,
          o.aggregate_id, o.payload, o.occurred_at, o.attempts
"""


def wait_before_retry(attempt: int, rand: float | None = None) -> float:
    """10 s, 30 s, 90 s, 4.5 min ... at most 1 h, give or take 20% so that many events that
    failed together don't all come back in the same second."""
    base = min(FIRST_WAIT_SECONDS * 3 ** (attempt - 1), MAX_WAIT_SECONDS)
    jitter = random.random() if rand is None else rand  # timing spread, not security
    return float(base * (0.8 + 0.4 * jitter))


def is_transient_db(exc: Exception) -> bool:
    """A database problem that passes: lost connection, statement or lock timeout, deadlock,
    serialization failure, a full pool, or two events saving the same row at once. A broken
    constraint is not one: it fails every time."""
    from sqlalchemy.exc import DBAPIError, OperationalError
    from sqlalchemy.exc import TimeoutError as PoolTimeout

    if is_transient(exc) or isinstance(exc, OperationalError | PoolTimeout | StaleWrite):
        return True
    return isinstance(exc, DBAPIError) and bool(exc.connection_invalidated)


def row_to_event(row: Any) -> DomainEvent:
    payload = row["payload"]
    if isinstance(payload, str):
        payload = json.loads(payload)
    return DomainEvent(
        type=row["event_type"],
        aggregate_id=row["aggregate_id"],
        payload=dict(payload),
        version=int(row["event_version"]),
        event_id=row["event_id"],
        occurred_at=row["occurred_at"],
    )


@dataclass
class SqlProcessedEvents:
    """``ProcessedStore`` on ``ops.processed_events`` (handler, event_id)."""

    session_factory: sessionmaker[Session]

    def done(self, event_id: uuid.UUID) -> set[str]:
        from sqlalchemy import text

        with self.session_factory() as s:
            rows = s.execute(
                text("SELECT handler FROM ops.processed_events WHERE event_id = :e"),
                {"e": event_id},
            ).scalars()
            return set(rows)

    def mark(self, handler: str, event_id: uuid.UUID) -> None:
        from sqlalchemy import text

        with self.session_factory.begin() as s:
            s.execute(
                text(
                    "INSERT INTO ops.processed_events (handler, event_id) VALUES (:h, :e) "
                    "ON CONFLICT DO NOTHING"
                ),
                {"h": handler, "e": event_id},
            )


def dead_letter_name(event_type: str, handler: str) -> str:
    """``relay:<event type>:<handler>``. Replay reads the event type back from it; rows
    written before S4 are ``relay:<event type>`` and still replay."""
    return f"relay:{event_type}:{handler}"


@dataclass
class SqlOutboxRelay:
    bus: EventBus
    session_factory: sessionmaker[Session]
    batch_size: int = 100
    threads: int = RELAY_THREADS
    # Only these event types (tests use it to keep to their own events); None = all.
    event_types: tuple[str, ...] | None = None
    _pool: ThreadPoolExecutor | None = field(default=None, init=False, repr=False)
    _busy: dict[uuid.UUID, Future[int]] = field(default_factory=dict, init=False, repr=False)
    _lock: threading.Lock = field(default_factory=threading.Lock, init=False, repr=False)

    # ------------------------------------------------------------ the loop's two calls
    def pump(self) -> int:
        """Claim what is due, up to the free threads, and start it. Never waits for handlers.
        Returns how many events were started."""
        self._reap()
        free = self.threads - len(self._busy)
        if free <= 0:
            return 0
        rows = self._claim(limit=min(free, self.batch_size))
        pool = self._executor()
        with self._lock:
            for row in rows:
                agg = row["aggregate_id"]
                self._busy[agg] = pool.submit(self._run_aggregate, row)
        return len(rows)

    def drain(self, max_rounds: int = 1000) -> int:
        """Relay until nothing is due and nothing is running (tests and one-off runs)."""
        total = 0
        for _ in range(max_rounds):
            started = self.pump()
            running = list(self._busy.values())
            if not started and not running:
                break
            for fut in running:
                total += fut.result()
            self._reap()
        return total

    def close(self, wait: bool = True) -> None:
        if self._pool is not None:
            self._pool.shutdown(wait=wait)
            self._pool = None

    # ------------------------------------------------------------ internals
    def _executor(self) -> ThreadPoolExecutor:
        if self._pool is None:
            self._pool = ThreadPoolExecutor(self.threads, thread_name_prefix="relay")
        return self._pool

    def _reap(self) -> None:
        with self._lock:
            for agg in [a for a, f in self._busy.items() if f.done()]:
                fut = self._busy.pop(agg)
                if fut.exception() is not None:  # the database itself failed: logged, retried
                    logger.error("outbox_relay_failed", exc_info=fut.exception())

    def _claim(self, limit: int, aggregate: uuid.UUID | None = None) -> list[Any]:
        from sqlalchemy import text

        with self._lock:
            busy = [a for a in self._busy if a != aggregate]
        with self.session_factory.begin() as s:
            return list(
                s.execute(
                    text(CLAIM_SQL),
                    {
                        "aggregate": aggregate,
                        "types": list(self.event_types) if self.event_types else None,
                        "busy": busy,
                        "limit": limit,
                        "lease": LEASE_SECONDS,
                    },
                )
                .mappings()
                .all()
            )

    def _run_aggregate(self, row: Any) -> int:
        """Handle this event, then the same aggregate's next ones while they are due."""
        handled = 0
        while row is not None:
            self._handle(row)
            handled += 1
            nxt = self._claim(limit=1, aggregate=row["aggregate_id"])
            row = nxt[0] if nxt else None
        return handled

    def _handle(self, row: Any) -> None:
        event = row_to_event(row)
        parked = self._parked_handlers(event)
        failures = self.bus.deliver(event, skip=parked)  # no transaction open here
        attempt = int(row["attempts"])
        retry = [f for f in failures if f.transient and f.handler not in parked]
        if retry and attempt < MAX_ATTEMPTS:
            wait = wait_before_retry(attempt)
            self._finish(row["seq"], retry_in=wait, error=retry[0])
            for f in failures:
                if not f.transient:
                    self._dead_letter(event, f, attempt)
            logger.warning(
                "outbox_event_retry",
                extra={
                    "event_type": event.type,
                    "handlers": [f.handler for f in retry],
                    "attempt": attempt,
                    "wait_seconds": round(wait),
                    "error": type(retry[0].error).__name__,
                },
            )
            return
        for f in failures:  # bugs at once; short failures after MAX_ATTEMPTS
            self._dead_letter(event, f, attempt)
        self._finish(row["seq"])

    def _parked_handlers(self, event: DomainEvent) -> frozenset[str]:
        from sqlalchemy import text

        prefix = dead_letter_name(event.type, "")
        with self.session_factory() as s:
            names = s.execute(
                text(
                    "SELECT handler FROM ops.dead_letters "
                    "WHERE event_id = :e AND replayed_at IS NULL"
                ),
                {"e": event.event_id},
            ).scalars()
            return frozenset(n.removeprefix(prefix) for n in names if n.startswith(prefix))

    def _finish(
        self, seq: int, retry_in: float | None = None, error: HandlerFailure | None = None
    ) -> None:
        from sqlalchemy import text

        with self.session_factory.begin() as s:
            if retry_in is None:
                s.execute(
                    text(
                        "UPDATE ops.outbox SET published_at = now(), claimed_until = NULL "
                        "WHERE seq = :seq"
                    ),
                    {"seq": seq},
                )
            else:
                s.execute(
                    text(
                        "UPDATE ops.outbox SET claimed_until = NULL, last_error = :err, "
                        "available_at = now() + make_interval(secs => :wait) WHERE seq = :seq"
                    ),
                    {"seq": seq, "wait": retry_in, "err": _error_text(error)},
                )

    def _dead_letter(self, event: DomainEvent, failure: HandlerFailure, attempt: int) -> None:
        from sqlalchemy import text

        logger.error(
            "outbox_event_dead_lettered",
            extra={
                "event_type": event.type,
                "handler": failure.handler,
                "attempts": attempt,
                "error": type(failure.error).__name__,
            },
        )
        with self.session_factory.begin() as s:
            s.execute(
                text(
                    """
                    INSERT INTO ops.dead_letters (handler, event_id, payload, error, attempts)
                    VALUES (:handler, :event_id, CAST(:payload AS jsonb), :error, :attempts)
                    """
                ),
                {
                    "handler": dead_letter_name(event.type, failure.handler),
                    "event_id": event.event_id,
                    "payload": json.dumps(event.payload, default=str),
                    "error": _error_text(failure),
                    "attempts": attempt,
                },
            )


def _error_text(failure: HandlerFailure | None) -> str | None:
    if failure is None:
        return None
    from gigssy.shared.observability import scrub_text

    return scrub_text(f"{failure.handler}: {failure.error!r}")[:2000]


@dataclass
class DeadLetters:
    """Admin view + replay of ``ops.dead_letters`` (doc 3: "dead-letter list with replay").

    Replay re-delivers the parked event to its handlers through the same bus. Handlers are
    idempotent (each dedupes on the event id), so replaying something that partly succeeded
    is safe. ``replayed_at`` is set only when the delivery succeeds."""

    bus: EventBus
    session_factory: sessionmaker[Session]

    def list(self, only_open: bool, limit: int, offset: int = 0) -> list[dict[str, Any]]:
        from sqlalchemy import text

        with self.session_factory() as s:
            rows = s.execute(
                text(
                    """
                    SELECT id, handler, event_id, error, attempts, failed_at, replayed_at,
                           payload
                    FROM ops.dead_letters
                    WHERE NOT :open OR replayed_at IS NULL
                    ORDER BY failed_at DESC, id DESC LIMIT :limit OFFSET :offset
                    """
                ),
                {"open": only_open, "limit": limit, "offset": offset},
            ).mappings()
            return [dict(r) for r in rows]

    def replay(self, dead_letter_id: int) -> str:
        """Returns 'replayed'; raises LookupError (unknown id) or the handler's error."""
        from sqlalchemy import text

        with self.session_factory() as s:
            row = (
                s.execute(
                    text(
                        "SELECT d.handler, d.event_id, d.payload, d.replayed_at, "
                        "o.aggregate_id, o.occurred_at, o.event_version "
                        "FROM ops.dead_letters d "
                        "LEFT JOIN ops.outbox o ON o.event_id = d.event_id WHERE d.id = :id"
                    ),
                    {"id": dead_letter_id},
                )
                .mappings()
                .first()
            )
        if row is None:
            raise LookupError("dead letter")
        if row["replayed_at"] is not None:
            return "already_replayed"
        payload = row["payload"]
        if isinstance(payload, str):
            payload = json.loads(payload)
        event_type = str(row["handler"]).split(":")[1]  # relay:<type>[:<handler>]
        event = DomainEvent(
            type=event_type,
            # The outbox row may already be purged (7 days); the payload is what handlers use.
            aggregate_id=row["aggregate_id"] or row["event_id"],
            payload=dict(payload),
            version=int(row["event_version"] or 1),
            event_id=row["event_id"],
            occurred_at=row["occurred_at"] or datetime.now(UTC),
        )
        failures = self.bus.deliver(event)  # handlers that finished it are skipped
        if failures:  # still failing: stays parked, the admin sees why (409)
            raise failures[0].error
        with self.session_factory.begin() as s:
            s.execute(
                text("UPDATE ops.dead_letters SET replayed_at = now() WHERE id = :id"),
                {"id": dead_letter_id},
            )
        return "replayed"
