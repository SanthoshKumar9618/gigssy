"""Outbox relay (doc 8): ops.outbox -> EventBus handlers -> published_at.

Each poll takes a batch with ``FOR UPDATE SKIP LOCKED``, so several worker instances can run
side by side without ever handing the same row to two of them. Delivery is at-least-once;
handlers are idempotent (setting a badge twice is harmless), and the bus skips handlers that
already processed an event in this process.

A handler failing with a *non-transient* error (a bug, a bad payload) must not block the
queue forever, a so-called poison message. Such events are parked in ``ops.dead_letters``
for an admin to replay, and the relay moves on.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any

from gigssy.modules.notifications.application.dispatch import EventBus
from gigssy.shared.kernel import DomainEvent
from gigssy.shared.observability import get_logger

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

logger = get_logger(__name__)

FETCH_UNPUBLISHED_OUTBOX_SQL = """
SELECT seq, event_id, event_type, event_version, aggregate_type, aggregate_id, payload, occurred_at
FROM ops.outbox
WHERE published_at IS NULL
ORDER BY seq ASC
LIMIT :batch_size
FOR UPDATE SKIP LOCKED
"""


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
class OutboxRelay:
    bus: EventBus

    def relay_batch(self, events: list[DomainEvent]) -> int:
        for event in events:
            self.bus.deliver(event)
        return len(events)


@dataclass
class SqlOutboxRelay:
    bus: EventBus
    session_factory: sessionmaker[Session]
    batch_size: int = 100

    def poll_once(self) -> int:
        """Relay one batch. Returns how many events were handled (0 = queue empty)."""
        from sqlalchemy import text

        with self.session_factory.begin() as s:
            rows = (
                s.execute(text(FETCH_UNPUBLISHED_OUTBOX_SQL), {"batch_size": self.batch_size})
                .mappings()
                .all()
            )
            for row in rows:
                event = row_to_event(row)
                try:
                    self.bus.deliver(event)
                except Exception as exc:  # poison message: park it, keep the queue moving
                    logger.error("outbox_event_dead_lettered", extra={"event_type": event.type})
                    s.execute(
                        text(
                            """
                            INSERT INTO ops.dead_letters
                                (handler, event_id, payload, error, attempts)
                            VALUES (:handler, :event_id, CAST(:payload AS jsonb), :error, 1)
                            """
                        ),
                        {
                            "handler": f"relay:{event.type}",
                            "event_id": event.event_id,
                            "payload": json.dumps(event.payload, default=str),
                            "error": repr(exc)[:2000],
                        },
                    )
                s.execute(
                    text(
                        "UPDATE ops.outbox SET published_at = now(), attempts = attempts + 1 "
                        "WHERE seq = :seq"
                    ),
                    {"seq": row["seq"]},
                )
            return len(rows)

    def drain(self, max_batches: int = 100) -> int:
        """Relay until the outbox is empty (tests and one-off runs)."""
        total = 0
        for _ in range(max_batches):
            handled = self.poll_once()
            total += handled
            if handled == 0:
                break
        return total


@dataclass
class DeadLetters:
    """Admin view + replay of ``ops.dead_letters`` (doc 3: "dead-letter list with replay").

    Replay re-delivers the parked event to its handlers through the same bus. Handlers are
    idempotent (each dedupes on the event id), so replaying something that partly succeeded
    is safe. ``replayed_at`` is set only when the delivery succeeds."""

    bus: EventBus
    session_factory: sessionmaker[Session]

    def list(self, only_open: bool, limit: int) -> list[dict[str, Any]]:
        from sqlalchemy import text

        with self.session_factory() as s:
            rows = s.execute(
                text(
                    """
                    SELECT id, handler, event_id, error, attempts, failed_at, replayed_at,
                           payload
                    FROM ops.dead_letters
                    WHERE NOT :open OR replayed_at IS NULL
                    ORDER BY failed_at DESC LIMIT :limit
                    """
                ),
                {"open": only_open, "limit": limit},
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
        event_type = str(row["handler"]).removeprefix("relay:")
        event = DomainEvent(
            type=event_type,
            # The outbox row may already be purged (7 days); the payload is what handlers use.
            aggregate_id=row["aggregate_id"] or row["event_id"],
            payload=dict(payload),
            version=int(row["event_version"] or 1),
            event_id=row["event_id"],
            occurred_at=row["occurred_at"] or datetime.now(UTC),
        )
        self.bus.deliver(event)  # raises if it still fails: stays parked, admin sees why
        with self.session_factory.begin() as s:
            s.execute(
                text("UPDATE ops.dead_letters SET replayed_at = now() WHERE id = :id"),
                {"id": dead_letter_id},
            )
        return "replayed"
