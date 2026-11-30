"""Transactional outbox protocol and reusable in-memory / UoW helpers."""

from __future__ import annotations

from typing import Protocol

from gigssy.shared.kernel import DomainEvent


class EventOutbox(Protocol):
    def add(self, events: list[DomainEvent]) -> None: ...


class InMemoryOutbox:
    """Buffers events until commit(); discards uncommitted events on rollback."""

    def __init__(self) -> None:
        self.events: list[DomainEvent] = []
        self._pending: list[DomainEvent] = []

    def add(self, events: list[DomainEvent]) -> None:
        self._pending.extend(events)

    def flush(self) -> None:
        self.events.extend(self._pending)
        self._pending.clear()

    def discard(self) -> None:
        self._pending.clear()
