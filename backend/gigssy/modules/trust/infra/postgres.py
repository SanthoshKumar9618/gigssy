"""Postgres adapters for Trust (doc 4: trust.kyc_submissions, trust.police_checks).

The schema's partial unique indexes back the domain rules at the database level:
``kyc_one_open`` (one in-review KYC per user) and ``police_one_open``.
"""

from __future__ import annotations

import uuid
from datetime import date
from typing import TYPE_CHECKING, Any

from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from gigssy.modules.trust.domain.models import (
    IdType,
    KycStatus,
    KycSubmission,
    PoliceCheck,
    PoliceCheckStatus,
    RejectReason,
)
from gigssy.shared.audit import SqlAuditLog
from gigssy.shared.kernel import Conflict, NotFound
from gigssy.shared.sql_outbox import SqlOutbox

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

_KYC_COLUMNS = """
    id, user_id, id_type, id_last4, front_media_id, back_media_id, selfie_media_id,
    business_proof_media_id, status, reviewer_id, reject_reason, reviewer_note,
    submitted_at, decided_at
"""
_POLICE_COLUMNS = """
    id, user_id, status, certificate_media_id, valid_until, reviewer_id, reviewer_note,
    requested_at, decided_at
"""


def _kyc(row: Any) -> KycSubmission:
    return KycSubmission(
        id=row["id"],
        user_id=row["user_id"],
        id_type=IdType(row["id_type"]),
        id_last4=row["id_last4"],
        front_media_id=row["front_media_id"],
        selfie_media_id=row["selfie_media_id"],
        back_media_id=row["back_media_id"],
        business_proof_media_id=row["business_proof_media_id"],
        status=KycStatus(row["status"]),
        reviewer_id=row["reviewer_id"],
        reject_reason=RejectReason(row["reject_reason"]) if row["reject_reason"] else None,
        reviewer_note=row["reviewer_note"],
        submitted_at=row["submitted_at"],
        decided_at=row["decided_at"],
    )


def _police(row: Any) -> PoliceCheck:
    return PoliceCheck(
        id=row["id"],
        user_id=row["user_id"],
        status=PoliceCheckStatus(row["status"]),
        certificate_media_id=row["certificate_media_id"],
        valid_until=row["valid_until"],
        reviewer_id=row["reviewer_id"],
        reviewer_note=row["reviewer_note"],
        requested_at=row["requested_at"],
        decided_at=row["decided_at"],
    )


class SqlKycRepository:
    def __init__(self, session: Session) -> None:
        self._s = session

    def get_for_update(self, submission_id: uuid.UUID) -> KycSubmission:
        # Doc 4 locking table: "KYC decision -> pessimistic row lock". Two reviewers clicking
        # at once: the second waits, then sees the decision and gets 409.
        row = (
            self._s.execute(
                text(f"SELECT {_KYC_COLUMNS} FROM trust.kyc_submissions WHERE id = :id FOR UPDATE"),
                {"id": submission_id},
            )
            .mappings()
            .first()
        )
        if row is None:
            raise NotFound("kyc_submission")
        return _kyc(row)

    def open_for_user(self, user_id: uuid.UUID) -> KycSubmission | None:
        row = (
            self._s.execute(
                text(
                    f"SELECT {_KYC_COLUMNS} FROM trust.kyc_submissions "
                    "WHERE user_id = :u AND status = 'in_review'"
                ),
                {"u": user_id},
            )
            .mappings()
            .first()
        )
        return None if row is None else _kyc(row)

    def latest_for_user(self, user_id: uuid.UUID) -> KycSubmission | None:
        row = (
            self._s.execute(
                text(
                    f"SELECT {_KYC_COLUMNS} FROM trust.kyc_submissions "
                    "WHERE user_id = :u ORDER BY submitted_at DESC LIMIT 1"
                ),
                {"u": user_id},
            )
            .mappings()
            .first()
        )
        return None if row is None else _kyc(row)

    def review_queue(self, limit: int) -> list[KycSubmission]:
        rows = self._s.execute(
            text(
                f"SELECT {_KYC_COLUMNS} FROM trust.kyc_submissions "
                "WHERE status = 'in_review' ORDER BY submitted_at ASC LIMIT :n"  # kyc_queue index
            ),
            {"n": limit},
        ).mappings()
        return [_kyc(r) for r in rows]

    def save(self, sub: KycSubmission) -> None:
        params = {
            "id": sub.id,
            "user_id": sub.user_id,
            "id_type": sub.id_type.value,
            "id_last4": sub.id_last4,
            "front": sub.front_media_id,
            "back": sub.back_media_id,
            "selfie": sub.selfie_media_id,
            "business": sub.business_proof_media_id,
            "status": sub.status.value,
            "reviewer_id": sub.reviewer_id,
            "reject_reason": sub.reject_reason.value if sub.reject_reason else None,
            "reviewer_note": sub.reviewer_note,
            "submitted_at": sub.submitted_at,
            "decided_at": sub.decided_at,
        }
        try:
            with self._s.begin_nested():  # savepoint: a unique violation can't poison the txn
                self._s.execute(
                    text(
                        """
                        INSERT INTO trust.kyc_submissions
                            (id, user_id, id_type, id_last4, front_media_id, back_media_id,
                             selfie_media_id, business_proof_media_id, status, reviewer_id,
                             reject_reason, reviewer_note, submitted_at, decided_at)
                        VALUES
                            (:id, :user_id, :id_type, :id_last4, :front, :back, :selfie,
                             :business, :status, :reviewer_id, :reject_reason, :reviewer_note,
                             COALESCE(:submitted_at, now()), :decided_at)
                        ON CONFLICT (id) DO UPDATE SET
                            status = EXCLUDED.status, reviewer_id = EXCLUDED.reviewer_id,
                            reject_reason = EXCLUDED.reject_reason,
                            reviewer_note = EXCLUDED.reviewer_note,
                            decided_at = EXCLUDED.decided_at
                        """
                    ),
                    params,
                )
        except IntegrityError as exc:
            if "kyc_one_open" in str(exc.orig):  # a parallel submit won the race
                raise Conflict("kyc already in review") from exc
            raise


class SqlPoliceRepository:
    def __init__(self, session: Session) -> None:
        self._s = session

    def get(self, check_id: uuid.UUID) -> PoliceCheck:
        row = (
            self._s.execute(
                text(
                    f"SELECT {_POLICE_COLUMNS} FROM trust.police_checks WHERE id = :id FOR UPDATE"
                ),
                {"id": check_id},
            )
            .mappings()
            .first()
        )
        if row is None:
            raise NotFound("police_check")
        return _police(row)

    def latest_for_user(self, user_id: uuid.UUID) -> PoliceCheck | None:
        row = (
            self._s.execute(
                text(
                    f"SELECT {_POLICE_COLUMNS} FROM trust.police_checks "
                    "WHERE user_id = :u ORDER BY requested_at DESC LIMIT 1"
                ),
                {"u": user_id},
            )
            .mappings()
            .first()
        )
        return None if row is None else _police(row)

    def review_queue(self, limit: int) -> list[PoliceCheck]:
        rows = self._s.execute(
            text(
                f"SELECT {_POLICE_COLUMNS} FROM trust.police_checks "
                "WHERE status IN ('requested','in_review') ORDER BY requested_at ASC LIMIT :n"
            ),
            {"n": limit},
        ).mappings()
        return [_police(r) for r in rows]

    def due_for_expiry(self, today: date, limit: int) -> list[PoliceCheck]:
        """Uses the partial index ``police_expiry`` (cleared rows by valid_until)."""
        rows = self._s.execute(
            text(
                f"SELECT {_POLICE_COLUMNS} FROM trust.police_checks "
                "WHERE status = 'cleared' AND valid_until < :today "
                "ORDER BY valid_until LIMIT :n FOR UPDATE SKIP LOCKED"
            ),
            {"today": today, "n": limit},
        ).mappings()
        return [_police(r) for r in rows]

    def has_other_valid(self, user_id: uuid.UUID, exclude: uuid.UUID, today: date) -> bool:
        return bool(
            self._s.execute(
                text(
                    "SELECT EXISTS (SELECT 1 FROM trust.police_checks WHERE user_id = :u "
                    "AND id <> :x AND status = 'cleared' AND valid_until >= :today)"
                ),
                {"u": user_id, "x": exclude, "today": today},
            ).scalar_one()
        )

    def save(self, check: PoliceCheck) -> None:
        try:
            with self._s.begin_nested():
                self._s.execute(
                    text(
                        """
                        INSERT INTO trust.police_checks
                            (id, user_id, status, certificate_media_id, valid_until,
                             reviewer_id, reviewer_note, requested_at, decided_at)
                        VALUES
                            (:id, :user_id, :status, :cert, :valid_until, :reviewer_id,
                             :note, COALESCE(:requested_at, now()), :decided_at)
                        ON CONFLICT (id) DO UPDATE SET
                            status = EXCLUDED.status, valid_until = EXCLUDED.valid_until,
                            reviewer_id = EXCLUDED.reviewer_id,
                            reviewer_note = EXCLUDED.reviewer_note,
                            decided_at = EXCLUDED.decided_at
                        """
                    ),
                    {
                        "id": check.id,
                        "user_id": check.user_id,
                        "status": check.status.value,
                        "cert": check.certificate_media_id,
                        "valid_until": check.valid_until,
                        "reviewer_id": check.reviewer_id,
                        "note": check.reviewer_note,
                        "requested_at": check.requested_at,
                        "decided_at": check.decided_at,
                    },
                )
        except IntegrityError as exc:
            if "police_one_open" in str(exc.orig):
                raise Conflict("police check already open") from exc
            raise


class SqlTrustUoW:
    """One session = one transaction; KYC/police rows, outbox events and audit rows commit
    together, so a decision can never exist without its event and its audit trail."""

    kyc: SqlKycRepository
    police: SqlPoliceRepository
    outbox: SqlOutbox
    audit: SqlAuditLog

    def __init__(self, session_factory: sessionmaker[Session]) -> None:
        self._factory = session_factory
        self._session: Session | None = None
        self._committed = False

    def __enter__(self) -> SqlTrustUoW:
        self._session = self._factory()
        self._session.begin()
        self._committed = False
        self.kyc = SqlKycRepository(self._session)
        self.police = SqlPoliceRepository(self._session)
        self.outbox = SqlOutbox(self._session, aggregate_type="Trust")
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
