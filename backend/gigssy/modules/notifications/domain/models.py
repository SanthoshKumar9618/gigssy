"""Notifications bounded context: inbox items & daily push-cap / quiet-hours rules (BR-19)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime, time, timedelta, timezone

from gigssy.shared.kernel import DomainError, GeoPoint

# India has one time zone and no daylight saving, so a fixed offset is exact (and needs no
# tzdata package on Windows). Quiet hours and "per day" in BR-19 are IST.
IST = timezone(timedelta(hours=5, minutes=30), "IST")

MAX_ALERT_RADIUS_KM = 25
# Doc 8 backpressure: when the worker is behind, job alerts shrink to 2 km until it recovers.
BACKPRESSURE_RADIUS_KM = 2
BACKPRESSURE_LAG = timedelta(minutes=2)


class InboxType:
    """``notify.inbox.type`` values (doc 4)."""

    JOB_NEARBY = "job_nearby"
    APPLICATION_NEW = "application_new"
    APPLICATION_ACCEPTED = "application_accepted"
    JOB_EXPIRED = "job_expired"
    JOB_CHANGED = "job_changed"
    JOB_CANCELLED = "job_cancelled"
    WORKER_WITHDREW = "worker_withdrew"
    SAVED_GIG_SOON = "saved_gig_soon"
    WORKER_ARRIVED = "worker_arrived"
    GIG_INVITE = "gig_invite"
    UNLOCK_GRANTED = "unlock_granted"
    REFUND_ISSUED = "refund_issued"
    ACCOUNT_WARNING = "account_warning"
    ACCOUNT_SUSPENDED = "account_suspended"
    CONTACT_CHANGED = "contact_changed"
    SECOND_STEP_CHANGED = "second_step_changed"
    RATE_GIG = "rate_gig"
    NO_SHOW = "no_show"
    APPLY_BANNED = "apply_banned"
    NO_SHOW_VOIDED = "no_show_voided"
    KYC_DECIDED = "kyc_decided"
    POLICE_DECIDED = "police_decided"
    PLAN_ENDING = "plan_ending"
    CLIENT_NO_SHOW = "client_no_show"  # A6, to the client
    GIG_REOPENED = "gig_reopened"
    GIG_HIDDEN = "gig_hidden"
    GIG_SHOWN = "gig_shown"
    PROFILE_REMOVED = "profile_removed"  # A7
    STAFF_MESSAGE = "staff_message"  # A9, to one person
    ANNOUNCEMENT = "announcement"
    GIG_SOON = "gig_soon"  # to the hired workers
    GIG_SOON_CLIENT = "gig_soon_client"
    APPLICATION_DECLINED = "application_declined"
    GIG_FULL = "gig_full"  # to people still waiting for an answer
    RATING_RECEIVED = "rating_received"
    GIG_BOOSTED = "gig_boosted"
    PLAN_PAID = "plan_paid"
    FREE_DAYS = "free_days"  # from a referral
    ACCOUNT_OPEN = "account_open"  # a hold has ended
    REMINDER = "reminder"  # written by the person, in the calendar
    CASE_REPLY = "case_reply"
    CASE_DECIDED = "case_decided"
    CASE_NOTICE = "case_notice"  # to the other person on the gig, when staff write to them


def clock_text(at: datetime) -> str:
    """ "4:00 pm" in India."""
    local = at.astimezone(IST)
    return f"{local.hour % 12 or 12}:{local:%M} {'am' if local.hour < 12 else 'pm'}"


def when_text(at: datetime) -> str:
    """ "Sat 2 Jan, 4:00 pm". Never "today": the inbox still shows it tomorrow."""
    local = at.astimezone(IST)
    return f"{local:%a} {local.day} {local:%b}, {clock_text(at)}"


def ist_day_start(now: datetime) -> datetime:
    """Midnight IST of ``now``'s IST day, as an aware datetime (the daily cap's window)."""
    local = now.astimezone(IST)
    return local.replace(hour=0, minute=0, second=0, microsecond=0)


def fanout_radius_cap_km(event_occurred_at: datetime, now: datetime) -> int:
    """Doc 8: if this JobPosted waited over 2 minutes in the queue, use the 2 km radius."""
    return (
        BACKPRESSURE_RADIUS_KM
        if now - event_occurred_at > BACKPRESSURE_LAG
        else (MAX_ALERT_RADIUS_KM)
    )


@dataclass
class NotificationPreferences:
    user_id: uuid.UUID
    push_enabled: bool = True
    job_alert_radius_km: int = 5
    quiet_from: time | None = None
    quiet_to: time | None = None
    max_job_pushes_per_day: int = 20
    alert_location: GeoPoint | None = None  # where "jobs near me" is measured from

    def __post_init__(self) -> None:
        if not 1 <= self.job_alert_radius_km <= MAX_ALERT_RADIUS_KM:
            raise DomainError("job_alert_radius_km must be 1..25")
        if not 1 <= self.max_job_pushes_per_day <= 50:
            raise DomainError("max_job_pushes_per_day must be 1..50")
        if (self.quiet_from is None) != (self.quiet_to is None):
            raise DomainError("set both quiet_from and quiet_to, or neither")

    def in_quiet_hours(self, local_ist_time: time) -> bool:
        if not (self.quiet_from and self.quiet_to):
            return False
        if self.quiet_from <= self.quiet_to:
            return self.quiet_from <= local_ist_time <= self.quiet_to
        # wraps midnight, e.g. 22:00 -> 07:00
        return local_ist_time >= self.quiet_from or local_ist_time <= self.quiet_to

    def can_send_job_push(self, local_ist_time: time, sent_today: int) -> bool:
        if not self.push_enabled or sent_today >= self.max_job_pushes_per_day:
            return False
        return not self.in_quiet_hours(local_ist_time)

    def can_send_transactional_push(self) -> bool:
        """Applications and acceptances are about the user's own gigs: not capped, and not
        held by quiet hours (a client wants to know someone applied). Only the master switch."""
        return self.push_enabled
