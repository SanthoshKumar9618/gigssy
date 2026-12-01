"""Composition root for Notifications (doc 5, DIP).

The push channel and its circuit breaker are shared and long-lived (the breaker must remember
failures across events); the store opens a fresh session per call, so it is thread-safe.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from gigssy.modules.notifications.application.use_cases import (
    AudienceFilter,
    GetInbox,
    GetPreferences,
    MarkInboxRead,
    NotifyNearbyFreelancers,
    NotifyOneUser,
    PushSender,
    UpdatePreferences,
    account_suspended_handler,
    account_warning_handler,
    application_accepted_handler,
    application_new_handler,
    job_expired_handler,
    refund_issued_handler,
    unlock_granted_handler,
)
from gigssy.modules.notifications.infra.adapters import ConsolePushChannel
from gigssy.modules.notifications.infra.postgres import SqlNotifyStore
from gigssy.shared.kernel import Clock, DomainEvent, SystemClock
from gigssy.shared.resilience import CircuitBreaker

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

    from gigssy.config import Settings


@dataclass
class NotificationsServices:
    session_factory: sessionmaker[Session]
    audience: AudienceFilter
    channel: ConsolePushChannel
    clock: Clock = field(default_factory=SystemClock)
    # Chat presence (wired by the composition root): is this user's socket alive right now?
    online: Callable[[uuid.UUID], bool] | None = None

    def __post_init__(self) -> None:
        self.store = SqlNotifyStore(self.session_factory)
        self.push = PushSender(self.channel, CircuitBreaker("push"))

    # -- API use cases
    def inbox(self) -> GetInbox:
        return GetInbox(self.store)

    def mark_read(self) -> MarkInboxRead:
        return MarkInboxRead(self.store)

    def get_prefs(self) -> GetPreferences:
        return GetPreferences(self.store)

    def update_prefs(self) -> UpdatePreferences:
        return UpdatePreferences(self.store)

    # -- outbox event handlers (run by the worker's relay)
    def on_job_posted(self, event: DomainEvent) -> None:
        NotifyNearbyFreelancers(self.store, self.audience, self.push, self.clock)(event)

    def on_application_submitted(self, event: DomainEvent) -> None:
        handler: NotifyOneUser = application_new_handler(self.store, self.push, self.clock)
        handler(event)

    def on_applicant_accepted(self, event: DomainEvent) -> None:
        handler: NotifyOneUser = application_accepted_handler(self.store, self.push, self.clock)
        handler(event)

    def on_job_expired(self, event: DomainEvent) -> None:
        handler: NotifyOneUser = job_expired_handler(self.store, self.push, self.clock)
        handler(event)

    def on_contact_unlocked(self, event: DomainEvent) -> None:
        handler: NotifyOneUser = unlock_granted_handler(self.store, self.push, self.clock)
        handler(event)

    def on_message_sent(self, event: DomainEvent) -> None:
        """Chat: push only when the recipient is OFFLINE (doc 1); online users get the live
        socket frame instead. No inbox row: the conversation itself is the record. The push
        text never contains the message (lock screens are public)."""
        raw = str(event.payload.get("recipient_id") or "")
        if not raw:
            return
        user_id = uuid.UUID(raw)
        if self.online is not None and self.online(user_id):
            return
        if self.store.get_prefs(user_id).push_enabled:
            self.push.try_send(user_id, "New message", "Open Gigssy to read and reply.")

    def on_user_warned(self, event: DomainEvent) -> None:
        account_warning_handler(self.store, self.push, self.clock)(event)

    def on_user_suspended(self, event: DomainEvent) -> None:
        account_suspended_handler(self.store, self.push, self.clock)(event)

    def on_refund_issued(self, event: DomainEvent) -> None:
        handler: NotifyOneUser = refund_issued_handler(self.store, self.push, self.clock)
        handler(event)


def build_notifications(
    settings: Settings, session_factory: sessionmaker[Session], audience: AudienceFilter
) -> NotificationsServices:
    """``audience`` is Identity's "active freelancers with this skill" query, passed in by the
    app's composition root (modules never import each other)."""
    # Only the console channel exists today; FCM is chosen here once credentials exist.
    return NotificationsServices(
        session_factory=session_factory, audience=audience, channel=ConsolePushChannel()
    )
