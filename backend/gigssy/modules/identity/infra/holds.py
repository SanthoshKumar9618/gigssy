"""identity.legal_holds (A3)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import text

if TYPE_CHECKING:
    from sqlalchemy.orm import Session


class SqlHolds:
    def __init__(self, session: Session) -> None:
        self._s = session

    def add(
        self,
        hold_id: uuid.UUID,
        user_id: uuid.UUID,
        reason: str,
        by: uuid.UUID,
        at: datetime,
        until: datetime,
    ) -> None:
        self._s.execute(
            text(
                "INSERT INTO identity.legal_holds (id, user_id, reason, placed_by, placed_at, "
                "until) VALUES (:id, :u, :reason, :by, :at, :until)"
            ),
            {"id": hold_id, "u": user_id, "reason": reason, "by": by, "at": at, "until": until},
        )

    def get_for_update(self, hold_id: uuid.UUID) -> dict[str, Any] | None:
        r = (
            self._s.execute(
                text(
                    "SELECT id, user_id, placed_by, until, released_at FROM identity.legal_holds "
                    "WHERE id = :id FOR UPDATE"
                ),
                {"id": hold_id},
            )
            .mappings()
            .first()
        )
        return dict(r) if r else None

    def release(self, hold_id: uuid.UUID, by: uuid.UUID, at: datetime, note: str) -> None:
        self._s.execute(
            text(
                "UPDATE identity.legal_holds SET released_by = :by, released_at = :at, "
                "release_note = :note WHERE id = :id"
            ),
            {"id": hold_id, "by": by, "at": at, "note": note},
        )

    def of(self, user_id: uuid.UUID, now: datetime) -> list[dict[str, Any]]:
        rows = self._s.execute(
            text(
                """
                SELECT h.id AS hold_id, h.reason, h.placed_by, p.display_name AS placed_by_name,
                       h.placed_at, h.until, h.released_by, r.display_name AS released_by_name,
                       h.released_at, h.release_note,
                       (h.released_at IS NULL AND h.until > :now) AS active
                FROM identity.legal_holds h
                JOIN identity.users p ON p.id = h.placed_by
                LEFT JOIN identity.users r ON r.id = h.released_by
                WHERE h.user_id = :u ORDER BY h.placed_at DESC
                """
            ),
            {"u": user_id, "now": now},
        ).mappings()
        return [dict(r) for r in rows]
