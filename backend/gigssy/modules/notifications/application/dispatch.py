"""Observer (event handlers) + Strategy (channels) + idempotent consumer + fallback."""

from __future__ import annotations

import uuid
from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Protocol

from gigssy.shared.kernel import DomainEvent
from gigssy.shared.resilience import CircuitBreaker, CircuitOpen, TransientError

Handler = Callable[[DomainEvent], None]
DeadLetterHook = Callable[[str, uuid.UUID, str], None]


@dataclass
class EventBus:
    """Worker-side subscriber registry. Producers never know their consumers."""

    handlers: dict[str, list[tuple[str, Handler]]] = field(
        default_factory=lambda: defaultdict(list)
    )
    processed: set[tuple[str, uuid.UUID]] = field(default_factory=set)  # ops.processed_events
    dead_letters: list[tuple[str, uuid.UUID, str]] = field(default_factory=list)
    on_dead_letter: DeadLetterHook | None = None

    def subscribe(self, event_type: str, name: str, handler: Handler) -> None:
        self.handlers[event_type].append((name, handler))

    def deliver(self, event: DomainEvent, max_attempts: int = 5) -> None:
        for name, handler in self.handlers.get(event.type, []):
            key = (name, event.event_id)
            if key in self.processed:
                continue  # at-least-once in, exactly-once effect
            for attempt in range(1, max_attempts + 1):
                try:
                    handler(event)
                    self.processed.add(key)
                    break
                except (TransientError, CircuitOpen) as exc:
                    if attempt == max_attempts:
                        err = repr(exc)
                        self.dead_letters.append((name, event.event_id, err))
                        if self.on_dead_letter is not None:
                            self.on_dead_letter(name, event.event_id, err)


class NotificationChannel(Protocol):
    name: str

    def send(self, user_id: uuid.UUID, title: str, body: str) -> None: ...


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
