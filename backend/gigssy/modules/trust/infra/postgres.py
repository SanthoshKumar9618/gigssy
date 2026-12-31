"""Postgres adapters for Trust (doc 4: trust.kyc_submissions, trust.police_checks).

The schema's partial unique indexes back the domain rules at the database level:
``kyc_one_open`` (one in-review KYC per user) and ``police_one_open``.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from gigssy.modules.trust.domain.models import (
    CheckStatus,
    CheckType,
    EndReason,
    IdType,
    KycDuplicateIdentity,
    KycMethod,
    KycStatus,
    KycSubmission,
    PoliceCheck,
    PoliceCheckStatus,
    RejectReason,
    VerificationCheck,
)
from gigssy.shared.audit import SqlAuditLog
from gigssy.shared.kernel import Conflict, NotFound
from gigssy.shared.sql_outbox import SqlOutbox

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

_KYC_COLUMNS = """
    id, user_id, id_type, id_last4, front_media_id, back_media_id, selfie_media_id,
    business_proof_media_id, status, reviewer_id, reject_reason, reviewer_note,
    submitted_at, decided_at, method, provider, provider_ref, decided_by,
    verified_name, adult, identity_hash, end_reason
"""
_POLICE_COLUMNS = """
    id, user_id, status, certificate_media_id, valid_until, reviewer_id, reviewer_note,
    requested_at, decided_at
"""


def _kyc(row: Any) -> KycSubmission:
    return KycSubmission(
        id=row["id"],
        user_id=row["user_id"],
        id_type=IdType(row["id_type"]) if row["id_type"] else None,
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
        method=KycMethod(row["method"]),
        provider=row["provider"],
        provider_ref=row["provider_ref"],
        decided_by=row["decided_by"],
        verified_name=row["verified_name"],
        adult=row["adult"],
        identity_hash=row["identity_hash"],
        end_reason=EndReason(row["end_reason"]) if row["end_reason"] else None,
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

    def _one(self, where: str, params: dict[str, Any]) -> KycSubmission | None:
        row = (
            self._s.execute(
                text(f"SELECT {_KYC_COLUMNS} FROM trust.kyc_submissions WHERE {where}"), params
            )
            .mappings()
            .first()
        )
        return None if row is None else self._with_checks(_kyc(row))

    def _with_checks(self, sub: KycSubmission) -> KycSubmission:
        if sub.method is KycMethod.HOSTED:
            rows = self._s.execute(
                text(
                    "SELECT check_type, status, score, result_code "
                    "FROM trust.verification_checks WHERE submission_id = :id "
                    "ORDER BY check_type"
                ),
                {"id": sub.id},
            ).mappings()
            sub.checks = [
                VerificationCheck(
                    CheckType(r["check_type"]),
                    CheckStatus(r["status"]),
                    r["score"],
                    r["result_code"],
                )
                for r in rows
            ]
        return sub

    def last_ended(self, user_id: uuid.UUID) -> EndReason | None:
        reason = self._s.execute(
            text(
                "SELECT end_reason FROM trust.kyc_submissions "
                "WHERE user_id = :u ORDER BY submitted_at DESC LIMIT 1"
            ),
            {"u": user_id},
        ).scalar()
        return EndReason(reason) if reason else None

    def pending_for_user(self, user_id: uuid.UUID) -> KycSubmission | None:
        return self._one("user_id = :u AND status = 'pending'", {"u": user_id})

    def by_provider_ref(self, provider: str, provider_ref: str) -> KycSubmission:
        sub = self._one(
            "provider = :p AND provider_ref = :r FOR UPDATE", {"p": provider, "r": provider_ref}
        )
        if sub is None:
            raise NotFound("kyc_submission")
        return sub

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
        return self._with_checks(_kyc(row))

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
                    "WHERE user_id = :u AND status <> 'superseded' "
                    "ORDER BY submitted_at DESC LIMIT 1"
                ),
                {"u": user_id},
            )
            .mappings()
            .first()
        )
        return None if row is None else self._with_checks(_kyc(row))

    def review_queue(self, limit: int, offset: int = 0) -> list[KycSubmission]:
        rows = self._s.execute(
            text(
                f"SELECT {_KYC_COLUMNS} FROM trust.kyc_submissions "
                "WHERE status = 'in_review' "  # kyc_queue index
                "ORDER BY submitted_at ASC, id LIMIT :n OFFSET :o"
            ),
            {"n": limit, "o": offset},
        ).mappings()
        return [_kyc(r) for r in rows]

    def decided(self, status: KycStatus, limit: int, offset: int) -> list[KycSubmission]:
        rows = self._s.execute(
            text(
                f"SELECT {_KYC_COLUMNS} FROM trust.kyc_submissions WHERE status = :st "
                "ORDER BY decided_at DESC NULLS LAST, id LIMIT :n OFFSET :o"
            ),
            {"st": status.value, "n": limit, "o": offset},
        ).mappings()
        return [_kyc(r) for r in rows]

    def approved_with_identity(
        self, identity_hash: str, not_user: uuid.UUID
    ) -> KycSubmission | None:
        return self._one(  # kyc_one_identity index
            "identity_hash = :h AND status = 'approved' AND user_id <> :u LIMIT 1",
            {"h": identity_hash, "u": not_user},
        )

    def stale_pending(self, before: datetime, limit: int) -> list[KycSubmission]:
        rows = self._s.execute(
            text(
                f"SELECT {_KYC_COLUMNS} FROM trust.kyc_submissions "
                "WHERE status = 'pending' AND submitted_at < :b "
                "ORDER BY submitted_at LIMIT :n FOR UPDATE SKIP LOCKED"
            ),
            {"b": before, "n": limit},
        ).mappings()
        return [_kyc(r) for r in rows]

    def save(self, sub: KycSubmission) -> None:
        params = {
            "id": sub.id,
            "user_id": sub.user_id,
            "id_type": sub.id_type.value if sub.id_type else None,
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
            "method": sub.method.value,
            "provider": sub.provider,
            "provider_ref": sub.provider_ref,
            "decided_by": sub.decided_by,
            "verified_name": sub.verified_name,
            "adult": sub.adult,
            "identity_hash": sub.identity_hash,
            "end_reason": sub.end_reason.value if sub.end_reason else None,
        }
        try:
            with self._s.begin_nested():  # savepoint: a unique violation can't poison the txn
                self._s.execute(
                    text(
                        """
                        INSERT INTO trust.kyc_submissions
                            (id, user_id, id_type, id_last4, front_media_id, back_media_id,
                             selfie_media_id, business_proof_media_id, status, reviewer_id,
                             reject_reason, reviewer_note, submitted_at, decided_at,
                             method, provider, provider_ref, decided_by,
                             verified_name, adult, identity_hash, end_reason)
                        VALUES
                            (:id, :user_id, :id_type, :id_last4, :front, :back, :selfie,
                             :business, :status, :reviewer_id, :reject_reason, :reviewer_note,
                             COALESCE(:submitted_at, now()), :decided_at,
                             :method, :provider, :provider_ref, :decided_by,
                             :verified_name, :adult, :identity_hash, :end_reason)
                        ON CONFLICT (id) DO UPDATE SET
                            status = EXCLUDED.status, reviewer_id = EXCLUDED.reviewer_id,
                            reject_reason = EXCLUDED.reject_reason,
                            reviewer_note = EXCLUDED.reviewer_note,
                            decided_at = EXCLUDED.decided_at,
                            decided_by = EXCLUDED.decided_by,
                            id_type = EXCLUDED.id_type, id_last4 = EXCLUDED.id_last4,
                            front_media_id = EXCLUDED.front_media_id,
                            verified_name = EXCLUDED.verified_name,
                            adult = EXCLUDED.adult, identity_hash = EXCLUDED.identity_hash,
                            end_reason = EXCLUDED.end_reason
                        """
                    ),
                    params,
                )
                # A check is written once; a provider can't rewrite an earlier result.
                for check in sub.checks:
                    self._s.execute(
                        text(
                            """
                            INSERT INTO trust.verification_checks
                                (id, submission_id, check_type, status, score, result_code)
                            VALUES (:id, :sub, :type, :status, :score, :code)
                            ON CONFLICT (submission_id, check_type) DO NOTHING
                            """
                        ),
                        {
                            "id": uuid.uuid4(),
                            "sub": sub.id,
                            "type": check.check_type.value,
                            "status": check.status.value,
                            "score": check.score,
                            "code": check.result_code,
                        },
                    )
        except IntegrityError as exc:
            if "kyc_one_open" in str(exc.orig):  # a parallel submit won the race
                raise Conflict("kyc already in review") from exc
            if "kyc_one_identity" in str(exc.orig):  # two accounts approved at once
                raise KycDuplicateIdentity("this ID already verifies another account") from exc
            if "kyc_one_pending" in str(exc.orig):  # two "Verify" taps at once
                raise Conflict("a verification is already being started") from exc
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

    def decided(self, status: PoliceCheckStatus, limit: int, offset: int) -> list[PoliceCheck]:
        rows = self._s.execute(
            text(
                f"SELECT {_POLICE_COLUMNS} FROM trust.police_checks WHERE status = :st "
                "ORDER BY decided_at DESC NULLS LAST, id LIMIT :n OFFSET :o"
            ),
            {"st": status.value, "n": limit, "o": offset},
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


def display_names(
    session_factory: sessionmaker[Session], user_ids: list[uuid.UUID]
) -> dict[uuid.UUID, str]:
    """Names for a review queue, in one query. Someone hidden or suspended is left out."""
    if not user_ids:
        return {}
    with session_factory() as s:
        rows = s.execute(
            text("SELECT id, display_name FROM identity.public_profiles WHERE id = ANY(:ids)"),
            {"ids": user_ids},
        ).all()
    return {r.id: r.display_name for r in rows}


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
