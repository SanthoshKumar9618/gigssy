"""Postgres adapter for Safety (doc 4: safety.reports, blocks, suspensions)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from gigssy.modules.safety.infra.disputes import SqlDisputes
from gigssy.shared.audit import SqlAuditLog
from gigssy.shared.kernel import NotFound
from gigssy.shared.sql_outbox import SqlOutbox

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker


@dataclass(frozen=True)
class ReportRow:
    id: uuid.UUID
    reporter_id: uuid.UUID
    reported_user_id: uuid.UUID
    job_id: uuid.UUID | None
    reason: str
    details: str | None
    status: str
    created_at: datetime


@dataclass(frozen=True)
class SuspensionRow:
    id: uuid.UUID
    user_id: uuid.UUID
    reason: str
    source: str
    starts_at: datetime
    ends_at: datetime | None
    lifted_at: datetime | None


_REPORT = "id, reporter_id, reported_user_id, job_id, reason, details, status, created_at"
_SUSP = "id, user_id, reason, source, starts_at, ends_at, lifted_at"


def _report(r: Any) -> ReportRow:
    return ReportRow(
        r["id"],
        r["reporter_id"],
        r["reported_user_id"],
        r["job_id"],
        r["reason"],
        r["details"],
        r["status"],
        r["created_at"],
    )


def _susp(r: Any) -> SuspensionRow:
    return SuspensionRow(
        r["id"],
        r["user_id"],
        r["reason"],
        r["source"],
        r["starts_at"],
        r["ends_at"],
        r["lifted_at"],
    )


class SqlSafety:
    def __init__(self, session: Session) -> None:
        self._s = session

    def _rows(self, sql: str, params: dict[str, Any]) -> list[Any]:
        return list(self._s.execute(text(sql), params).mappings().all())

    # ------------------------------------------------------------ reports
    def open_report_by(
        self, reporter_id: uuid.UUID, target_id: uuid.UUID, since: datetime
    ) -> ReportRow | None:
        rows = self._rows(
            f"SELECT {_REPORT} FROM safety.reports WHERE reporter_id = :r "
            "AND reported_user_id = :t AND status = 'open' AND created_at >= :since LIMIT 1",
            {"r": reporter_id, "t": target_id, "since": since},
        )
        return _report(rows[0]) if rows else None

    def reports_filed_by(self, reporter_id: uuid.UUID, since: datetime) -> int:
        return int(
            self._s.execute(
                text(
                    "SELECT count(*) FROM safety.reports WHERE reporter_id = :r "
                    "AND created_at >= :since"
                ),
                {"r": reporter_id, "since": since},
            ).scalar_one()
        )

    def distinct_reporters_against(self, target_id: uuid.UUID, since: datetime) -> int:
        """BR-20 counts PEOPLE, not reports: one angry user can't hide someone alone."""
        return int(
            self._s.execute(
                text(
                    "SELECT count(DISTINCT reporter_id) FROM safety.reports "
                    "WHERE reported_user_id = :t AND created_at >= :since"
                ),
                {"t": target_id, "since": since},
            ).scalar_one()
        )

    def insert_report(
        self,
        report_id: uuid.UUID,
        reporter_id: uuid.UUID,
        target_id: uuid.UUID,
        job_id: uuid.UUID | None,
        reason: str,
        details: str | None,
    ) -> ReportRow:
        r = self._rows(
            f"""
            INSERT INTO safety.reports (id, reporter_id, reported_user_id, job_id, reason, details)
            VALUES (:id, :r, :t, :j, :reason, :d) RETURNING {_REPORT}
            """,
            {
                "id": report_id,
                "r": reporter_id,
                "t": target_id,
                "j": job_id,
                "reason": reason,
                "d": details,
            },
        )[0]
        return _report(r)

    def report_for_update(self, report_id: uuid.UUID) -> ReportRow | None:
        rows = self._rows(
            f"SELECT {_REPORT} FROM safety.reports WHERE id = :id FOR UPDATE", {"id": report_id}
        )
        return _report(rows[0]) if rows else None

    def resolve_report(
        self, report_id: uuid.UUID, status: str, staff_id: uuid.UUID, at: datetime
    ) -> None:
        self._s.execute(
            text(
                "UPDATE safety.reports SET status = :s, resolved_by = :by, resolved_at = :at "
                "WHERE id = :id"
            ),
            {"id": report_id, "s": status, "by": staff_id, "at": at},
        )

    # ------------------------------------------------------------ blocks
    def add_block(self, blocker_id: uuid.UUID, blocked_id: uuid.UUID) -> None:
        self._s.execute(
            text(
                "INSERT INTO safety.blocks (blocker_id, blocked_id) VALUES (:a, :b) "
                "ON CONFLICT DO NOTHING"
            ),
            {"a": blocker_id, "b": blocked_id},
        )

    def remove_block(self, blocker_id: uuid.UUID, blocked_id: uuid.UUID) -> bool:
        result = self._s.execute(
            text("DELETE FROM safety.blocks WHERE blocker_id = :a AND blocked_id = :b"),
            {"a": blocker_id, "b": blocked_id},
        )
        return bool(getattr(result, "rowcount", 0))

    def blocks_of(self, blocker_id: uuid.UUID) -> list[dict[str, Any]]:
        return [
            dict(r)
            for r in self._rows(
                """
                SELECT b.blocked_id AS user_id, p.display_name, b.created_at
                FROM safety.blocks b LEFT JOIN identity.public_profiles p ON p.id = b.blocked_id
                WHERE b.blocker_id = :a ORDER BY b.created_at DESC
                """,
                {"a": blocker_id},
            )
        ]

    def blocked_between(self, a: uuid.UUID, b: uuid.UUID) -> bool:
        """Either direction: if either person blocked the other, they don't deal again."""
        return bool(
            self._s.execute(
                text(
                    "SELECT EXISTS (SELECT 1 FROM safety.blocks WHERE "
                    "(blocker_id = :a AND blocked_id = :b) "
                    "OR (blocker_id = :b AND blocked_id = :a))"
                ),
                {"a": a, "b": b},
            ).scalar_one()
        )

    def blocked_either_way(self, user_id: uuid.UUID) -> set[uuid.UUID]:
        """Everyone this user blocked AND everyone who blocked this user (F4.2: both sides)."""
        rows = self._s.execute(
            text(
                "SELECT blocked_id AS other FROM safety.blocks WHERE blocker_id = :u "
                "UNION SELECT blocker_id FROM safety.blocks WHERE blocked_id = :u"
            ),
            {"u": user_id},
        ).scalars()
        return {uuid.UUID(str(r)) for r in rows}

    # ------------------------------------------------------------ suspensions
    def insert_suspension(
        self,
        suspension_id: uuid.UUID,
        user_id: uuid.UUID,
        reason: str,
        source: str,
        created_by: uuid.UUID | None,
        ends_at: datetime | None,
    ) -> bool:
        """False = an automatic hide is already active for this user (unique index)."""
        try:
            row = self._s.execute(
                text(
                    """
                    INSERT INTO safety.suspensions
                        (id, user_id, reason, source, created_by, ends_at)
                    VALUES (:id, :u, :reason, :src, :by, :ends)
                    ON CONFLICT DO NOTHING RETURNING id
                    """
                ),
                {
                    "id": suspension_id,
                    "u": user_id,
                    "reason": reason,
                    "src": source,
                    "by": created_by,
                    "ends": ends_at,
                },
            ).first()
        except IntegrityError as exc:
            if "suspensions_user_id_fkey" in str(exc.orig):
                raise NotFound("user") from exc
            raise
        return row is not None

    def active_suspensions(self, user_id: uuid.UUID, now: datetime) -> list[SuspensionRow]:
        rows = self._rows(
            f"SELECT {_SUSP} FROM safety.suspensions WHERE user_id = :u AND lifted_at IS NULL "
            "AND (ends_at IS NULL OR ends_at > :now) ORDER BY starts_at",
            {"u": user_id, "now": now},
        )
        return [_susp(r) for r in rows]

    def lift(self, suspension_id: uuid.UUID, at: datetime, by: uuid.UUID | None) -> None:
        self._s.execute(
            text(
                "UPDATE safety.suspensions SET lifted_at = :at, lifted_by = :by "
                "WHERE id = :id AND lifted_at IS NULL"
            ),
            {"id": suspension_id, "at": at, "by": by},
        )

    def expired_unlifted(self, now: datetime, limit: int) -> list[SuspensionRow]:
        """Timed suspensions whose end passed but that nobody has closed yet."""
        rows = self._rows(
            f"SELECT {_SUSP} FROM safety.suspensions WHERE lifted_at IS NULL "
            "AND ends_at IS NOT NULL AND ends_at <= :now ORDER BY ends_at LIMIT :n "
            "FOR UPDATE SKIP LOCKED",
            {"now": now, "n": limit},
        )
        return [_susp(r) for r in rows]

    def dismiss_signal(
        self, kind: str, user_id: uuid.UUID, note: str, by: uuid.UUID, at: datetime
    ) -> bool:
        """False = there is no such person."""
        row = self._s.execute(
            text(
                """
                INSERT INTO safety.signal_dismissals
                  (kind, user_id, note, dismissed_by, dismissed_at)
                SELECT :kind, id, :note, :by, :at FROM identity.users WHERE id = :u
                ON CONFLICT (kind, user_id) DO UPDATE SET note = EXCLUDED.note,
                  dismissed_by = EXCLUDED.dismissed_by, dismissed_at = EXCLUDED.dismissed_at
                RETURNING kind
                """
            ),
            {"kind": kind, "u": user_id, "note": note, "by": by, "at": at},
        ).first()
        return row is not None

    def suspensions_of(self, user_id: uuid.UUID) -> list[dict[str, Any]]:
        return [
            dict(r)
            for r in self._rows(
                f"SELECT {_SUSP}, created_by, lifted_by FROM safety.suspensions "
                "WHERE user_id = :u ORDER BY starts_at DESC",
                {"u": user_id},
            )
        ]

    def reports(
        self,
        status: str,
        user_id: uuid.UUID | None,
        limit: int,
        offset: int,
        now: datetime,
        since_24h: datetime,
    ) -> list[dict[str, Any]]:
        """Staff list. Open ones oldest first (a queue); decided ones newest first (a log)."""
        order = "r.created_at ASC" if status == "open" else "r.resolved_at DESC"
        return [
            dict(r)
            for r in self._rows(
                f"""
                SELECT r.id AS report_id, r.reporter_id, r.reported_user_id,
                       p.display_name AS reported_name,  -- NULL once hidden/suspended
                       r.job_id, r.reason, r.details, r.status, r.created_at,
                       r.resolved_at,
                       (SELECT count(DISTINCT x.reporter_id) FROM safety.reports x
                        WHERE x.reported_user_id = r.reported_user_id
                          AND x.created_at >= :since) AS reporters_24h,
                       (SELECT count(*) FROM safety.reports x
                        WHERE x.reported_user_id = r.reported_user_id
                          AND x.status = 'open') AS open_reports,
                       -- 'staff' wins over 'auto' (max); NULL = not suspended
                       (SELECT max(s.source) FROM safety.suspensions s
                        WHERE s.user_id = r.reported_user_id AND s.lifted_at IS NULL
                          AND (s.ends_at IS NULL OR s.ends_at > :now)) AS suspended_by
                FROM safety.reports r
                LEFT JOIN identity.public_profiles p ON p.id = r.reported_user_id
                WHERE r.status = :status
                  AND (CAST(:u AS uuid) IS NULL OR r.reported_user_id = CAST(:u AS uuid))
                ORDER BY {order}, r.id LIMIT :n OFFSET :skip
                """,
                {
                    "n": limit,
                    "skip": offset,
                    "since": since_24h,
                    "now": now,
                    "status": status,
                    "u": user_id,
                },
            )
        ]


class SqlStrikes:
    """BR-15: no-show strikes and the apply bans they trigger."""

    def __init__(self, session: Session) -> None:
        self._s = session

    def add(
        self, strike_id: uuid.UUID, user_id: uuid.UUID, job_id: uuid.UUID, application_id: uuid.UUID
    ) -> bool:
        """False = this application's no-show was already counted (redelivered event)."""
        row = self._s.execute(
            text(
                "INSERT INTO safety.strikes (id, user_id, kind, job_id, application_id) "
                "VALUES (:id, :u, 'no_show', :j, :a) "
                "ON CONFLICT (application_id) DO NOTHING RETURNING id"
            ),
            {"id": strike_id, "u": user_id, "j": job_id, "a": application_id},
        ).first()
        return row is not None

    def add_client(
        self, strike_id: uuid.UUID, user_id: uuid.UUID, job_id: uuid.UUID, dispute_id: uuid.UUID
    ) -> bool:
        """A6: the client did not come. False = already counted for this gig."""
        row = self._s.execute(
            text(
                "INSERT INTO safety.strikes (id, user_id, kind, job_id, dispute_id) "
                "VALUES (:id, :u, 'client_no_show', :j, :d) "
                "ON CONFLICT (job_id) WHERE kind = 'client_no_show' DO NOTHING RETURNING id"
            ),
            {"id": strike_id, "u": user_id, "j": job_id, "d": dispute_id},
        ).first()
        return row is not None

    def count_since(self, user_id: uuid.UUID, since: datetime, kind: str = "no_show") -> int:
        return int(
            self._s.execute(
                text(
                    "SELECT count(*) FROM safety.strikes "
                    "WHERE user_id = :u AND kind = :k AND created_at >= :s AND voided_at IS NULL"
                ),
                {"u": user_id, "s": since, "k": kind},
            ).scalar_one()
        )

    def ban(self, ban_id: uuid.UUID, user_id: uuid.UUID, reason: str, until: datetime) -> None:
        self._s.execute(
            text(
                "INSERT INTO safety.apply_bans (id, user_id, reason, until) "
                "VALUES (:id, :u, :r, :until)"
            ),
            {"id": ban_id, "u": user_id, "r": reason, "until": until},
        )

    def active_ban_until(self, user_id: uuid.UUID, now: datetime) -> datetime | None:
        until: datetime | None = self._s.execute(
            text(
                "SELECT max(until) FROM safety.apply_bans WHERE user_id = :u "
                "AND lifted_at IS NULL AND until > :now"
            ),
            {"u": user_id, "now": now},
        ).scalar_one()
        return until

    def lift_bans(self, user_id: uuid.UUID, at: datetime, by: uuid.UUID) -> int:
        result = self._s.execute(
            text(
                "UPDATE safety.apply_bans SET lifted_at = :at, lifted_by = :by "
                "WHERE user_id = :u AND lifted_at IS NULL AND until > :at"
            ),
            {"u": user_id, "at": at, "by": by},
        )
        return int(getattr(result, "rowcount", 0) or 0)

    def get_for_update(self, strike_id: uuid.UUID) -> dict[str, Any] | None:
        row = (
            self._s.execute(
                text(
                    "SELECT id, user_id, job_id, kind, voided_at FROM safety.strikes "
                    "WHERE id = :id FOR UPDATE"
                ),
                {"id": strike_id},
            )
            .mappings()
            .first()
        )
        return None if row is None else dict(row)

    def void(self, strike_id: uuid.UUID, at: datetime, by: uuid.UUID, note: str) -> None:
        self._s.execute(
            text(
                "UPDATE safety.strikes SET voided_at = :at, voided_by = :by, void_note = :n "
                "WHERE id = :id"
            ),
            {"id": strike_id, "at": at, "by": by, "n": note},
        )

    def admin_list(
        self,
        voided: bool,
        user_id: uuid.UUID | None,
        limit: int,
        offset: int,
        now: datetime,
        since: datetime,
    ) -> list[dict[str, Any]]:
        """Counted no-shows newest first (or voided ones, newest decision first), with the
        worker's count in the last 30 days and any running apply ban. ``user_name`` is NULL
        once the worker is hidden or suspended. Gig titles come from Jobs (``GigLabels``)."""
        rows = self._s.execute(
            text(
                """
                SELECT s.id AS strike_id, s.user_id, p.display_name AS user_name,
                       s.kind, s.job_id, s.application_id, s.dispute_id, s.created_at,
                       s.voided_at, s.voided_by, s.void_note,
                       (SELECT count(*) FROM safety.strikes c
                         WHERE c.user_id = s.user_id AND c.kind = s.kind
                           AND c.voided_at IS NULL
                           AND c.created_at >= :since) AS strikes_30d,
                       (SELECT max(b.until) FROM safety.apply_bans b
                         WHERE b.user_id = s.user_id AND b.lifted_at IS NULL
                           AND b.until > :now) AS ban_until
                FROM safety.strikes s
                LEFT JOIN identity.public_profiles p ON p.id = s.user_id
                WHERE (s.voided_at IS NOT NULL) = :voided
                  AND (CAST(:u AS uuid) IS NULL OR s.user_id = CAST(:u AS uuid))
                ORDER BY COALESCE(s.voided_at, s.created_at) DESC, s.id DESC
                LIMIT :n OFFSET :skip
                """
            ),
            {
                "voided": voided,
                "u": user_id,
                "n": limit,
                "skip": offset,
                "now": now,
                "since": since,
            },
        ).mappings()
        return [dict(r) | {"strikes_30d": int(r["strikes_30d"])} for r in rows]


class SqlSafetyUoW:
    safety: SqlSafety
    strikes: SqlStrikes
    disputes: SqlDisputes
    outbox: SqlOutbox
    audit: SqlAuditLog

    def __init__(self, session_factory: sessionmaker[Session]) -> None:
        self._factory = session_factory
        self._session: Session | None = None
        self._committed = False

    def __enter__(self) -> SqlSafetyUoW:
        self._session = self._factory()
        self._session.begin()
        self._committed = False
        self.safety = SqlSafety(self._session)
        self.strikes = SqlStrikes(self._session)
        self.disputes = SqlDisputes(self._session)
        self.outbox = SqlOutbox(self._session, aggregate_type="Safety")
        self.audit = SqlAuditLog(self._session)
        return self

    def __exit__(self, *exc: object) -> None:
        assert self._session is not None
        try:
            if not self._committed:
                self._session.rollback()
        finally:
            self._session.close()
            self._session = None

    def commit(self) -> None:
        assert self._session is not None
        self._session.commit()
        self._committed = True
