"""Notifications use cases: the inbox API and the worker-side event handlers (doc 2, doc 8).

Inbox first, push second (doc 1): the inbox row is the source of truth and is written in a
transaction; the push is a best-effort hint sent afterwards. Redelivery of the same event is
harmless because ``notify.inbox`` is UNIQUE (user_id, source_event_id): a second attempt
inserts nothing, so nothing is pushed twice.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import Protocol

from gigssy.modules.notifications import InboxItemDTO
from gigssy.modules.notifications.domain.models import (
    IST,
    InboxType,
    NotificationPreferences,
    fanout_radius_cap_km,
    ist_day_start,
)
from gigssy.shared.kernel import Clock, DomainEvent, GeoPoint, new_id
from gigssy.shared.observability import get_logger
from gigssy.shared.resilience import CircuitBreaker, CircuitOpen, TransientError

logger = get_logger(__name__)


# ---------------------------------------------------------------- ports
@dataclass(frozen=True)
class NewInboxItem:
    id: uuid.UUID
    user_id: uuid.UUID
    type: str
    title: str
    body: str
    data: dict[str, str]
    source_event_id: uuid.UUID


class NotifyStore(Protocol):
    """Everything in the ``notify`` schema. Each call is its own short transaction."""

    def list_inbox(
        self, user_id: uuid.UUID, limit: int, before: datetime | None
    ) -> list[InboxItemDTO]: ...

    def unread_count(self, user_id: uuid.UUID) -> int: ...

    def mark_read(self, user_id: uuid.UUID, item_ids: list[uuid.UUID] | None) -> int: ...

    def get_prefs(self, user_id: uuid.UUID) -> NotificationPreferences: ...

    def save_prefs(self, prefs: NotificationPreferences) -> None: ...

    def prefs_for(self, user_ids: list[uuid.UUID]) -> dict[uuid.UUID, NotificationPreferences]: ...

    def alert_candidates(
        self,
        point: GeoPoint,
        max_radius_km: int,
        exclude: uuid.UUID | None,
        extra_km: int = 0,
    ) -> list[NotificationPreferences]: ...

    def add_items(self, items: list[NewInboxItem]) -> list[NewInboxItem]:
        """Insert, skipping duplicates of (user_id, source_event_id). Returns the new ones."""
        ...

    def job_pushes_since(
        self, user_ids: list[uuid.UUID], since: datetime
    ) -> dict[uuid.UUID, int]: ...

    def mark_pushed(self, item_ids: list[uuid.UUID], at: datetime) -> None: ...


# Identity's answer to "which of these users are active freelancers for this category?"
AudienceFilter = Callable[[list[uuid.UUID], str], set[uuid.UUID]]


class PushChannel(Protocol):
    name: str

    def send(self, user_id: uuid.UUID, title: str, body: str) -> None: ...


@dataclass
class PushSender:
    """Strategy (channel) behind a circuit breaker. Returns False instead of raising: a push
    that could not go out stays un-pushed (and does not count toward the daily cap)."""

    channel: PushChannel
    breaker: CircuitBreaker

    def try_send(self, user_id: uuid.UUID, title: str, body: str) -> bool:
        try:
            self.breaker.call(lambda: self.channel.send(user_id, title, body))
            return True
        except (TransientError, CircuitOpen) as exc:
            logger.warning(
                "push_skipped", extra={"user_id": str(user_id), "reason": type(exc).__name__}
            )
            return False


# ---------------------------------------------------------------- inbox API
@dataclass(frozen=True)
class InboxPage:
    items: list[InboxItemDTO]
    unread_count: int
    next_before: datetime | None


@dataclass
class GetInbox:
    store: NotifyStore

    def __call__(
        self, user_id: uuid.UUID, limit: int = 20, before: datetime | None = None
    ) -> InboxPage:
        items = self.store.list_inbox(user_id, limit + 1, before)  # +1: is there a next page?
        more = len(items) > limit
        items = items[:limit]
        return InboxPage(
            items=items,
            unread_count=self.store.unread_count(user_id),
            next_before=items[-1].created_at if more and items else None,
        )


@dataclass
class MarkInboxRead:
    store: NotifyStore

    def __call__(self, user_id: uuid.UUID, item_ids: list[uuid.UUID] | None) -> int:
        """``None`` = mark everything read. Only the caller's own rows are touched."""
        return self.store.mark_read(user_id, item_ids)


@dataclass
class GetPreferences:
    store: NotifyStore

    def __call__(self, user_id: uuid.UUID) -> NotificationPreferences:
        return self.store.get_prefs(user_id)


@dataclass
class UpdatePreferences:
    store: NotifyStore

    def __call__(self, prefs: NotificationPreferences) -> NotificationPreferences:
        self.store.save_prefs(prefs)  # domain __post_init__ already validated it
        return prefs


# ---------------------------------------------------------------- event handlers
def _uuid(value: object) -> uuid.UUID | None:
    try:
        return uuid.UUID(str(value))
    except (TypeError, ValueError):
        return None


@dataclass
class NotifyNearbyFreelancers:
    """JobPosted -> inbox row for every nearby, interested freelancer; push up to BR-19's cap.

    1. Candidates: preferences whose alert point is within *their own* radius of the job
       (GiST index; radius capped at 2 km when the queue is lagging, doc 8).
    2. Audience: Identity keeps only active freelancers with a matching skill.
    3. Inbox rows (dedupe on source_event_id), then pushes for rows that are new.
    """

    store: NotifyStore
    audience: AudienceFilter
    push: PushSender
    clock: Clock
    # Boosts (BR-18): a "wide" boost reaches each freelancer's own radius + extra_km.
    extra_km: int = 0
    title_prefix: str = "New gig near you"
    # Safety's answer (composition root): people blocked either way with the client hear
    # nothing about the client's gigs (F4.2: blocked people disappear from both sides).
    hidden_from: Callable[[uuid.UUID], frozenset[uuid.UUID]] | None = None

    def __call__(self, event: DomainEvent) -> None:
        p = event.payload
        if p.get("lat") is None or p.get("lng") is None:
            return
        now = self.clock.now()
        point = GeoPoint(float(p["lat"]), float(p["lng"]))
        cap_km = fanout_radius_cap_km(event.occurred_at, now)
        client_id = _uuid(p.get("client_id"))
        candidates = self.store.alert_candidates(
            point, cap_km, exclude=client_id, extra_km=self.extra_km
        )
        if not candidates:
            return
        if client_id is not None and self.hidden_from is not None:
            hidden = self.hidden_from(client_id)
            candidates = [c for c in candidates if c.user_id not in hidden]
            if not candidates:
                return
        category = str(p.get("category", ""))
        wanted = self.audience([c.user_id for c in candidates], category)
        prefs = {c.user_id: c for c in candidates if c.user_id in wanted}
        if not prefs:
            return

        title = f"{self.title_prefix}: {p.get('title') or category}"
        body = f"{p.get('area_label', 'Nearby')} - starts {str(p.get('starts_at', ''))[:16]}"
        data = {"job_id": str(p.get("job_id", "")), "category": category}
        new = self.store.add_items(
            [
                NewInboxItem(new_id(), uid, InboxType.JOB_NEARBY, title, body, data, event.event_id)
                for uid in prefs
            ]
        )
        if not new:
            return  # redelivery: everything was already in the inbox

        sent_today = self.store.job_pushes_since([i.user_id for i in new], ist_day_start(now))
        local_time = now.astimezone(IST).time()
        pushed: list[uuid.UUID] = []
        for item in new:
            allowed = prefs[item.user_id].can_send_job_push(
                local_time, sent_today.get(item.user_id, 0)
            )
            if allowed and self.push.try_send(item.user_id, item.title, item.body):
                pushed.append(item.id)
        self.store.mark_pushed(pushed, now)
        logger.info(
            "job_alert_fanout",
            extra={
                "job_id": data["job_id"],
                "candidates": len(candidates),
                "inboxed": len(new),
                "pushed": len(pushed),
                "radius_cap_km": cap_km,
            },
        )


@dataclass
class NotifyOneUser:
    """One transactional alert (not capped): ApplicationSubmitted -> client,
    ApplicantAccepted -> freelancer."""

    store: NotifyStore
    push: PushSender
    clock: Clock
    recipient_key: str
    type_: str
    title: Callable[[dict[str, object]], str]
    body: Callable[[dict[str, object]], str]

    def __call__(self, event: DomainEvent) -> None:
        p = event.payload
        user_id = _uuid(p.get(self.recipient_key))
        if user_id is None:
            return
        keys = ("job_id", "application_id", "freelancer_id")
        data: dict[str, str] = {k: str(p[k]) for k in keys if k in p}
        item = NewInboxItem(
            new_id(), user_id, self.type_, self.title(p), self.body(p), data, event.event_id
        )
        if not self.store.add_items([item]):
            return  # already delivered
        prefs = self.store.prefs_for([user_id]).get(user_id) or NotificationPreferences(user_id)
        if prefs.can_send_transactional_push() and self.push.try_send(
            user_id, item.title, item.body
        ):
            self.store.mark_pushed([item.id], self.clock.now())


def application_new_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="client_id",
        type_=InboxType.APPLICATION_NEW,
        title=lambda p: f"New applicant for {p.get('title') or 'your gig'}",
        body=lambda _p: "Open the gig to view their profile and accept.",
    )


def application_accepted_handler(
    store: NotifyStore, push: PushSender, clock: Clock
) -> NotifyOneUser:
    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="freelancer_id",
        type_=InboxType.APPLICATION_ACCEPTED,
        title=lambda p: f"You're accepted: {p.get('title') or 'gig'}",
        body=lambda _p: "Unlock the client's contact to confirm the details.",
    )


def job_expired_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="client_id",
        type_=InboxType.JOB_EXPIRED,
        title=lambda p: f"Expired: {p.get('title') or 'your gig'}",
        body=lambda _p: "Nobody was hired before the start time. Post it again with a new time.",
    )


def unlock_granted_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="freelancer_id",
        type_=InboxType.UNLOCK_GRANTED,
        title=lambda _p: "Contact unlocked",
        body=lambda _p: "Payment received. Open the gig to call the client and see the address.",
    )


def refund_issued_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    def _rupees(p: dict[str, object]) -> str:
        paise = int(str(p.get("amount_paise") or 0))
        return f"₹{paise // 100}" if paise % 100 == 0 else f"₹{paise / 100:.2f}"

    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="user_id",
        type_=InboxType.REFUND_ISSUED,
        title=lambda p: f"Refund of {_rupees(p)} issued",
        body=lambda _p: "It reaches your account in 5-7 working days, by the way you paid.",
    )


def plan_ending_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    """Payments PlanEndingSoon -> the worker (no auto-pay): renew before contacts lock again."""

    def _when(p: dict[str, object]) -> str:
        try:
            ends = datetime.fromisoformat(str(p.get("access_until")))
        except ValueError:
            return "soon"
        return "on " + ends.astimezone(IST).strftime("%d %b")

    def _price(p: dict[str, object]) -> str:
        paise = int(str(p.get("total_paise") or 0))
        return f"₹{paise // 100}" if paise % 100 == 0 else f"₹{paise / 100:.2f}"

    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="user_id",
        type_=InboxType.PLAN_ENDING,
        title=lambda p: f"Your Gigssy plan ends {_when(p)}",
        body=lambda p: (
            f"Renew for {_price(p)} (GST included) to keep unlocking client contacts, "
            "or turn on auto-pay."
        ),
    )


def kyc_decided_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    """Trust KycDecided -> the person. The text never says why it was refused: lock screens
    are public. The app's KYC screen shows the reason."""

    def approved(p: dict[str, object]) -> bool:
        return p.get("outcome") == "approved"

    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="user_id",
        type_=InboxType.KYC_DECIDED,
        title=lambda p: "You're verified" if approved(p) else "Verification not accepted",
        body=lambda p: (
            "Your ID check is done. You can apply for gigs and post them."
            if approved(p)
            else "Open Gigssy to see what to fix, then submit again."
        ),
    )


_POLICE_TEXT = {
    "cleared": (
        "Police verification done",
        "You can now apply for gigs that need a police check.",
    ),
    "expired": (
        "Police verification expired",
        "Open Gigssy to send a new certificate.",
    ),
}
_POLICE_REJECTED = (
    "Police verification not accepted",
    "Open Gigssy to send a clearer or newer certificate.",
)


def police_decided_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    """Trust PoliceCheckDecided (cleared | rejected | expired) -> the person."""

    def text(p: dict[str, object]) -> tuple[str, str]:
        return _POLICE_TEXT.get(str(p.get("outcome")), _POLICE_REJECTED)

    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="user_id",
        type_=InboxType.POLICE_DECIDED,
        title=lambda p: text(p)[0],
        body=lambda p: text(p)[1],
    )


def account_warning_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="user_id",
        type_=InboxType.ACCOUNT_WARNING,
        title=lambda _p: "A warning on your account",
        body=lambda _p: (
            "Gigssy staff reviewed a report about you. Please follow the community rules."
        ),
    )


def account_suspended_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="user_id",
        type_=InboxType.ACCOUNT_SUSPENDED,
        title=lambda _p: "Your account is on hold",
        body=lambda _p: (
            "You can't post or apply for now. Contact support if you think this is a mistake."
        ),
    )


def rate_gig_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="user_id",
        type_=InboxType.RATE_GIG,
        title=lambda p: f"How was {p.get('title') or 'the gig'}?",
        body=lambda _p: "Rate the other side within 72 hours. Ratings keep Gigssy safe.",
    )


def no_show_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="freelancer_id",
        type_=InboxType.NO_SHOW,
        title=lambda p: f"Marked as no-show: {p.get('title') or 'gig'}",
        body=lambda _p: (
            "Two no-shows in 30 days pause applying for 7 days. Contact support if this is wrong."
        ),
    )


def no_show_voided_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    """Safety NoShowVoided -> the worker. Says whether applying is open again."""
    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="user_id",
        type_=InboxType.NO_SHOW_VOIDED,
        title=lambda _p: "A no-show was removed from your record",
        body=lambda p: (
            "Gigssy reviewed it. You can apply for gigs again."
            if p.get("ban_lifted")
            else "Gigssy reviewed it. It no longer counts against you."
        ),
    )


def apply_banned_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="user_id",
        type_=InboxType.APPLY_BANNED,
        title=lambda _p: "Applying is paused for 7 days",
        body=lambda _p: "Two no-shows in 30 days. Your current gigs and chats still work.",
    )
