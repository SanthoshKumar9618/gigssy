"""Observer (event handlers) + Strategy (channels) + idempotent consumer + fallback."""

from __future__ import annotations

import uuid
from collections import defaultdict
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Protocol

from gigssy.shared.kernel import DomainEvent
from gigssy.shared.resilience import CircuitBreaker, CircuitOpen, TransientError

Handler = Callable[[DomainEvent], None]


class ProcessedStore(Protocol):
    """Which handler already finished which event (``ops.processed_events`` in production)."""

    def done(self, event_id: uuid.UUID) -> set[str]: ...
    def mark(self, handler: str, event_id: uuid.UUID) -> None: ...


@dataclass
class MemoryProcessed:
    """For unit tests and the API process; the worker uses the SQL store, which survives
    restarts and is shared by every worker (the old in-memory set only grew)."""

    rows: set[tuple[str, uuid.UUID]] = field(default_factory=set)

    def done(self, event_id: uuid.UUID) -> set[str]:
        return {h for h, e in self.rows if e == event_id}

    def mark(self, handler: str, event_id: uuid.UUID) -> None:
        self.rows.add((handler, event_id))


def is_transient(exc: Exception) -> bool:
    """Worth trying again later: an outside service or the database had a short problem.
    Anything else is a bug or bad data, and a retry would only fail the same way."""
    return isinstance(exc, TransientError | CircuitOpen)


@dataclass(frozen=True)
class HandlerFailure:
    handler: str
    error: Exception
    transient: bool


@dataclass
class EventBus:
    """Worker-side subscriber registry. Producers never know their consumers.

    ``deliver`` runs every handler of the event once: one that already finished it is
    skipped (at-least-once in, exactly-once effect), a failing one does not stop the others,
    and failures are returned. Retries and dead letters are the relay's job."""

    handlers: dict[str, list[tuple[str, Handler]]] = field(
        default_factory=lambda: defaultdict(list)
    )
    processed: ProcessedStore = field(default_factory=MemoryProcessed)
    transient: Callable[[Exception], bool] = is_transient

    def subscribe(self, event_type: str, name: str, handler: Handler) -> None:
        self.handlers[event_type].append((name, handler))

    def deliver(
        self, event: DomainEvent, skip: frozenset[str] = frozenset()
    ) -> list[HandlerFailure]:
        """``skip``: handlers not to run now (the relay passes those already parked as dead
        letters for this event, so a retry for another handler doesn't park them twice)."""
        failures: list[HandlerFailure] = []
        done = self.processed.done(event.event_id) | skip
        for name, handler in self.handlers.get(event.type, []):
            if name in done:
                continue
            try:
                handler(event)
            except Exception as exc:  # recorded and returned, never lost
                failures.append(HandlerFailure(name, exc, self.transient(exc)))
                continue
            self.processed.mark(name, event.event_id)
        return failures


class NotificationChannel(Protocol):
    name: str

    def send(
        self, user_id: uuid.UUID, title: str, body: str, data: Mapping[str, str] | None = None
    ) -> None: ...


@dataclass
class ChannelRouter:
    """Try channels in order; skip any whose breaker is open. Inbox write always happens first."""

    channels: list[tuple[NotificationChannel, CircuitBreaker]]
    inbox: list[tuple[uuid.UUID, str]] = field(default_factory=list)

    def notify(self, user_id: uuid.UUID, title: str, body: str) -> str:
        self.inbox.append((user_id, title))  # source of truth (doc 1)
        for channel, breaker in self.channels:

            def _send(ch: NotificationChannel = channel) -> None:
                ch.send(user_id, title, body)

            try:
                breaker.call(_send)
                return channel.name
            except (TransientError, CircuitOpen):
                continue
        return "inbox_only"
