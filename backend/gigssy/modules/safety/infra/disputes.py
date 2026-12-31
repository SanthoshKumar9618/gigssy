"""Postgres adapter for disputes (``safety.disputes``, ``safety.dispute_messages``)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import text

if TYPE_CHECKING:
    from sqlalchemy.orm import Session

_CASE = """
SELECT d.id AS dispute_id, d.case_no, d.opened_by, d.opened_as, d.against_id, d.job_id, d.kind,
       d.status, d.outcome, d.assigned_to, d.staff_replied, d.waiting_since, d.decided_by,
       d.decided_at, d.created_at, d.updated_at
"""
# Names are NULL once that person is hidden or suspended.
_WITH_NAMES = f"""{_CASE.rstrip()},
       o.display_name AS opened_by_name, a.display_name AS against_name
FROM safety.disputes d
LEFT JOIN identity.public_profiles o ON o.id = d.opened_by
LEFT JOIN identity.public_profiles a ON a.id = d.against_id
"""


class SqlDisputes:
    def __init__(self, session: Session) -> None:
        self._s = session

    def _rows(self, sql: str, params: dict[str, Any]) -> list[dict[str, Any]]:
        return [dict(r) for r in self._s.execute(text(sql), params).mappings()]

    def _count(self, sql: str, params: dict[str, Any]) -> int:
        return int(self._s.execute(text(sql), params).scalar_one())

    def running(
        self, user_id: uuid.UUID, job_id: uuid.UUID | None, kind: str
    ) -> dict[str, Any] | None:
        same = "d.job_id = :j" if job_id else "d.job_id IS NULL AND d.kind = :k"
        rows = self._rows(
            f"{_CASE} FROM safety.disputes d "
            f"WHERE d.opened_by = :u AND {same} AND d.status <> 'resolved'",
            {"u": user_id, "j": job_id, "k": kind},
        )
        return rows[0] if rows else None

    def opened_since(self, user_id: uuid.UUID, since: datetime) -> int:
        return self._count(
            "SELECT count(*) FROM safety.disputes WHERE opened_by = :u AND created_at >= :s",
            {"u": user_id, "s": since},
        )

    def insert(
        self,
        dispute_id: uuid.UUID,
        opened_by: uuid.UUID,
        opened_as: str | None,
        against_id: uuid.UUID | None,
        job_id: uuid.UUID | None,
        kind: str,
        now: datetime,
    ) -> bool:
        """False = this person already has a running case about this gig, or of this
        kind when it isn't about a gig (two unique indexes)."""
        row = self._s.execute(
            text(
                """
                INSERT INTO safety.disputes (id, opened_by, opened_as, against_id, job_id, kind,
                                             waiting_since, created_at, updated_at)
                VALUES (:id, :by, :role, :against, :job, :kind, :now, :now, :now)
                ON CONFLICT DO NOTHING
                RETURNING id
                """
            ),
            {
                "id": dispute_id,
                "by": opened_by,
                "role": opened_as,
                "against": against_id,
                "job": job_id,
                "kind": kind,
                "now": now,
            },
        ).first()
        return row is not None

    def get(self, dispute_id: uuid.UUID, lock: bool = False) -> dict[str, Any] | None:
        rows = self._rows(
            f"{_WITH_NAMES} WHERE d.id = :id {'FOR UPDATE OF d' if lock else ''}",
            {"id": dispute_id},
        )
        return rows[0] if rows else None

    def add_message(
        self,
        message_id: uuid.UUID,
        dispute_id: uuid.UUID,
        author: str,
        author_id: uuid.UUID,
        body: str,
        now: datetime,
    ) -> bool:
        row = self._s.execute(
            text(
                "INSERT INTO safety.dispute_messages "
                "(id, dispute_id, author, author_id, body, created_at) "
                "VALUES (:id, :d, :a, :by, :body, :now) ON CONFLICT (id) DO NOTHING RETURNING id"
            ),
            {
                "id": message_id,
                "d": dispute_id,
                "a": author,
                "by": author_id,
                "body": body,
                "now": now,
            },
        ).first()
        if row is not None:
            self._s.execute(
                text("UPDATE safety.disputes SET updated_at = :now WHERE id = :d"),
                {"d": dispute_id, "now": now},
            )
        return row is not None

    def messages(self, dispute_id: uuid.UUID) -> list[dict[str, Any]]:
        return self._rows(
            "SELECT id AS message_id, author, author_id, body, created_at "
            "FROM safety.dispute_messages WHERE dispute_id = :d ORDER BY created_at, id",
            {"d": dispute_id},
        )

    def user_messages_since(self, dispute_id: uuid.UUID, since: datetime) -> int:
        return self._count(
            "SELECT count(*) FROM safety.dispute_messages "
            "WHERE dispute_id = :d AND author = 'user' AND created_at >= :s",
            {"d": dispute_id, "s": since},
        )

    def _update(self, dispute_id: uuid.UUID, assignments: str, **params: Any) -> None:
        self._s.execute(
            text(f"UPDATE safety.disputes SET {assignments}, updated_at = :now WHERE id = :id"),
            {"id": dispute_id, **params},
        )

    def set_waiting(self, dispute_id: uuid.UUID, now: datetime) -> None:
        self._update(
            dispute_id, "status = 'waiting', waiting_since = NULL, staff_replied = true", now=now
        )

    def set_open(self, dispute_id: uuid.UUID, now: datetime) -> None:
        self._update(dispute_id, "status = 'open', waiting_since = :now", now=now)

    def assign(self, dispute_id: uuid.UUID, staff_id: uuid.UUID, now: datetime) -> None:
        self._update(dispute_id, "assigned_to = :by", by=staff_id, now=now)

    def resolve(
        self, dispute_id: uuid.UUID, outcome: str, staff_id: uuid.UUID, now: datetime
    ) -> None:
        self._update(
            dispute_id,
            "status = 'resolved', waiting_since = NULL, staff_replied = true, "
            "outcome = :o, decided_by = :by, decided_at = :now",
            o=outcome,
            by=staff_id,
            now=now,
        )

    def mine(self, user_id: uuid.UUID, limit: int) -> list[dict[str, Any]]:
        """Running cases first, then the newest decided ones."""
        return self._rows(
            f"{_CASE} FROM safety.disputes d WHERE d.opened_by = :u "
            "ORDER BY (d.status = 'resolved'), d.created_at DESC LIMIT :n",
            {"u": user_id, "n": limit},
        )

    def queue(
        self,
        status: str,
        user_id: uuid.UUID | None,
        limit: int,
        offset: int,
        about: str | None = None,
    ) -> list[dict[str, Any]]:
        """Open: longest wait first. Waiting: longest silence first. Decided: newest first."""
        order = {
            "open": "d.waiting_since ASC",
            "waiting": "d.updated_at ASC",
            "resolved": "d.decided_at DESC",
        }[status]
        only = {"gig": "AND d.job_id IS NOT NULL ", "account": "AND d.job_id IS NULL ", None: ""}
        return self._rows(
            f"{_WITH_NAMES} WHERE d.status = :s {only[about]}AND (CAST(:u AS uuid) IS NULL "
            "OR d.opened_by = CAST(:u AS uuid) OR d.against_id = CAST(:u AS uuid)) "
            f"ORDER BY {order}, d.id LIMIT :n OFFSET :skip",
            {"s": status, "u": user_id, "n": limit, "skip": offset},
        )

    def cases_about_or_by(self, user_id: uuid.UUID, besides: uuid.UUID) -> int:
        return self._count(
            "SELECT count(*) FROM safety.disputes "
            "WHERE (opened_by = :u OR against_id = :u) AND id <> :d",
            {"u": user_id, "d": besides},
        )
