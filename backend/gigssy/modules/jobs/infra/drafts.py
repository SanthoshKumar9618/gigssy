"""Gig drafts in ``jobs.job_drafts`` (redesign 6.4).

A draft is the client's unfinished form and has no rules of its own: it is checked like any
other post when the client publishes it (``PostJob``), which also deletes it in the same
transaction. Only its owner can ever read it.
"""

from __future__ import annotations

import json
import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import text

from gigssy.shared.kernel import Conflict, NotFound

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

    from gigssy.modules.jobs.application.use_cases import AddressCipher

MAX_DRAFTS = 10
KEEP_DAYS = 30  # the daily clean-up (workers/retention.py) uses the same number


class DraftsFull(Conflict):
    code = "DRAFTS_FULL"


@dataclass(frozen=True)
class Draft:
    id: uuid.UUID
    step: int
    form: dict[str, Any]
    updated_at: datetime


class SqlDrafts:
    def __init__(self, session_factory: sessionmaker[Session], cipher: AddressCipher) -> None:
        self._sf = session_factory
        self._cipher = cipher

    def mine(self, client_id: uuid.UUID) -> list[Draft]:
        """Newest first. One past its 30 days is gone even if the clean-up hasn't run yet."""
        with self._sf() as s:
            rows = s.execute(
                text(
                    "SELECT id, step, form_enc, updated_at FROM jobs.job_drafts "
                    "WHERE client_id = :u AND updated_at > now() - make_interval(days => :days) "
                    "ORDER BY updated_at DESC, id"
                ),
                {"u": client_id, "days": KEEP_DAYS},
            ).all()
        return [
            Draft(r.id, r.step, json.loads(self._cipher.decrypt(bytes(r.form_enc))), r.updated_at)
            for r in rows
        ]

    def save(
        self, draft_id: uuid.UUID, client_id: uuid.UUID, step: int, form: dict[str, Any]
    ) -> datetime:
        with self._sf.begin() as s:
            # One save at a time per person, or two at once could both be "number ten".
            s.execute(
                text("SELECT pg_advisory_xact_lock(hashtextextended('job_drafts:' || :u, 0))"),
                {"u": str(client_id)},
            )
            others = s.execute(
                text(
                    "SELECT count(*) FROM jobs.job_drafts WHERE client_id = :u AND id <> :id "
                    "AND updated_at > now() - make_interval(days => :days)"
                ),
                {"u": client_id, "id": draft_id, "days": KEEP_DAYS},
            ).scalar_one()
            if others >= MAX_DRAFTS:
                raise DraftsFull(f"at most {MAX_DRAFTS} drafts; delete one first")
            saved: datetime | None = s.execute(
                text(
                    """
                    INSERT INTO jobs.job_drafts (id, client_id, step, form_enc)
                    VALUES (:id, :u, :step, :form)
                    ON CONFLICT (id) DO UPDATE SET
                        step = EXCLUDED.step, form_enc = EXCLUDED.form_enc, updated_at = now()
                    WHERE jobs.job_drafts.client_id = EXCLUDED.client_id
                    RETURNING updated_at
                    """
                ),
                {
                    "id": draft_id,
                    "u": client_id,
                    "step": step,
                    "form": self._cipher.encrypt(json.dumps(form)),
                },
            ).scalar_one_or_none()
            if saved is None:
                raise NotFound("draft")  # somebody else's id: say nothing more
            return saved

    def delete(self, draft_id: uuid.UUID, client_id: uuid.UUID) -> None:
        with self._sf.begin() as s:
            delete_draft(s, draft_id, client_id)

    def erase(self, client_id: uuid.UUID) -> None:
        with self._sf.begin() as s:
            s.execute(text("DELETE FROM jobs.job_drafts WHERE client_id = :u"), {"u": client_id})


def delete_draft(s: Session, draft_id: uuid.UUID, client_id: uuid.UUID) -> None:
    s.execute(
        text("DELETE FROM jobs.job_drafts WHERE id = :id AND client_id = :u"),
        {"id": draft_id, "u": client_id},
    )
