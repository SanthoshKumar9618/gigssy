"""identity.contact_changes (A4)."""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from gigssy.shared.audit import AuditEntry, SqlAuditLog
from gigssy.shared.kernel import Conflict

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

    from gigssy.shared.auth import Caller


class SqlContactChanges:
    def __init__(self, session: Session) -> None:
        self._s = session

    def add(self, row: dict[str, Any]) -> None:
        try:
            self._s.execute(
                text(
                    "INSERT INTO identity.contact_changes (id, user_id, kind, source, status, "
                    "old_enc, new_enc, reason, requested_by, requested_at, decided_by, decided_at) "
                    "VALUES (:id, :user_id, :kind, :source, :status, :old_enc, :new_enc, :reason, "
                    ":requested_by, :requested_at, :decided_by, :decided_at)"
                ),
                row,
            )
        except IntegrityError as exc:
            if "contact_changes_one_open" not in str(exc.orig):
                raise
            raise Conflict("the same change is already waiting for a second admin") from exc

    def get_for_update(self, change_id: uuid.UUID) -> dict[str, Any] | None:
        r = (
            self._s.execute(
                text("SELECT * FROM identity.contact_changes WHERE id = :id FOR UPDATE"),
                {"id": change_id},
            )
            .mappings()
            .first()
        )
        return dict(r) if r else None

    def decide(
        self, change_id: uuid.UUID, status: str, by: uuid.UUID, at: datetime, note: str | None
    ) -> None:
        self._s.execute(
            text(
                "UPDATE identity.contact_changes SET status = :status, decided_by = :by, "
                "decided_at = :at, decision_note = :note WHERE id = :id"
            ),
            {"id": change_id, "status": status, "by": by, "at": at, "note": note},
        )

    def sign_out(self, user_id: uuid.UUID, at: datetime, forget_devices: bool) -> None:
        """In the same transaction as the change: never a new contact with the old sessions."""
        self._s.execute(
            text(
                "UPDATE identity.sessions SET revoked_at = :at "
                "WHERE user_id = :u AND revoked_at IS NULL"
            ),
            {"u": user_id, "at": at},
        )
        if forget_devices:
            self._s.execute(text("DELETE FROM identity.devices WHERE user_id = :u"), {"u": user_id})


@dataclass
class ContactChangesRead:
    """For admins, contacts in full; the view is audited like every other (``pii.contact``)."""

    session_factory: sessionmaker[Session]
    decrypt_phone: Callable[[bytes], str]
    decrypt_email: Callable[[bytes], str]

    def rows(
        self,
        viewer: Caller,
        status: str | None,
        user_id: uuid.UUID | None,
        limit: int,
        offset: int,
    ) -> list[dict[str, Any]]:
        with self.session_factory.begin() as s:
            found = s.execute(
                text(
                    """
                    SELECT c.id AS change_id, c.user_id, u.display_name AS user_name, c.kind,
                           c.source, c.status, c.old_enc, c.new_enc, c.reason, c.requested_by,
                           a.display_name AS requested_by_name, c.requested_at, c.decided_by,
                           b.display_name AS decided_by_name, c.decided_at, c.decision_note
                    FROM identity.contact_changes c
                    JOIN identity.users u ON u.id = c.user_id
                    LEFT JOIN identity.users a ON a.id = c.requested_by
                    LEFT JOIN identity.users b ON b.id = c.decided_by
                    WHERE (CAST(:status AS text) IS NULL OR c.status = :status)
                      AND (CAST(:user AS uuid) IS NULL OR c.user_id = :user)
                    ORDER BY c.requested_at DESC, c.id LIMIT :limit OFFSET :offset
                    """
                ),
                {"status": status, "user": user_id, "limit": limit, "offset": offset},
            ).mappings()
            out = [self._shown(dict(r)) for r in found]
            if out:
                kind = "user" if user_id else "user_list"
                SqlAuditLog(s).append(
                    AuditEntry(viewer.user_id, "staff", "pii.contact", kind, user_id,
                               {"contact_changes": len(out)}, viewer.ip)
                )  # fmt: skip
            return out

    def _shown(self, r: dict[str, Any]) -> dict[str, Any]:
        decrypt = self.decrypt_email if r["kind"] == "email" else self.decrypt_phone
        old, new = r.pop("old_enc"), r.pop("new_enc")
        return r | {
            "old": decrypt(bytes(old)) if old else None,
            "new": decrypt(bytes(new)) if new else None,
        }

    def notice_address(self, change_id: uuid.UUID) -> str | None:
        """Where to warn the account: the email it had before this change. For a phone change
        that is the email it has now. None = it has none (or was erased meanwhile)."""
        with self.session_factory() as s:
            r = s.execute(
                text(
                    "SELECT CASE WHEN c.kind = 'email' THEN c.old_enc ELSE k.email_enc END AS enc "
                    "FROM identity.contact_changes c "
                    "LEFT JOIN identity.credentials k ON k.user_id = c.user_id WHERE c.id = :id"
                ),
                {"id": change_id},
            ).first()
        return self.decrypt_email(bytes(r.enc)) if r and r.enc else None
