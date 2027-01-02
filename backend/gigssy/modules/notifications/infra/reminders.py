"""Reminders people write themselves in the calendar (2 Jan 2027).

The worker calls ``send_due`` every minute. The inbox items and ``sent_at`` are saved together, so a
crash in between can lose a buzz but never an inbox item, and nobody is told twice.
"""

from __future__ import annotations

import json
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import TYPE_CHECKING

from sqlalchemy import text

from gigssy.modules.notifications.application.use_cases import NotifyStore, PushSender
from gigssy.modules.notifications.domain.models import (
    IST,
    InboxType,
    NotificationPreferences,
    when_text,
)
from gigssy.shared.kernel import Clock, Conflict, DomainError, NotFound, new_id
from gigssy.shared.months import Month, month_of

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

MAX_UPCOMING = 100
MAX_AHEAD = timedelta(days=400)  # the app's calendar ends with the month a year from now
BATCH = 300  # per run (a minute): each push is one call to Google


class RemindersFull(Conflict):
    code = "REMINDERS_FULL"


class ReminderPast(DomainError):
    code = "REMINDER_PAST"


@dataclass(frozen=True)
class Reminder:
    reminder_id: uuid.UUID
    text: str
    at: datetime
    minutes_before: int


@dataclass(frozen=True)
class ReminderMonth:
    month: str
    first_month: str | None
    items: list[Reminder]


@dataclass
class Reminders:
    session_factory: sessionmaker[Session]
    store: NotifyStore
    push: PushSender
    clock: Clock

    def of(self, user_id: uuid.UUID, month: Month) -> ReminderMonth:
        with self.session_factory() as s:
            rows = s.execute(
                text(
                    "SELECT id, body, at, minutes_before FROM notify.reminders "
                    "WHERE user_id = :u AND at >= :start AND at < :end ORDER BY at, id"
                ),
                {"u": user_id, "start": month.start, "end": month.end},
            ).all()
            first = s.scalar(
                text("SELECT min(at) FROM notify.reminders WHERE user_id = :u"), {"u": user_id}
            )
        return ReminderMonth(
            month=month.label,
            first_month=month_of(first) if first else None,
            items=[Reminder(r.id, r.body, r.at, r.minutes_before) for r in rows],
        )

    def save(self, user_id: uuid.UUID, r: Reminder) -> None:
        """New, or changed. A new time is told again; other words alone are not."""
        now = self.clock.now()
        remind_at = r.at - timedelta(minutes=r.minutes_before)
        if r.at > now + MAX_AHEAD:
            raise DomainError("a reminder can be at most a year ahead")
        with self.session_factory.begin() as s:
            # One save at a time per person, or two at once could both be "number 100".
            s.execute(
                text("SELECT pg_advisory_xact_lock(hashtextextended('reminders:' || :u, 0))"),
                {"u": str(user_id)},
            )
            old = s.execute(
                text("SELECT user_id, remind_at FROM notify.reminders WHERE id = :id FOR UPDATE"),
                {"id": r.reminder_id},
            ).first()
            if old is not None and old.user_id != user_id:
                raise NotFound("reminder")  # somebody else's id: say nothing more
            if remind_at <= now and (old is None or old.remind_at != remind_at):
                raise ReminderPast("that time has already passed")
            upcoming = s.scalar(
                text(
                    "SELECT count(*) FROM notify.reminders "
                    "WHERE user_id = :u AND id <> :id AND at > :now"
                ),
                {"u": user_id, "id": r.reminder_id, "now": now},
            )
            if int(upcoming or 0) >= MAX_UPCOMING:
                raise RemindersFull(f"at most {MAX_UPCOMING} reminders; delete one first")
            s.execute(
                text(
                    """
                    INSERT INTO notify.reminders (id, user_id, body, at, minutes_before, remind_at)
                    VALUES (:id, :u, :body, :at, :before, :remind_at)
                    ON CONFLICT (id) DO UPDATE SET
                        body = EXCLUDED.body, at = EXCLUDED.at,
                        minutes_before = EXCLUDED.minutes_before, remind_at = EXCLUDED.remind_at,
                        sent_at = CASE WHEN reminders.remind_at = EXCLUDED.remind_at
                                       THEN reminders.sent_at END
                    WHERE reminders.user_id = EXCLUDED.user_id
                    """
                ),
                {
                    "id": r.reminder_id, "u": user_id, "body": r.text, "at": r.at,
                    "before": r.minutes_before, "remind_at": remind_at,
                },
            )  # fmt: skip

    def delete(self, user_id: uuid.UUID, reminder_id: uuid.UUID) -> None:
        with self.session_factory.begin() as s:
            s.execute(
                text("DELETE FROM notify.reminders WHERE id = :id AND user_id = :u"),
                {"id": reminder_id, "u": user_id},
            )

    def send_due(self) -> int:
        """The worker, every minute. Late after a stop is still sent: the text says for when."""
        now = self.clock.now()
        with self.session_factory.begin() as s:
            due = s.execute(
                text(
                    "SELECT id, user_id, body, at FROM notify.reminders "
                    "WHERE sent_at IS NULL AND remind_at <= :now "
                    "ORDER BY remind_at LIMIT :n FOR UPDATE SKIP LOCKED"
                ),
                {"now": now, "n": BATCH},
            ).all()
            if not due:
                return 0
            items = [
                (new_id(), r.user_id, r.body, f"Your reminder for {when_text(r.at)}.", r)
                for r in due
            ]
            s.execute(
                text(
                    "INSERT INTO notify.inbox (id, user_id, type, title, body, data, "
                    "source_event_id) VALUES (:id, :u, :t, :title, :body, CAST(:data AS jsonb), "
                    ":id)"
                ),
                [
                    {
                        "id": item_id, "u": user_id, "t": InboxType.REMINDER, "title": title,
                        "body": body, "data": json.dumps(_day(r.at)),
                    }
                    for item_id, user_id, title, body, r in items
                ],
            )  # fmt: skip
            s.execute(
                text("UPDATE notify.reminders SET sent_at = :now WHERE id = :id"),
                [{"now": now, "id": r.id} for r in due],
            )
        # The person chose this time, so their quiet hours don't hold it. Only the main switch does.
        prefs = self.store.prefs_for(list({i[1] for i in items}))
        pushed = [
            item_id
            for item_id, user_id, title, body, r in items
            if (
                prefs.get(user_id) or NotificationPreferences(user_id)
            ).can_send_transactional_push()
            and self.push.try_send(user_id, title, body, _data(r.at))
        ]
        self.store.mark_pushed(pushed, now)
        return len(due)


def _day(at: datetime) -> dict[str, str]:
    """The app opens the calendar on this day."""
    return {"day": at.astimezone(IST).date().isoformat()}


def _data(at: datetime) -> dict[str, str]:
    return {"type": InboxType.REMINDER, **_day(at)}
