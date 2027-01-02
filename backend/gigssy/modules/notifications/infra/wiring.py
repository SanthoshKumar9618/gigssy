"""Composition root for Notifications (doc 5, DIP).

The push channel and its circuit breaker are shared and long-lived (the breaker must remember
failures across events); the store opens a fresh session per call, so it is thread-safe.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from typing import TYPE_CHECKING

from gigssy.modules.notifications.application.dispatch import NotificationChannel
from gigssy.modules.notifications.application.use_cases import (
    AudienceFilter,
    GetInbox,
    GetPreferences,
    MarkInboxRead,
    NotifyNearbyFreelancers,
    NotifyOneUser,
    PushSender,
    UpdatePreferences,
    account_open_handler,
    account_suspended_handler,
    account_warning_handler,
    application_accepted_handler,
    application_declined_handler,
    application_new_handler,
    apply_banned_handler,
    case_decided_handler,
    case_notice_handler,
    case_reply_handler,
    client_no_show_handler,
    contact_changed_handler,
    free_days_handler,
    gig_boosted_handler,
    gig_full_handler,
    gig_hidden_handler,
    gig_invite_handler,
    gig_reopened_handler,
    gig_shown_handler,
    gig_soon_client_handler,
    gig_soon_handler,
    job_cancelled_handler,
    job_changed_handler,
    job_expired_handler,
    kyc_decided_handler,
    no_show_handler,
    no_show_voided_handler,
    plan_ending_handler,
    plan_paid_handler,
    police_decided_handler,
    profile_removed_handler,
    rate_gig_handler,
    rating_received_handler,
    refund_issued_handler,
    saved_gig_soon_handler,
    second_step_changed_handler,
    unlock_granted_handler,
    worker_arrived_handler,
    worker_withdrew_handler,
)
from gigssy.modules.notifications.domain.availability import Availability
from gigssy.modules.notifications.domain.push import CHAT_MESSAGE
from gigssy.modules.notifications.infra.adapters import ConsolePushChannel, FcmPushChannel
from gigssy.modules.notifications.infra.postgres import SqlNotifyStore
from gigssy.modules.notifications.infra.reminders import Reminders
from gigssy.modules.notifications.infra.staff_messages import Audience, StaffMessages
from gigssy.shared.kernel import Clock, DomainEvent, SystemClock
from gigssy.shared.resilience import CircuitBreaker

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

    from gigssy.config import Settings


WIDE_BOOST_EXTRA_KM = 5  # a "wide" boost reaches each freelancer's own radius + 5 km


@dataclass
class NotificationsServices:
    session_factory: sessionmaker[Session]
    audience: AudienceFilter
    channel: NotificationChannel
    clock: Clock = field(default_factory=SystemClock)
    # Chat presence (wired by the composition root): is this user's socket alive right now?
    online: Callable[[uuid.UUID], bool] | None = None
    # Identity's display name (composition root), for "New message from Kavya".
    name_of: Callable[[uuid.UUID], str | None] | None = None
    # Safety's "blocked either way" (composition root): no gig alerts across a block.
    hidden_from: Callable[[uuid.UUID], frozenset[uuid.UUID]] | None = None

    city_audience: Audience | None = None
    city_audience_size: Callable[[str | None, str | None], int] | None = None
    is_active_user: Callable[[uuid.UUID], bool | None] | None = None

    def __post_init__(self) -> None:
        self.store = SqlNotifyStore(self.session_factory)
        self.push = PushSender(self.channel, CircuitBreaker("push"))

    def staff_messages(self) -> StaffMessages:
        """A9. Who belongs to a city or role is Identity's answer (composition root)."""
        assert self.city_audience and self.city_audience_size and self.is_active_user
        return StaffMessages(
            self.session_factory,
            self.store,
            self.push,
            self.clock,
            self.city_audience,
            self.city_audience_size,
            self.is_active_user,
        )

    # -- API use cases
    def inbox(self) -> GetInbox:
        return GetInbox(self.store)

    def mark_read(self) -> MarkInboxRead:
        return MarkInboxRead(self.store)

    def get_prefs(self) -> GetPreferences:
        return GetPreferences(self.store)

    def update_prefs(self) -> UpdatePreferences:
        return UpdatePreferences(self.store)

    def availability(self, user_id: uuid.UUID) -> Availability:
        return self.store.availability_for([user_id]).get(user_id) or Availability(user_id)

    def free_today(self, user_ids: list[uuid.UUID]) -> set[uuid.UUID]:
        """For the green dot on profiles and favourites (composition root)."""
        now = self.clock.now()
        return {u for u, a in self.store.availability_for(user_ids).items() if a.free_today(now)}

    # -- outbox event handlers (run by the worker's relay)
    def on_job_posted(self, event: DomainEvent) -> None:
        NotifyNearbyFreelancers(
            self.store, self.audience, self.push, self.clock, hidden_from=self.hidden_from
        )(event)

    def on_job_promoted(self, event: DomainEvent) -> None:
        """JobPromoted (Jobs, after a paid boost) -> alert again. Same BR-19 cap and quiet
        hours as any job alert; freelancers already told about this job get one more line
        in the inbox only if it is a NEW event (dedupe is per event)."""
        wide = event.payload.get("tier") == "wide"
        NotifyNearbyFreelancers(
            self.store,
            self.audience,
            self.push,
            self.clock,
            extra_km=WIDE_BOOST_EXTRA_KM if wide else 0,
            title_prefix="Gig near you" if wide else "Urgent gig near you",
            hidden_from=self.hidden_from,
        )(event)

    def on_application_submitted(self, event: DomainEvent) -> None:
        handler: NotifyOneUser = application_new_handler(self.store, self.push, self.clock)
        handler(event)

    def on_applicant_accepted(self, event: DomainEvent) -> None:
        handler: NotifyOneUser = application_accepted_handler(self.store, self.push, self.clock)
        handler(event)

    def on_job_expired(self, event: DomainEvent) -> None:
        handler: NotifyOneUser = job_expired_handler(self.store, self.push, self.clock)
        handler(event)

    def on_job_changed(self, event: DomainEvent) -> None:
        """One item for each person still waiting; the inbox dedupes per (user, event)."""
        handler = job_changed_handler(self.store, self.push, self.clock)
        for person in filter(None, str(event.payload.get("freelancer_ids") or "").split(",")):
            handler(
                DomainEvent(
                    event.type,
                    event.aggregate_id,
                    {**event.payload, "user_id": person},
                    event.version,
                    event.event_id,
                )
            )

    def on_job_cancelled(self, event: DomainEvent) -> None:
        """One item for each person who was hired or still waiting."""
        handler = job_cancelled_handler(self.store, self.push, self.clock)
        for key, hired in (("hired_freelancer_ids", "true"), ("waiting_freelancer_ids", "false")):
            for person in filter(None, str(event.payload.get(key) or "").split(",")):
                handler(
                    DomainEvent(
                        event.type,
                        event.aggregate_id,
                        {**event.payload, "user_id": person, "hired": hired},
                        event.version,
                        event.event_id,
                    )
                )

    def on_gig_reopened(self, event: DomainEvent) -> None:
        handler = gig_reopened_handler(self.store, self.push, self.clock)
        workers = str(event.payload.get("freelancer_ids") or "").split(",")
        for person in filter(None, [str(event.payload["client_id"]), *workers]):
            handler(
                DomainEvent(
                    event.type,
                    event.aggregate_id,
                    {**event.payload, "user_id": person},
                    event.version,
                    event.event_id,
                )
            )

    def on_gig_hidden(self, event: DomainEvent) -> None:
        gig_hidden_handler(self.store, self.push, self.clock)(event)

    def on_gig_shown(self, event: DomainEvent) -> None:
        gig_shown_handler(self.store, self.push, self.clock)(event)

    def on_profile_removed(self, event: DomainEvent) -> None:
        profile_removed_handler(self.store, self.push, self.clock)(event)

    def on_client_no_show(self, event: DomainEvent) -> None:
        client_no_show_handler(self.store, self.push, self.clock)(event)

    def on_application_withdrawn(self, event: DomainEvent) -> None:
        """Someone who was only waiting may leave quietly; a hired one leaves a gap to fill."""
        if event.payload.get("held_slot") == "true":
            worker_withdrew_handler(self.store, self.push, self.clock)(event)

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
            sender = _first_name(self.name_of, event.payload.get("sender_id"))
            self.push.try_send(
                user_id,
                f"New message from {sender}" if sender else "New message",
                "Tap to read and reply.",
                {
                    "type": CHAT_MESSAGE,
                    "conversation_id": str(event.payload.get("conversation_id") or ""),
                },
            )

    def on_application_declined(self, event: DomainEvent) -> None:
        application_declined_handler(self.store, self.push, self.clock)(event)

    def on_job_filled(self, event: DomainEvent) -> None:
        """Once per person and gig, also when it opens and fills again."""
        handler = gig_full_handler(self.store, self.push, self.clock)
        once = replace(event, event_id=uuid.uuid5(event.aggregate_id, "JobFilled"))
        for person in filter(None, str(event.payload.get("freelancer_ids") or "").split(",")):
            handler(_for(once, person))

    def on_gig_soon(self, event: DomainEvent) -> None:
        """Everybody hired, and the client."""
        workers = [f for f in str(event.payload.get("freelancer_ids") or "").split(",") if f]
        to_worker = gig_soon_handler(self.store, self.push, self.clock)
        for person in workers:
            to_worker(_for(event, person))
        to_client = gig_soon_client_handler(self.store, self.push, self.clock)
        to_client(_for(event, str(event.payload["client_id"])))

    def on_boost_started(self, event: DomainEvent) -> None:
        gig_boosted_handler(self.store, self.push, self.clock)(event)

    def on_plan_paid(self, event: DomainEvent) -> None:
        plan_paid_handler(self.store, self.push, self.clock)(event)

    def on_referral_rewarded(self, event: DomainEvent) -> None:
        free_days_handler(self.store, self.push, self.clock)(event)

    def on_rating_submitted(self, event: DomainEvent) -> None:
        rating_received_handler(self.store, self.push, self.clock)(event)

    def on_user_reinstated(self, event: DomainEvent) -> None:
        account_open_handler(self.store, self.push, self.clock)(event)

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

    def on_no_show_voided(self, event: DomainEvent) -> None:
        no_show_voided_handler(self.store, self.push, self.clock)(event)

    def on_dispute_replied(self, event: DomainEvent) -> None:
        case_reply_handler(self.store, self.push, self.clock)(event)

    def on_dispute_decided(self, event: DomainEvent) -> None:
        case_decided_handler(self.store, self.push, self.clock)(event)

    def on_dispute_notice(self, event: DomainEvent) -> None:
        case_notice_handler(self.store, self.push, self.clock)(event)

    def on_apply_banned(self, event: DomainEvent) -> None:
        apply_banned_handler(self.store, self.push, self.clock)(event)

    def on_user_warned(self, event: DomainEvent) -> None:
        account_warning_handler(self.store, self.push, self.clock)(event)

    def on_user_suspended(self, event: DomainEvent) -> None:
        account_suspended_handler(self.store, self.push, self.clock)(event)

    def on_contact_changed(self, event: DomainEvent) -> None:
        contact_changed_handler(self.store, self.push, self.clock)(event)

    def on_second_step_changed(self, event: DomainEvent) -> None:
        second_step_changed_handler(self.store, self.push, self.clock)(event)

    def on_kyc_decided(self, event: DomainEvent) -> None:
        handler: NotifyOneUser = kyc_decided_handler(self.store, self.push, self.clock)
        handler(event)

    def on_police_check_decided(self, event: DomainEvent) -> None:
        handler: NotifyOneUser = police_decided_handler(self.store, self.push, self.clock)
        handler(event)

    def on_refund_issued(self, event: DomainEvent) -> None:
        handler: NotifyOneUser = refund_issued_handler(self.store, self.push, self.clock)
        handler(event)

    def on_saved_gig_soon(self, event: DomainEvent) -> None:
        handler: NotifyOneUser = saved_gig_soon_handler(self.store, self.push, self.clock)
        handler(event)

    def on_worker_arrived(self, event: DomainEvent) -> None:
        handler: NotifyOneUser = worker_arrived_handler(self.store, self.push, self.clock)
        handler(event)

    def on_gig_invited(self, event: DomainEvent) -> None:
        handler: NotifyOneUser = gig_invite_handler(self.store, self.push, self.clock)
        handler(event)

    def on_plan_ending_soon(self, event: DomainEvent) -> None:
        handler: NotifyOneUser = plan_ending_handler(self.store, self.push, self.clock)
        handler(event)

    def reminders(self) -> Reminders:
        return Reminders(self.session_factory, self.store, self.push, self.clock)

    # -- DPDP (Phase 4d)
    def erase_user(self, user_id: uuid.UUID) -> None:
        """Inbox and preferences (which hold their alert location) deleted."""
        from sqlalchemy import text

        with self.session_factory.begin() as s:
            s.execute(text("DELETE FROM notify.inbox WHERE user_id = :u"), {"u": user_id})
            s.execute(text("DELETE FROM notify.preferences WHERE user_id = :u"), {"u": user_id})
            s.execute(text("DELETE FROM notify.availability WHERE user_id = :u"), {"u": user_id})
            s.execute(text("DELETE FROM notify.reminders WHERE user_id = :u"), {"u": user_id})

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
            reminders = [
                dict(r)
                for r in s.execute(
                    text(
                        "SELECT body AS text, at, minutes_before, created_at FROM notify.reminders "
                        "WHERE user_id = :u ORDER BY at"
                    ),
                    {"u": user_id},
                ).mappings()
            ]
        prefs = self.store.get_prefs(user_id)
        loc = prefs.alert_location
        can_work = self.availability(user_id)
        return {
            "inbox": inbox,
            "reminders": reminders,
            "availability": {
                "usual_week": sorted(can_work.week),
                "available_on": can_work.free_on,
                "break_from": can_work.paused_from,
                "break_to": can_work.paused_to,
            },
            "notification_preferences": {
                "push_enabled": prefs.push_enabled,
                "job_alert_radius_km": prefs.job_alert_radius_km,
                "alert_location": {"lat": loc.lat, "lng": loc.lng} if loc else None,
            },
        }


def _for(event: DomainEvent, person: str) -> DomainEvent:
    """The same event for one person; the inbox dedupes per (user, event)."""
    return DomainEvent(
        event.type,
        event.aggregate_id,
        {**event.payload, "user_id": person},
        event.version,
        event.event_id,
        event.occurred_at,
    )


def _first_name(name_of: Callable[[uuid.UUID], str | None] | None, sender: object) -> str:
    """ "" when unknown (an erased account): the push then says only "New message"."""
    if name_of is None or not sender:
        return ""
    words = (name_of(uuid.UUID(str(sender))) or "").split()
    return words[0] if words else ""


PushTokens = Callable[[uuid.UUID], list[str]]


def _build_channel(
    settings: Settings,
    push_tokens: PushTokens | None,
    forget_token: Callable[[str], None] | None,
) -> NotificationChannel:
    if settings.push_provider == "console":
        return ConsolePushChannel()
    if settings.push_provider == "fcm":
        if push_tokens is None or forget_token is None:
            raise RuntimeError("PUSH_PROVIDER=fcm needs the device-token lookup wired in")
        return FcmPushChannel(settings.fcm_project_id, push_tokens, forget_token)
    raise RuntimeError(f"unknown PUSH_PROVIDER={settings.push_provider!r}")


def build_notifications(
    settings: Settings,
    session_factory: sessionmaker[Session],
    audience: AudienceFilter,
    push_tokens: PushTokens | None = None,
    forget_token: Callable[[str], None] | None = None,
) -> NotificationsServices:
    """``audience`` is Identity's "active freelancers with this skill" query, and
    ``push_tokens`` / ``forget_token`` are Identity's device registry, all passed in by the
    app's composition root (modules never import each other)."""
    return NotificationsServices(
        session_factory=session_factory,
        audience=audience,
        channel=_build_channel(settings, push_tokens, forget_token),
    )
