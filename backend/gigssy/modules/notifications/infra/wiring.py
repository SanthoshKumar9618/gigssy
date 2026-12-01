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
    apply_banned_handler,
    job_expired_handler,
    no_show_handler,
    rate_gig_handler,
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

    def on_gig_completed(self, event: DomainEvent) -> None:
        """Ask BOTH sides to rate: the client and every freelancer who completed it."""
        p = event.payload
        people = [str(p.get("client_id") or "")]
        people += [f for f in str(p.get("freelancer_ids") or "").split(",") if f]
        handler = rate_gig_handler(self.store, self.push, self.clock)
        for person in filter(None, people):
            # same event id; the inbox dedupes per (user, event), so each person gets one item
            handler(
                DomainEvent(
                    event.type,
                    event.aggregate_id,
                    {**p, "user_id": person},
                    event.version,
                    event.event_id,
                    event.occurred_at,
                )
            )

    def on_no_show_recorded(self, event: DomainEvent) -> None:
        no_show_handler(self.store, self.push, self.clock)(event)

    def on_apply_banned(self, event: DomainEvent) -> None:
        apply_banned_handler(self.store, self.push, self.clock)(event)

    def on_user_warned(self, event: DomainEvent) -> None:
        account_warning_handler(self.store, self.push, self.clock)(event)

    def on_user_suspended(self, event: DomainEvent) -> None:
        account_suspended_handler(self.store, self.push, self.clock)(event)

    def on_refund_issued(self, event: DomainEvent) -> None:
        handler: NotifyOneUser = refund_issued_handler(self.store, self.push, self.clock)
        handler(event)

    # -- DPDP (Phase 4d)
    def erase_user(self, user_id: uuid.UUID) -> None:
        """Inbox and preferences (which hold their alert location) deleted."""
        from sqlalchemy import text

        with self.session_factory.begin() as s:
            s.execute(text("DELETE FROM notify.inbox WHERE user_id = :u"), {"u": user_id})
            s.execute(text("DELETE FROM notify.preferences WHERE user_id = :u"), {"u": user_id})

    def export_for(self, user_id: uuid.UUID) -> dict[str, object]:
        from sqlalchemy import text

        with self.session_factory() as s:
            inbox = [
                dict(r)
                for r in s.execute(
                    text(
                        "SELECT type, title, body, read_at, created_at FROM notify.inbox "
                        "WHERE user_id = :u ORDER BY created_at"
                    ),
                    {"u": user_id},
                ).mappings()
            ]
        prefs = self.store.get_prefs(user_id)
        loc = prefs.alert_location
        return {
            "inbox": inbox,
            "notification_preferences": {
                "push_enabled": prefs.push_enabled,
                "job_alert_radius_km": prefs.job_alert_radius_km,
                "alert_location": {"lat": loc.lat, "lng": loc.lng} if loc else None,
            },
        }


def build_notifications(
    settings: Settings, session_factory: sessionmaker[Session], audience: AudienceFilter
) -> NotificationsServices:
    """``audience`` is Identity's "active freelancers with this skill" query, passed in by the
    app's composition root (modules never import each other)."""
    # Only the console channel exists today; FCM is chosen here once credentials exist.
    return NotificationsServices(
        session_factory=session_factory, audience=audience, channel=ConsolePushChannel()
    )
