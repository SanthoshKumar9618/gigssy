"""identity.deletion_requests + the Identity side of the erasure (doc 4 "Account deletion")."""

from __future__ import annotations

import json
import uuid
from collections.abc import Collection
from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import text

if TYPE_CHECKING:
    from sqlalchemy.orm import Session


_HELD = (
    "EXISTS (SELECT 1 FROM identity.legal_holds h WHERE h.user_id = d.user_id "
    "AND h.released_at IS NULL AND h.until > :now)"
)


class SqlDeletions:
    def __init__(self, session: Session) -> None:
        self._s = session

    def open_for(self, user_id: uuid.UUID) -> dict[str, Any] | None:
        r = (
            self._s.execute(
                text(
                    "SELECT id, status, requested_at, erase_after FROM identity.deletion_requests "
                    "WHERE user_id = :u AND status IN ('requested','in_progress') FOR UPDATE"
                ),
                {"u": user_id},
            )
            .mappings()
            .first()
        )
        return dict(r) if r else None

    def create(self, request_id: uuid.UUID, user_id: uuid.UUID, erase_after: datetime) -> None:
        self._s.execute(
            text(
                "INSERT INTO identity.deletion_requests (id, user_id, status, erase_after) "
                "VALUES (:id, :u, 'requested', :after)"
            ),
            {"id": request_id, "u": user_id, "after": erase_after},
        )

    def cancel(self, request_id: uuid.UUID) -> None:
        self._s.execute(
            text("UPDATE identity.deletion_requests SET status = 'cancelled' WHERE id = :id"),
            {"id": request_id},
        )

    def due_users(self, now: datetime) -> list[uuid.UUID]:
        return list(
            self._s.execute(
                text(
                    "SELECT user_id FROM identity.deletion_requests "
                    "WHERE status = 'requested' AND erase_after <= :now"
                ),
                {"now": now},
            ).scalars()
        )

    def claim_due(
        self, now: datetime, limit: int, held: Collection[uuid.UUID]
    ) -> list[dict[str, Any]]:
        """Requests whose undo window ended and that nothing holds: mark them in_progress (SKIP
        LOCKED: one worker each) and hand them to the saga.

        Two statements on purpose: placing a hold locks the request first, so once we have the
        lock, the second statement sees every hold placed before it (each statement reads what
        is committed when it starts)."""
        ids = list(
            self._s.execute(
                text(
                    f"""
                    SELECT d.id FROM identity.deletion_requests d
                    WHERE d.status = 'requested' AND d.erase_after <= :now
                      AND NOT (d.user_id = ANY(CAST(:held AS uuid[]))) AND NOT {_HELD}
                    ORDER BY d.erase_after LIMIT :n FOR UPDATE SKIP LOCKED
                    """
                ),
                {"now": now, "n": limit, "held": [str(u) for u in held]},
            ).scalars()
        )
        rows = self._s.execute(
            text(
                f"""
                UPDATE identity.deletion_requests d SET status = 'in_progress', started_at = :now
                WHERE d.id = ANY(CAST(:ids AS uuid[])) AND NOT {_HELD}
                RETURNING d.id, d.user_id
                """
            ),
            {"now": now, "ids": [str(i) for i in ids]},
        ).mappings()
        return [dict(r) for r in rows]

    def mark_step(
        self, request_id: uuid.UUID, step: str, at: datetime, all_steps: list[str]
    ) -> str:
        """Record that one module finished; complete the request when all have."""
        r = (
            self._s.execute(
                text(
                    """
                    UPDATE identity.deletion_requests
                    SET steps = steps || jsonb_build_object(CAST(:step AS text), CAST(:at AS text))
                    WHERE id = :id RETURNING steps, status
                    """
                ),
                {"id": request_id, "step": step, "at": at.isoformat()},
            )
            .mappings()
            .one()
        )
        steps = r["steps"] if isinstance(r["steps"], dict) else json.loads(r["steps"])
        if r["status"] == "in_progress" and all(s in steps for s in all_steps):
            self._s.execute(
                text(
                    "UPDATE identity.deletion_requests SET status = 'completed', "
                    "completed_at = :at WHERE id = :id"
                ),
                {"id": request_id, "at": at},
            )
            return "completed"
        return str(r["status"])

    def admin_list(self, status: str | None, limit: int, offset: int) -> list[dict[str, Any]]:
        return [
            dict(r)
            for r in self._s.execute(
                text(
                    """
                    SELECT id AS request_id, user_id, status, requested_at, erase_after,
                           started_at, completed_at, steps,
                           (status = 'in_progress' AND started_at < now() - interval '1 hour')
                               AS stuck,
                           (SELECT max(h.until) FROM identity.legal_holds h
                            WHERE h.user_id = d.user_id AND h.released_at IS NULL
                              AND h.until > now()) AS hold_until
                    FROM identity.deletion_requests d
                    WHERE CAST(:s AS text) IS NULL OR status = :s
                    ORDER BY requested_at DESC, id LIMIT :n OFFSET :skip
                    """
                ),
                {"s": status, "n": limit, "skip": offset},
            ).mappings()
        ]

    # ------------------------------------------------------------ Identity's own erase step
    def wipe_satellites(self, user_id: uuid.UUID, at: datetime) -> None:
        """Devices, sessions, login details, old contacts and staff notes gone; active consents
        withdrawn (history kept as proof)."""
        self._s.execute(text("DELETE FROM identity.devices WHERE user_id = :u"), {"u": user_id})
        self._s.execute(text("DELETE FROM identity.credentials WHERE user_id = :u"), {"u": user_id})
        self._s.execute(
            text("DELETE FROM identity.contact_changes WHERE user_id = :u"), {"u": user_id}
        )
        for table in ("staff_recovery_codes", "staff_second_step", "staff_notes"):
            self._s.execute(
                text(f"DELETE FROM identity.{table} WHERE user_id = :u"), {"u": user_id}
            )
        self._s.execute(
            text(
                "UPDATE identity.sessions SET revoked_at = :at "
                "WHERE user_id = :u AND revoked_at IS NULL"
            ),
            {"u": user_id, "at": at},
        )
        self._s.execute(
            text(
                "UPDATE identity.consents SET withdrawn_at = :at "
                "WHERE user_id = :u AND withdrawn_at IS NULL"
            ),
            {"u": user_id, "at": at},
        )

    def export(self, user_id: uuid.UUID) -> dict[str, Any]:
        def rows(sql: str) -> list[dict[str, Any]]:
            return [dict(r) for r in self._s.execute(text(sql), {"u": user_id}).mappings()]

        return {
            "roles": [
                r["role"] for r in rows("SELECT role FROM identity.user_roles WHERE user_id = :u")
            ],
            "skills": [
                r["category_code"]
                for r in rows("SELECT category_code FROM identity.user_skills WHERE user_id = :u")
            ],
            "consents": rows(
                "SELECT purpose, version, granted_at, withdrawn_at FROM identity.consents "
                "WHERE user_id = :u ORDER BY granted_at"
            ),
            "devices": rows(
                "SELECT platform, app_version, last_seen_at FROM identity.devices "
                "WHERE user_id = :u"
            ),
            "sessions": rows(
                "SELECT created_at, expires_at, revoked_at FROM identity.sessions "
                "WHERE user_id = :u ORDER BY created_at DESC LIMIT 50"
            ),
            "login": rows(
                "SELECT email_enc IS NOT NULL AS email_on_file, "
                "password_hash IS NOT NULL AS password_set, password_changed_at "
                "FROM identity.credentials WHERE user_id = :u"
            ),
            "staff_second_step": rows(
                "SELECT set_up_at FROM identity.staff_second_step "
                "WHERE user_id = :u AND set_up_at IS NOT NULL"
            ),
            "contact_changes": rows(
                "SELECT kind, source AS changed_by, decided_at AS changed_at "
                "FROM identity.contact_changes WHERE user_id = :u AND status = 'applied' "
                "ORDER BY decided_at"
            ),
            "deletion_requests": rows(
                "SELECT status, requested_at, erase_after, completed_at "
                "FROM identity.deletion_requests WHERE user_id = :u"
            ),
        }
