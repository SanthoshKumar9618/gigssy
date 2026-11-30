"""Outbox relay polling loop (SELECT ... FOR UPDATE SKIP LOCKED)."""

from __future__ import annotations

from dataclasses import dataclass

from gigssy.modules.notifications.application.dispatch import EventBus
from gigssy.shared.kernel import DomainEvent

FETCH_UNPUBLISHED_OUTBOX_SQL = """
SELECT seq, event_id, event_type, event_version, aggregate_type, aggregate_id, payload, occurred_at
FROM ops.outbox
WHERE published_at IS NULL
ORDER BY seq ASC
LIMIT :batch_size
FOR UPDATE SKIP LOCKED;
"""


@dataclass
class OutboxRelay:
    bus: EventBus

    def relay_batch(self, events: list[DomainEvent]) -> int:
        for event in events:
            self.bus.deliver(event)
        return len(events)
