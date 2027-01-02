"""Notifications use cases: the inbox API and the worker-side event handlers (doc 2, doc 8).

Inbox first, push second (doc 1): the inbox row is the source of truth and is written in a
transaction; the push is a best-effort hint sent afterwards. Redelivery of the same event is
harmless because ``notify.inbox`` is UNIQUE (user_id, source_event_id): a second attempt
inserts nothing, so nothing is pushed twice.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import Protocol

from gigssy.modules.notifications import InboxItemDTO
from gigssy.modules.notifications.domain.availability import Availability
from gigssy.modules.notifications.domain.models import (
    IST,
    InboxType,
    NotificationPreferences,
    clock_text,
    fanout_radius_cap_km,
    ist_day_start,
    when_text,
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

    def availability_for(self, user_ids: list[uuid.UUID]) -> dict[uuid.UUID, Availability]: ...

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

    def send(
        self, user_id: uuid.UUID, title: str, body: str, data: Mapping[str, str] | None = None
    ) -> None: ...


@dataclass
class PushSender:
    """Strategy (channel) behind a circuit breaker. Returns False instead of raising: a push
    that could not go out stays un-pushed (and does not count toward the daily cap)."""

    channel: PushChannel
    breaker: CircuitBreaker

    def try_send(
        self, user_id: uuid.UUID, title: str, body: str, data: Mapping[str, str] | None = None
    ) -> bool:
        """``data``: the type and the ids, so a tap opens the right page. Never words or names."""
        try:
            self.breaker.call(lambda: self.channel.send(user_id, title, body, data))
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


def _at(value: object) -> datetime | None:
    try:
        return datetime.fromisoformat(str(value))
    except ValueError:
        return None


def _rupees(paise: object) -> str:
    n = int(str(paise or 0))
    return f"₹{n // 100:,}" if n % 100 == 0 else f"₹{n / 100:,.2f}"


def _gig_line(p: dict[str, object]) -> str:
    """ "₹800 · Sat 2 Jan, 4:00 pm · HSR Layout": what people decide by, without opening it."""
    per = {"hour": " an hour", "day": " a day"}.get(str(p.get("pay_unit")), "")
    starts = _at(p.get("starts_at"))
    parts = [
        f"{_rupees(p['pay_paise'])}{per}" if p.get("pay_paise") else "",
        when_text(starts) if starts else "",
        str(p.get("area_label") or "Nearby"),
    ]
    return " · ".join(filter(None, parts))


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
        invited = set(str(p.get("invited_ids") or "").split(","))  # told before (6.8)
        candidates = [c for c in candidates if str(c.user_id) not in invited]
        if not candidates:
            return
        if client_id is not None and self.hidden_from is not None:
            hidden = self.hidden_from(client_id)
            candidates = [c for c in candidates if c.user_id not in hidden]
            if not candidates:
                return
        candidates = self._who_can_work(candidates, p.get("starts_at"), now)
        if not candidates:
            return
        category = str(p.get("category", ""))
        wanted = self.audience([c.user_id for c in candidates], category)
        prefs = {c.user_id: c for c in candidates if c.user_id in wanted}
        if not prefs:
            return

        title = f"{self.title_prefix}: {p.get('title') or category}"
        body = _gig_line(p)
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
            if allowed and self.push.try_send(
                item.user_id, item.title, item.body, {"type": item.type, **item.data}
            ):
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

    def _who_can_work(
        self, people: list[NotificationPreferences], starts_at: object, now: datetime
    ) -> list[NotificationPreferences]:
        """6.9: nothing during a break, and only gigs at the times the worker chose."""
        if not starts_at:
            return people
        starts = datetime.fromisoformat(str(starts_at))
        said = self.store.availability_for([c.user_id for c in people])
        return [
            c for c in people if c.user_id not in said or said[c.user_id].wants_alert(starts, now)
        ]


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
        keys = ("job_id", "application_id", "freelancer_id", "dispute_id")
        data: dict[str, str] = {k: str(p[k]) for k in keys if k in p}
        item = NewInboxItem(
            new_id(), user_id, self.type_, self.title(p), self.body(p), data, event.event_id
        )
        if not self.store.add_items([item]):
            return  # already delivered
        prefs = self.store.prefs_for([user_id]).get(user_id) or NotificationPreferences(user_id)
        if prefs.can_send_transactional_push() and self.push.try_send(
            user_id, item.title, item.body, {"type": item.type, **item.data}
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


def application_declined_handler(
    store: NotifyStore, push: PushSender, clock: Clock
) -> NotifyOneUser:
    """Jobs ApplicationDeclined -> the worker, so nobody keeps the time free for nothing."""
    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="freelancer_id",
        type_=InboxType.APPLICATION_DECLINED,
        title=lambda p: f"Not chosen this time: {p.get('title') or 'gig'}",
        body=lambda _p: "The client won't need you for this gig. See other gigs near you.",
    )


def gig_full_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    """Jobs JobFilled -> people still waiting. They are not declined: a place can open again."""
    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="user_id",
        type_=InboxType.GIG_FULL,
        title=lambda p: f"Gig is full: {p.get('title') or 'gig'}",
        body=lambda _p: (
            "All places are taken. If one opens again, the client can still choose you."
        ),
    )


def gig_soon_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    """Jobs GigSoon -> each hired worker, 2 hours before the start."""

    def body(p: dict[str, object]) -> str:
        starts = _at(p.get("starts_at"))
        at = f"at {clock_text(starts)}" if starts else "soon"
        return f"It starts {at} in {p.get('area_label') or 'your area'}. Tap for the details."

    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="user_id",
        type_=InboxType.GIG_SOON,
        title=lambda p: f"Your gig starts soon: {p.get('title') or 'gig'}",
        body=body,
    )


def gig_soon_client_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    """The same moment, to the client."""

    def body(p: dict[str, object]) -> str:
        starts = _at(p.get("starts_at"))
        who = "1 worker is" if p.get("workers") == "1" else f"{p.get('workers')} workers are"
        return f"{who} booked for {clock_text(starts) if starts else 'it'}. Tap to see who."

    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="user_id",
        type_=InboxType.GIG_SOON_CLIENT,
        title=lambda p: f"Starting soon: {p.get('title') or 'your gig'}",
        body=body,
    )


def gig_boosted_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    """Jobs JobPromoted -> the client: the payment arrived and the boost is running."""
    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="client_id",
        type_=InboxType.GIG_BOOSTED,
        title=lambda p: f"Boost is on: {p.get('title') or 'your gig'}",
        body=lambda _p: "Your payment arrived. More workers near you see this gig now.",
    )


def plan_paid_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    """Payments PlanPaid -> the worker: a purchase (also when they closed the app while paying)
    or a month taken by autopay."""

    def body(p: dict[str, object]) -> str:
        until = _at(p.get("access_until"))
        end = f" until {until.astimezone(IST):%d %b %Y}".replace(" 0", " ") if until else ""
        what = "Autopay went through" if p.get("autopay") == "true" else "Your payment arrived"
        return f"{what}. You can apply to gigs{end}."

    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="user_id",
        type_=InboxType.PLAN_PAID,
        title=lambda p: "Your plan is renewed" if p.get("autopay") == "true" else "Your plan is on",
        body=body,
    )


def free_days_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    """Payments ReferralRewarded -> both people of the referral."""
    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="user_id",
        type_=InboxType.FREE_DAYS,
        title=lambda p: f"You got {p.get('days')} free days",
        body=lambda _p: "A thank-you for the invite. They are added to your plan already.",
    )


def rating_received_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    """Reviews RatingSubmitted -> the person rated. No stars here: lock screens are public."""
    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="ratee_id",
        type_=InboxType.RATING_RECEIVED,
        title=lambda _p: "You got a new rating",
        body=lambda _p: "Somebody you worked with rated you. Tap to see it.",
    )


def account_open_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    """Safety UserReinstated -> the person."""
    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="user_id",
        type_=InboxType.ACCOUNT_OPEN,
        title=lambda _p: "Your account is open again",
        body=lambda _p: "You can post gigs and apply as before.",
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


def job_changed_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    """6.4: the client changed the pay or the time of a gig this person is waiting for."""

    def body(p: dict[str, object]) -> str:
        what = {"pay": "The pay", "time": "The time"}.get(
            str(p.get("changed")), "The pay and the time"
        )
        verb = "have" if " and " in what else "has"
        return f"{what} {verb} changed. Open the gig to see if it still suits you."

    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="user_id",
        type_=InboxType.JOB_CHANGED,
        title=lambda p: f"Changed: {p.get('title') or 'a gig you applied to'}",
        body=body,
    )


def job_cancelled_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    """Jobs JobCancelled -> everybody whose application closed with it. The reason is not shown:
    a staff reason is for the audit log."""

    def body(p: dict[str, object]) -> str:
        if p.get("hired") != "true":
            return "The gig you applied to will not take place, so your application is closed."
        try:
            starts = datetime.fromisoformat(str(p.get("starts_at"))).astimezone(IST)
        except ValueError:
            return "This gig will not take place. Please don't go there."
        day = starts.strftime("%d %b").lstrip("0")
        at = starts.strftime("%I:%M %p").lstrip("0").lower()
        return f"The gig on {day} at {at} will not take place. Please don't go there."

    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="user_id",
        type_=InboxType.JOB_CANCELLED,
        title=lambda p: f"Cancelled: {p.get('title') or 'a gig you applied to'}",
        body=body,
    )


def worker_withdrew_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    """Jobs ApplicationWithdrawn -> the client, only when the worker was already accepted."""
    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="client_id",
        type_=InboxType.WORKER_WITHDREW,
        title=lambda p: f"Worker withdrew: {p.get('title') or 'your gig'}",
        body=lambda _p: "A worker you accepted can't come. The place is free again.",
    )


def saved_gig_soon_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    """Jobs SavedGigSoon -> the person who saved it and hasn't answered yet."""

    def body(p: dict[str, object]) -> str:
        places = int(str(p.get("places") or 1))
        free = "1 place" if places == 1 else f"{places} places"
        try:
            starts = datetime.fromisoformat(str(p.get("starts_at"))).astimezone(IST)
        except ValueError:
            return f"A gig you saved starts soon and has {free} free."
        at = starts.strftime("%I:%M %p").lstrip("0").lower()
        return f"A gig you saved starts at {at} and has {free} free."

    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="user_id",
        type_=InboxType.SAVED_GIG_SOON,
        title=lambda p: f"Starting soon: {p.get('title') or 'a gig you saved'}",
        body=body,
    )


def worker_arrived_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    """Jobs WorkerArrived -> the client. "Says": nobody checked it."""
    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="client_id",
        type_=InboxType.WORKER_ARRIVED,
        title=lambda p: f"Worker arrived: {p.get('title') or 'your gig'}",
        body=lambda _p: "Your worker says they are at the place. Open the gig to see who.",
    )


def gig_invite_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    """Jobs GigInvited -> somebody the client rated 5 stars (6.8)."""

    def body(p: dict[str, object]) -> str:
        try:
            until = datetime.fromisoformat(str(p.get("public_from"))).astimezone(IST)
        except ValueError:
            return "You worked for this client before. Everyone nearby can see the gig too."
        at = until.strftime("%I:%M %p").lstrip("0").lower()
        return f"You worked for this client before. Only invited people see it until {at}."

    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="user_id",
        type_=InboxType.GIG_INVITE,
        title=lambda p: f"You're invited: {p.get('title') or 'a new gig'}",
        body=body,
    )


def unlock_granted_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="freelancer_id",
        type_=InboxType.UNLOCK_GRANTED,
        title=lambda _p: "Contact unlocked",
        body=lambda _p: "Open the gig to call the client and see the address.",
    )


def refund_issued_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    def _rupees(p: dict[str, object]) -> str:
        paise = int(str(p.get("amount_paise") or 0))
        return f"₹{paise // 100}" if paise % 100 == 0 else f"₹{paise / 100:.2f}"

    def _body(p: dict[str, object]) -> str:
        arrives = "It reaches your account in 5-7 working days, by the way you paid."
        if not p.get("plan_until"):
            return arrives
        until = datetime.fromisoformat(str(p["plan_until"]))
        if until <= clock.now():
            return f"{arrives} Your plan has ended. To apply to gigs, choose a plan again."
        ends = until.astimezone(IST).strftime("%d %b %Y").lstrip("0")
        return f"{arrives} Its unused plan days are removed. You can apply to gigs until {ends}."

    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="user_id",
        type_=InboxType.REFUND_ISSUED,
        title=lambda p: f"Refund of {_rupees(p)} issued",
        body=_body,
    )


def plan_ending_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    """Payments PlanEndingSoon -> the worker (no auto-pay): renew to keep applying."""

    def _when(p: dict[str, object]) -> str:
        try:
            ends = datetime.fromisoformat(str(p.get("access_until")))
        except ValueError:
            return "soon"
        return "on " + ends.astimezone(IST).strftime("%d %b")

    def _price(p: dict[str, object]) -> str:
        paise = int(str(p.get("from_paise") or p.get("total_paise") or 0))
        return f"₹{paise // 100}" if paise % 100 == 0 else f"₹{paise / 100:.2f}"

    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="user_id",
        type_=InboxType.PLAN_ENDING,
        title=lambda p: f"Your Gigssy plan ends {_when(p)}",
        body=lambda p: f"Plans start at {_price(p)}, GST included. Renew to keep applying to gigs.",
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


_CONTACT_TEXT = {
    "phone": (
        "Your mobile number was changed",
        "Not you? Set a new password now and write to Gigssy from Help.",
    ),
    "email": (
        "Your email address was changed",
        "Not you? Write to Gigssy from Help at once.",
    ),
    "phone_removed": (
        "Your mobile number was removed",
        "It belongs to another person on Gigssy. Sign in with your email and add your own number "
        "in Settings.",
    ),
}


_CONTACT_BY_STAFF = (
    "Your email address was changed",
    "Gigssy did this after comparing your ID. Now set a password with Forgot password, then add "
    "your mobile number in Settings. Not you? Write to us at once.",
)


def _contact_text(p: dict[str, object]) -> tuple[str, str]:
    if (p["kind"], p.get("source")) == ("email", "staff"):
        return _CONTACT_BY_STAFF
    return _CONTACT_TEXT[str(p["kind"])]


def contact_changed_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    """Identity ContactChanged -> the account it happened to (A4)."""
    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="user_id",
        type_=InboxType.CONTACT_CHANGED,
        title=lambda p: _contact_text(p)[0],
        body=lambda p: _contact_text(p)[1],
    )


_NOT_YOU = "Not you? Set a new password now and tell an admin."
_SECOND_STEP_TEXT = {
    "set_up": ("Your staff sign-in code is set up", f"On a new authenticator app. {_NOT_YOU}"),
    "recovery_code": ("A recovery code was used", f"To sign in to the staff console. {_NOT_YOU}"),
    "reset": (
        "Your staff sign-in code was reset",
        "An admin did this. You are signed out everywhere; set up a new code at your next staff "
        "sign-in.",
    ),
}


def second_step_changed_handler(
    store: NotifyStore, push: PushSender, clock: Clock
) -> NotifyOneUser:
    """Identity StaffSecondStepChanged -> the member of staff (A5)."""
    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="user_id",
        type_=InboxType.SECOND_STEP_CHANGED,
        title=lambda p: _SECOND_STEP_TEXT[str(p["change"])][0],
        body=lambda p: _SECOND_STEP_TEXT[str(p["change"])][1],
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


_PART_NAMES = {"photo": "photo", "name": "name", "bio": "text about you"}


def _removed(p: dict[str, object]) -> str:
    names = [_PART_NAMES[x] for x in str(p["parts"]).split(",")]
    return names[0] if len(names) == 1 else f"{', '.join(names[:-1])} and {names[-1]}"


def profile_removed_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    """Identity ProfilePartsRemoved -> the person (A7)."""
    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="user_id",
        type_=InboxType.PROFILE_REMOVED,
        title=lambda _p: "Part of your profile was removed",
        body=lambda p: (
            f"Gigssy removed your {_removed(p)} because it doesn't follow our Terms of use. "
            "Please add a new one. If this happens again, your account can be suspended."
        ),
    )


def client_no_show_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    """Safety ClientNoShowCounted -> the client (A6)."""
    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="user_id",
        type_=InboxType.CLIENT_NO_SHOW,
        title=lambda _p: "A no-show was added to your record",
        body=lambda _p: (
            "A worker came to your gig and Gigssy found that you didn't. If this is wrong, open "
            "a help case about the gig."
        ),
    )


def gig_reopened_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    """Jobs GigReopened -> the client and everyone who was on it (A6)."""
    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="user_id",
        type_=InboxType.GIG_REOPENED,
        title=lambda p: f"Not finished yet: {p.get('title') or 'your gig'}",
        body=lambda _p: (
            "It was marked as done by mistake, so Gigssy put it back to in progress. Nothing "
            "else changed."
        ),
    )


def gig_hidden_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    """Jobs GigHidden -> its client (A6). Not why: the note is for staff, as with a cancel."""
    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="client_id",
        type_=InboxType.GIG_HIDDEN,
        title=lambda p: f"Hidden for now: {p.get('title') or 'your gig'}",
        body=lambda _p: (
            "Gigssy is checking this gig, so new people can't find it. People who already "
            "applied still see it. Questions? Contact support."
        ),
    )


def gig_shown_handler(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
    return NotifyOneUser(
        store,
        push,
        clock,
        recipient_key="client_id",
        type_=InboxType.GIG_SHOWN,
        title=lambda p: f"Visible again: {p.get('title') or 'your gig'}",
        body=lambda _p: "Gigssy checked this gig. People can find it again.",
    )


def _case_handler(
    type_: str, title: Callable[[dict[str, object]], str]
) -> Callable[[NotifyStore, PushSender, Clock], NotifyOneUser]:
    """Staff's own words are the body: the person reads the answer without opening the case."""

    def build(store: NotifyStore, push: PushSender, clock: Clock) -> NotifyOneUser:
        return NotifyOneUser(
            store,
            push,
            clock,
            recipient_key="user_id",
            type_=type_,
            title=title,
            body=lambda p: str(p.get("body", "")),
        )

    return build


case_reply_handler = _case_handler(
    InboxType.CASE_REPLY, lambda p: f"Gigssy support answered case GIG-{p.get('case_no')}"
)
case_decided_handler = _case_handler(
    InboxType.CASE_DECIDED, lambda p: f"Case GIG-{p.get('case_no')} is decided"
)
case_notice_handler = _case_handler(
    InboxType.CASE_NOTICE, lambda _p: "A message from Gigssy support about a gig"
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
