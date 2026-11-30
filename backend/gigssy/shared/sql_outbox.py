"""Transactional outbox writer for Postgres (doc 8).

Events are INSERTed into ``ops.outbox`` using the *caller's* session, so they commit or roll
back together with the business change: no lost events, no events for rolled-back changes.
The worker's relay later publishes rows WHERE published_at IS NULL.
"""

from __future__ import annotations

import json
from typing import TYPE_CHECKING

from gigssy.shared.kernel import DomainEvent

if TYPE_CHECKING:
    from sqlalchemy.orm import Session

_INSERT = """
INSERT INTO ops.outbox
    (event_id, event_type, event_version, aggregate_type, aggregate_id, payload, occurred_at)
VALUES
    (:event_id, :event_type, :event_version, :aggregate_type, :aggregate_id,
     CAST(:payload AS jsonb), :occurred_at)
"""


class SqlOutbox:
    """Implements ``EventOutbox`` on the unit of work's session."""

    def __init__(self, session: Session, aggregate_type: str) -> None:
        self._session = session
        self._aggregate_type = aggregate_type

    def add(self, events: list[DomainEvent]) -> None:
        if not events:
            return
        from sqlalchemy import text

        self._session.execute(
            text(_INSERT),
            [
                {
                    "event_id": e.event_id,
                    "event_type": e.type,
                    "event_version": e.version,
                    "aggregate_type": self._aggregate_type,
                    "aggregate_id": e.aggregate_id,
                    "payload": json.dumps(e.payload, default=str),
                    "occurred_at": e.occurred_at,
                }
                for e in events
            ],
        )
