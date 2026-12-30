"""In-memory adapters for the Trust module (fast unit tests)."""

from __future__ import annotations

import uuid
from datetime import date, datetime

from gigssy.modules.trust.domain.models import (
    EndReason,
    KycStatus,
    KycSubmission,
    PoliceCheck,
    PoliceCheckStatus,
)
from gigssy.shared.audit import InMemoryAuditLog
from gigssy.shared.kernel import NotFound
from gigssy.shared.outbox import InMemoryOutbox


class InMemoryKycRepository:
    def __init__(self) -> None:
        self.rows: dict[uuid.UUID, KycSubmission] = {}

    def get_for_update(self, submission_id: uuid.UUID) -> KycSubmission:
        if submission_id not in self.rows:
            raise NotFound("kyc_submission")
        return self.rows[submission_id]

    def open_for_user(self, user_id: uuid.UUID) -> KycSubmission | None:
        for row in self.rows.values():
            if row.user_id == user_id and row.status is KycStatus.IN_REVIEW:
                return row
        return None

    def latest_for_user(self, user_id: uuid.UUID) -> KycSubmission | None:
        mine = [
            r
            for r in self.rows.values()
            if r.user_id == user_id and r.status is not KycStatus.SUPERSEDED
        ]
        return mine[-1] if mine else None

    def last_ended(self, user_id: uuid.UUID) -> EndReason | None:
        mine = [r for r in self.rows.values() if r.user_id == user_id]
        return mine[-1].end_reason if mine else None

    def pending_for_user(self, user_id: uuid.UUID) -> KycSubmission | None:
        for row in self.rows.values():
            if row.user_id == user_id and row.status is KycStatus.PENDING:
                return row
        return None

    def by_provider_ref(self, provider: str, provider_ref: str) -> KycSubmission:
        for row in self.rows.values():
            if row.provider == provider and row.provider_ref == provider_ref:
                return row
        raise NotFound("kyc_submission")

    def review_queue(self, limit: int) -> list[KycSubmission]:
        open_ = [r for r in self.rows.values() if r.status is KycStatus.IN_REVIEW]
        return sorted(open_, key=lambda r: r.submitted_at or datetime.min)[:limit]

    def decided(self, status: KycStatus, limit: int, offset: int) -> list[KycSubmission]:
        rows = [r for r in self.rows.values() if r.status is status]
        rows.sort(key=lambda r: r.decided_at.timestamp() if r.decided_at else 0.0, reverse=True)
        return rows[offset : offset + limit]

    def approved_with_identity(
        self, identity_hash: str, not_user: uuid.UUID
    ) -> KycSubmission | None:
        for row in self.rows.values():
            if (
                row.identity_hash == identity_hash
                and row.user_id != not_user
                and row.status is KycStatus.APPROVED
            ):
                return row
        return None

    def stale_pending(self, before: datetime, limit: int) -> list[KycSubmission]:
        return [
            r
            for r in self.rows.values()
            if r.status is KycStatus.PENDING and r.submitted_at and r.submitted_at < before
        ][:limit]

    def save(self, sub: KycSubmission) -> None:
        self.rows[sub.id] = sub


class InMemoryPoliceRepository:
    def __init__(self) -> None:
        self.rows: dict[uuid.UUID, PoliceCheck] = {}

    def get(self, check_id: uuid.UUID) -> PoliceCheck:
        if check_id not in self.rows:
            raise NotFound("police_check")
        return self.rows[check_id]

    def latest_for_user(self, user_id: uuid.UUID) -> PoliceCheck | None:
        matches = [r for r in self.rows.values() if r.user_id == user_id]
        return matches[-1] if matches else None

    def save(self, check: PoliceCheck) -> None:
        self.rows[check.id] = check

    def review_queue(self, limit: int) -> list[PoliceCheck]:
        return [r for r in self.rows.values() if r.is_open][:limit]

    def decided(self, status: PoliceCheckStatus, limit: int, offset: int) -> list[PoliceCheck]:
        rows = [r for r in self.rows.values() if r.status is status]
        rows.sort(key=lambda r: r.decided_at.timestamp() if r.decided_at else 0.0, reverse=True)
        return rows[offset : offset + limit]

    def due_for_expiry(self, today: date, limit: int) -> list[PoliceCheck]:
        return [
            r
            for r in self.rows.values()
            if r.status is PoliceCheckStatus.CLEARED and r.valid_until and r.valid_until < today
        ][:limit]

    def has_other_valid(self, user_id: uuid.UUID, exclude: uuid.UUID, today: date) -> bool:
        return any(
            r.user_id == user_id
            and r.id != exclude
            and r.status is PoliceCheckStatus.CLEARED
            and r.valid_until is not None
            and r.valid_until >= today
            for r in self.rows.values()
        )


class InMemoryTrustUoW:
    def __init__(self) -> None:
        self.kyc = InMemoryKycRepository()
        self.police = InMemoryPoliceRepository()
        self.outbox = InMemoryOutbox()
        self.audit = InMemoryAuditLog()
        self.committed = False

    def __enter__(self) -> InMemoryTrustUoW:
        self.committed = False
        return self

    def __exit__(self, *exc: object) -> None:
        if not self.committed:
            self.outbox.discard()

    def commit(self) -> None:
        self.outbox.flush()
        self.committed = True
