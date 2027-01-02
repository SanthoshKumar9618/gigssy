"""How a push looks and behaves on the phone, by what it is about (2 Jan 2027).

Android shows each channel as its own line in the phone's settings, with its own sound and
importance: somebody can silence news and still hear a message. The app creates the same channels
(``app/src/lib/push.ts``); a phone with an older app falls back to its one old channel.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import timedelta

from gigssy.modules.notifications.domain.models import InboxType

CHAT_MESSAGE = "chat_message"  # push only: the conversation itself is the record


@dataclass(frozen=True)
class PushLook:
    channel: str
    # After this it is not worth showing any more (the phone was off). None = Google's 4 weeks.
    ttl: timedelta | None = None
    urgent: bool = True  # wakes a sleeping phone


MESSAGES = PushLook("messages", timedelta(days=2))
GIGS = PushLook("gigs", timedelta(days=2))
NEARBY = PushLook("nearby", timedelta(hours=3))
REMINDERS = PushLook("reminders", timedelta(days=1))
SOON = PushLook("reminders", timedelta(hours=2))
ACCOUNT = PushLook("account")
NEWS = PushLook("news", timedelta(days=3), urgent=False)

_LOOKS: dict[str, PushLook] = {
    CHAT_MESSAGE: MESSAGES,
    InboxType.STAFF_MESSAGE: MESSAGES,
    InboxType.CASE_REPLY: MESSAGES,
    InboxType.CASE_DECIDED: MESSAGES,
    InboxType.CASE_NOTICE: MESSAGES,
    InboxType.JOB_NEARBY: NEARBY,
    InboxType.GIG_SOON: SOON,
    InboxType.GIG_SOON_CLIENT: SOON,
    InboxType.SAVED_GIG_SOON: SOON,
    InboxType.REMINDER: REMINDERS,
    InboxType.APPLICATION_NEW: GIGS,
    InboxType.APPLICATION_ACCEPTED: GIGS,
    InboxType.APPLICATION_DECLINED: GIGS,
    InboxType.GIG_FULL: GIGS,
    InboxType.JOB_EXPIRED: GIGS,
    InboxType.JOB_CHANGED: GIGS,
    InboxType.JOB_CANCELLED: GIGS,
    InboxType.WORKER_WITHDREW: GIGS,
    InboxType.WORKER_ARRIVED: GIGS,
    InboxType.GIG_INVITE: GIGS,
    InboxType.UNLOCK_GRANTED: GIGS,
    InboxType.GIG_BOOSTED: GIGS,
    InboxType.RATE_GIG: GIGS,
    InboxType.RATING_RECEIVED: GIGS,
    InboxType.GIG_REOPENED: GIGS,
    InboxType.GIG_HIDDEN: GIGS,
    InboxType.GIG_SHOWN: GIGS,
    InboxType.ANNOUNCEMENT: NEWS,
}


def look_of(type_: str) -> PushLook:
    """Money, ID checks and everything about the account itself: ``ACCOUNT``."""
    return _LOOKS.get(type_, ACCOUNT)
