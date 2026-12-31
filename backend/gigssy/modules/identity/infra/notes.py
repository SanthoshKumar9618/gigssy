"""Staff notes on a person (A10): what the next member of staff should know.

Only added to, so nobody rewrites what a colleague read. Never shown to the person, and deleted
with their account. The audit log says who wrote one and when, not what.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from sqlalchemy import text

from gigssy.shared.audit import AuditEntry, SqlAuditLog
from gigssy.shared.kernel import Clock, Conflict, Forbidden, NotFound, new_id

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker


@dataclass
class StaffNotes:
    session_factory: sessionmaker[Session]
    clock: Clock

    def of(self, staff_id: uuid.UUID, user_id: uuid.UUID) -> list[dict[str, Any]]:
        self._not_own(staff_id, user_id)
        with self.session_factory() as s:
            rows = s.execute(
                text(
                    "SELECT n.id AS note_id, n.body, n.author_id, a.display_name AS author_name, "
                    "n.created_at FROM identity.staff_notes n "
                    "JOIN identity.users a ON a.id = n.author_id "
                    "WHERE n.user_id = :u ORDER BY n.created_at DESC, n.id LIMIT 100"
                ),
                {"u": user_id},
            ).mappings()
            return [dict(r) for r in rows]

    def add(self, staff_id: uuid.UUID, user_id: uuid.UUID, body: str, ip: str | None) -> None:
        self._not_own(staff_id, user_id)
        note_id = new_id()
        with self.session_factory.begin() as s:
            status = s.scalar(
                text("SELECT status FROM identity.users WHERE id = :u FOR SHARE"), {"u": user_id}
            )
            if status is None:
                raise NotFound("user")
            if status == "deleted":
                raise Conflict("this account is erased")
            s.execute(
                text(
                    "INSERT INTO identity.staff_notes (id, user_id, author_id, body, created_at) "
                    "VALUES (:id, :u, :by, :body, :at)"
                ),
                {
                    "id": note_id,
                    "u": user_id,
                    "by": staff_id,
                    "body": body,
                    "at": self.clock.now(),
                },
            )
            data = {"note_id": str(note_id)}
            SqlAuditLog(s).append(
                AuditEntry(staff_id, "staff", "note.add", "user", user_id, data, ip)
            )

    @staticmethod
    def _not_own(staff_id: uuid.UUID, user_id: uuid.UUID) -> None:
        if staff_id == user_id:
            raise Forbidden("notes about your own account are for your colleagues")
