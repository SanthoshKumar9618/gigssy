"""Staff write to people (A9): to one person, or an announcement to a city or role.

* One person: any admin, at once. It lands in the inbox; the phone buzzes like for any alert
  about the account. Nobody can answer it there: the text should say what to do.
* Announcement: one admin writes, another approves; at most ``PER_DAY`` a day (IST). The worker
  sends it in batches (``send_due``): the inbox rows and the place it got to are saved together,
  so a crash in between can lose a few buzzes but never an inbox item, and never sends twice.
"""

from __future__ import annotations

import json
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Protocol

from sqlalchemy import bindparam, text
from sqlalchemy.dialects.postgresql import ARRAY, UUID

from gigssy.modules.notifications.application.use_cases import NotifyStore, PushSender
from gigssy.modules.notifications.domain.models import (
    IST,
    InboxType,
    NotificationPreferences,
    ist_day_start,
)
from gigssy.shared.audit import AuditEntry, SqlAuditLog
from gigssy.shared.kernel import Clock, Conflict, DomainError, Forbidden, NotFound, new_id

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

PER_DAY = 2
PUSH_BATCH = 300  # people per run (a minute): each push is one call to Google
QUIET_BATCH = 5000  # inbox only: one INSERT
_LOCK = 7_044_001  # any number of our own: approvals wait for each other, so the limit holds
_UUIDS = ARRAY(UUID(as_uuid=True))

_ROW = """
SELECT a.id AS announcement_id, a.title, a.body, a.city_code, c.name AS city_name, a.role,
       a.push, a.status, a.requested_by, r.display_name AS requested_by_name, a.requested_at,
       a.decided_by, d.display_name AS decided_by_name, a.decided_at, a.people, a.finished_at
FROM notify.announcements a
LEFT JOIN kernel.cities c ON c.code = a.city_code
LEFT JOIN identity.public_profiles r ON r.id = a.requested_by
LEFT JOIN identity.public_profiles d ON d.id = a.decided_by
"""


class Audience(Protocol):
    """Identity's answer: active accounts by home city and role, in id order."""

    def __call__(
        self, city: str | None, role: str | None, after: uuid.UUID | None, limit: int
    ) -> list[uuid.UUID]: ...


@dataclass
class StaffMessages:
    session_factory: sessionmaker[Session]
    store: NotifyStore
    push: PushSender
    clock: Clock
    audience: Audience
    audience_size: Callable[[str | None, str | None], int]
    is_active: Callable[[uuid.UUID], bool | None]  # None = no such account

    # ------------------------------------------------------------ one person
    def write_to(
        self, staff_id: uuid.UUID, user_id: uuid.UUID, title: str, body: str, ip: str | None
    ) -> None:
        if staff_id == user_id:
            raise Forbidden("you can't write to your own account")
        active = self.is_active(user_id)
        if active is None:
            raise NotFound("user")
        if not active:
            raise Conflict("this account is erased or being erased")
        item_id = new_id()
        with self.session_factory.begin() as s:
            s.execute(
                text(
                    "INSERT INTO notify.inbox (id, user_id, type, title, body, data, "
                    "source_event_id) VALUES (:id, :u, :t, :title, :body, '{}', :id)"
                ),
                {
                    "id": item_id, "u": user_id, "t": InboxType.STAFF_MESSAGE,
                    "title": title, "body": body,
                },
            )  # fmt: skip
            SqlAuditLog(s).append(
                # Not the text: it can hold personal data, and the audit log is never erased.
                AuditEntry(staff_id, "staff", "message.send", "user", user_id, {"title": title}, ip)
            )
        prefs = self.store.prefs_for([user_id]).get(user_id) or NotificationPreferences(user_id)
        if prefs.can_send_transactional_push() and self.push.try_send(
            user_id, title, body, {"type": InboxType.STAFF_MESSAGE}
        ):
            self.store.mark_pushed([item_id], self.clock.now())

    def sent_to(self, user_id: uuid.UUID) -> list[dict[str, Any]]:
        with self.session_factory() as s:
            rows = s.execute(
                text(
                    "SELECT id AS message_id, title, body, created_at, read_at FROM notify.inbox "
                    "WHERE user_id = :u AND type = :t ORDER BY created_at DESC LIMIT 50"
                ),
                {"u": user_id, "t": InboxType.STAFF_MESSAGE},
            ).mappings()
            return [dict(r) for r in rows]

    # ------------------------------------------------------------ announcements
    def list(self, limit: int, offset: int) -> list[dict[str, Any]]:
        with self.session_factory() as s:
            rows = s.execute(
                text(f"{_ROW} ORDER BY a.requested_at DESC, a.id LIMIT :n OFFSET :o"),
                {"n": limit, "o": offset},
            ).mappings()
            return [dict(r) for r in rows]

    def ask(
        self,
        staff_id: uuid.UUID,
        title: str,
        body: str,
        city: str | None,
        role: str | None,
        push: bool,
        ip: str | None,
    ) -> uuid.UUID:
        announcement_id = new_id()
        with self.session_factory.begin() as s:
            if city and not s.scalar(
                text("SELECT 1 FROM kernel.cities WHERE code = :c AND is_live"), {"c": city}
            ):
                raise DomainError(f"Gigssy is not live in {city}")
            s.execute(
                text(
                    "INSERT INTO notify.announcements (id, title, body, city_code, role, push, "
                    "status, requested_by, requested_at) "
                    "VALUES (:id, :title, :body, :city, :role, :push, 'requested', :by, :at)"
                ),
                {
                    "id": announcement_id, "title": title, "body": body, "city": city,
                    "role": role, "push": push, "by": staff_id, "at": self.clock.now(),
                },
            )  # fmt: skip
            data = {"title": title, "city": city, "role": role, "push": push}
            self._audit(s, staff_id, "announcement.request", announcement_id, data, ip)
        return announcement_id

    def decide(
        self, staff_id: uuid.UUID, announcement_id: uuid.UUID, approve: bool, ip: str | None
    ) -> None:
        now = self.clock.now()
        with self.session_factory.begin() as s:
            row = self._lock_row(s, announcement_id)
            if row["status"] != "requested":
                raise Conflict("this announcement is already decided")
            if approve:
                if row["requested_by"] == staff_id:
                    raise Forbidden("another admin has to approve what you wrote")
                s.execute(text("SELECT pg_advisory_xact_lock(:k)"), {"k": _LOCK})
                today = s.scalar(
                    text(
                        "SELECT count(*) FROM notify.announcements WHERE decided_at >= :day "
                        "AND status IN ('sending', 'sent', 'stopped')"
                    ),
                    {"day": ist_day_start(now)},
                )
                if int(today or 0) >= PER_DAY:
                    raise Conflict(f"at most {PER_DAY} announcements a day; approve it tomorrow")
            s.execute(
                text(
                    "UPDATE notify.announcements SET status = :st, decided_by = :by, "
                    "decided_at = :at WHERE id = :id"
                ),
                {
                    "st": "sending" if approve else "rejected", "by": staff_id, "at": now,
                    "id": announcement_id,
                },
            )  # fmt: skip
            action = "announcement.approve" if approve else "announcement.reject"
            self._audit(s, staff_id, action, announcement_id, {"title": row["title"]}, ip)

    def stop(self, staff_id: uuid.UUID, announcement_id: uuid.UUID, ip: str | None) -> None:
        """Any admin, for a mistake seen too late: whoever has it keeps it, nobody else gets it."""
        with self.session_factory.begin() as s:
            row = self._lock_row(s, announcement_id)
            if row["status"] != "sending":
                raise Conflict("only an announcement that is being sent can be stopped")
            s.execute(
                text(
                    "UPDATE notify.announcements SET status = 'stopped', finished_at = :at "
                    "WHERE id = :id"
                ),
                {"at": self.clock.now(), "id": announcement_id},
            )
            data = {"title": row["title"], "people": row["people"]}
            self._audit(s, staff_id, "announcement.stop", announcement_id, data, ip)

    def send_due(self) -> int:
        """The worker, every minute: one batch of the oldest approved one. Returns people told."""
        with self.session_factory.begin() as s:
            row = (
                s.execute(
                    text(
                        "SELECT id, title, body, city_code, role, push, sent_to "
                        "FROM notify.announcements WHERE status = 'sending' "
                        "ORDER BY decided_at LIMIT 1 FOR UPDATE SKIP LOCKED"
                    )
                )
                .mappings()
                .first()
            )
            if row is None:
                return 0
            size = PUSH_BATCH if row["push"] else QUIET_BATCH
            people = self.audience(row["city_code"], row["role"], row["sent_to"], size)
            items = {u: new_id() for u in people}
            if items:
                s.execute(
                    text(
                        "INSERT INTO notify.inbox (id, user_id, type, title, body, data, "
                        "source_event_id) "
                        "SELECT x.id, x.u, :t, :title, :body, CAST(:data AS jsonb), :src "
                        "FROM unnest(:ids, :people) AS x(id, u) "
                        "ON CONFLICT (user_id, source_event_id) DO NOTHING"
                    ).bindparams(bindparam("ids", type_=_UUIDS), bindparam("people", type_=_UUIDS)),
                    {
                        "t": InboxType.ANNOUNCEMENT, "title": row["title"], "body": row["body"],
                        "data": json.dumps({}), "src": row["id"],
                        "ids": list(items.values()), "people": people,
                    },
                )  # fmt: skip
            s.execute(
                text(
                    "UPDATE notify.announcements SET people = people + :n, "
                    "sent_to = COALESCE(:last, sent_to), "
                    "status = CASE WHEN :done THEN 'sent' ELSE status END, "
                    "finished_at = CASE WHEN :done THEN CAST(:at AS timestamptz) END "
                    "WHERE id = :id"
                ),
                {
                    "n": len(people), "last": people[-1] if people else None,
                    "done": len(people) < size, "at": self.clock.now(), "id": row["id"],
                },
            )  # fmt: skip
        if row["push"]:
            self._buzz(items, row["title"], row["body"])
        return len(people)

    def _buzz(self, items: dict[uuid.UUID, uuid.UUID], title: str, body: str) -> None:
        now = self.clock.now()
        prefs = self.store.prefs_for(list(items))
        pushed: list[uuid.UUID] = []
        for user_id, item_id in items.items():
            p = prefs.get(user_id) or NotificationPreferences(user_id)
            # Not about something of their own, so quiet hours count, as for gig alerts.
            if not p.push_enabled or p.in_quiet_hours(now.astimezone(IST).time()):
                continue
            if self.push.try_send(user_id, title, body, {"type": InboxType.ANNOUNCEMENT}):
                pushed.append(item_id)
        self.store.mark_pushed(pushed, now)

    @staticmethod
    def _lock_row(s: Session, announcement_id: uuid.UUID) -> Any:
        row = (
            s.execute(
                text(
                    "SELECT title, status, requested_by, people FROM notify.announcements "
                    "WHERE id = :id FOR UPDATE"
                ),
                {"id": announcement_id},
            )
            .mappings()
            .first()
        )
        if row is None:
            raise NotFound("announcement")
        return row

    @staticmethod
    def _audit(
        s: Session, by: uuid.UUID, action: str, about: uuid.UUID, data: dict[str, Any], ip: Any
    ) -> None:
        SqlAuditLog(s).append(AuditEntry(by, "staff", action, "announcement", about, data, ip))
