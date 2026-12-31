"""identity.staff_second_step, identity.staff_recovery_codes and the mark on the session (A5)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import text

from gigssy.modules.identity.application.second_step import SecondStep

if TYPE_CHECKING:
    from sqlalchemy.orm import Session


class SqlSecondStep:
    def __init__(self, session: Session) -> None:
        self._s = session

    def get_for_update(self, user_id: uuid.UUID) -> SecondStep:
        """Locked, so two guesses at once are counted as two. No row yet = an empty one."""
        r = (
            self._s.execute(
                text(
                    "SELECT user_id, key_enc, set_up_at, pending_enc, last_step, "
                    "failed_attempts, locked_until FROM identity.staff_second_step "
                    "WHERE user_id = :u FOR UPDATE"
                ),
                {"u": user_id},
            )
            .mappings()
            .first()
        )
        return SecondStep(**r) if r else SecondStep(user_id)

    def save(self, row: SecondStep) -> None:
        self._s.execute(
            text(
                """
                INSERT INTO identity.staff_second_step
                    (user_id, key_enc, set_up_at, pending_enc, last_step, failed_attempts,
                     locked_until)
                VALUES (:user_id, :key_enc, :set_up_at, :pending_enc, :last_step,
                        :failed_attempts, :locked_until)
                ON CONFLICT (user_id) DO UPDATE SET
                    key_enc = EXCLUDED.key_enc, set_up_at = EXCLUDED.set_up_at,
                    pending_enc = EXCLUDED.pending_enc, last_step = EXCLUDED.last_step,
                    failed_attempts = EXCLUDED.failed_attempts,
                    locked_until = EXCLUDED.locked_until
                """
            ),
            row.__dict__,
        )

    def delete(self, user_id: uuid.UUID) -> None:
        for table in ("staff_recovery_codes", "staff_second_step"):
            self._s.execute(
                text(f"DELETE FROM identity.{table} WHERE user_id = :u"), {"u": user_id}
            )

    def replace_codes(self, user_id: uuid.UUID, hashes: list[bytes]) -> None:
        self._s.execute(
            text("DELETE FROM identity.staff_recovery_codes WHERE user_id = :u"), {"u": user_id}
        )
        self._s.execute(
            text("INSERT INTO identity.staff_recovery_codes (user_id, code_hash) VALUES (:u, :h)"),
            [{"u": user_id, "h": h} for h in hashes],
        )

    def use_code(self, user_id: uuid.UUID, code_hash: bytes, at: datetime) -> bool:
        used = self._s.execute(
            text(
                "UPDATE identity.staff_recovery_codes SET used_at = :at "
                "WHERE user_id = :u AND code_hash = :h AND used_at IS NULL RETURNING 1"
            ),
            {"u": user_id, "h": code_hash, "at": at},
        )
        return used.first() is not None

    def codes_left(self, user_id: uuid.UUID) -> int:
        return int(
            self._s.execute(
                text(
                    "SELECT count(*) FROM identity.staff_recovery_codes "
                    "WHERE user_id = :u AND used_at IS NULL"
                ),
                {"u": user_id},
            ).scalar_one()
        )

    def mark_passed(self, user_id: uuid.UUID, session_id: uuid.UUID, at: datetime) -> bool:
        """False = the session has ended. The same lock as a refresh takes: a refresh at this
        moment copies the mark or waits for it."""
        self._s.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(CAST(:f AS text), 0))"),
            {"f": str(session_id)},
        )
        marked = self._s.execute(
            text(
                "UPDATE identity.sessions SET second_step_at = :at WHERE family_id = :f "
                "AND user_id = :u AND revoked_at IS NULL RETURNING 1"
            ),
            {"f": session_id, "u": user_id, "at": at},
        )
        return marked.first() is not None

    def forget_passed(self, user_id: uuid.UUID, but: uuid.UUID) -> None:
        self._s.execute(
            text(
                "UPDATE identity.sessions SET second_step_at = NULL WHERE user_id = :u "
                "AND family_id <> :f AND second_step_at IS NOT NULL"
            ),
            {"u": user_id, "f": but},
        )
