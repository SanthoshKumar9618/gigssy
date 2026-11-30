"""Trust use cases and ports."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import date
from typing import Protocol

from gigssy.modules.trust.domain.models import (
    IdType,
    KycStatus,
    KycSubmission,
    PoliceCheck,
    PoliceCheckStatus,
    RejectReason,
)
from gigssy.shared.kernel import Clock, Conflict, DomainEvent, new_id
from gigssy.shared.outbox import EventOutbox


class KycRepository(Protocol):
    def get_for_update(self, submission_id: uuid.UUID) -> KycSubmission: ...
    def open_for_user(self, user_id: uuid.UUID) -> KycSubmission | None: ...
    def save(self, sub: KycSubmission) -> None: ...


class PoliceCheckRepository(Protocol):
    def get(self, check_id: uuid.UUID) -> PoliceCheck: ...
    def latest_for_user(self, user_id: uuid.UUID) -> PoliceCheck | None: ...
    def save(self, check: PoliceCheck) -> None: ...


class TrustUnitOfWork(Protocol):
    kyc: KycRepository
    police: PoliceCheckRepository
    outbox: EventOutbox

    def __enter__(self) -> TrustUnitOfWork: ...
    def __exit__(self, *exc: object) -> None: ...
    def commit(self) -> None: ...


@dataclass(frozen=True)
class SubmitKycCmd:
    user_id: uuid.UUID
    id_type: IdType
    id_last4: str
    front_media_id: uuid.UUID
    selfie_media_id: uuid.UUID
    back_media_id: uuid.UUID | None = None
    business_proof_media_id: uuid.UUID | None = None


@dataclass(frozen=True)
class DecideKycCmd:
    submission_id: uuid.UUID
    reviewer_id: uuid.UUID
    approve: bool
    reject_reason: RejectReason | None = None
    note: str | None = None


@dataclass
class SubmitKyc:
    uow: TrustUnitOfWork
    clock: Clock

    def __call__(self, cmd: SubmitKycCmd) -> KycSubmission:
        with self.uow:
            if self.uow.kyc.open_for_user(cmd.user_id) is not None:
                raise Conflict("kyc already in review")
            sub = KycSubmission(
                id=new_id(),
                user_id=cmd.user_id,
                id_type=cmd.id_type,
                id_last4=cmd.id_last4,
                front_media_id=cmd.front_media_id,
                selfie_media_id=cmd.selfie_media_id,
                back_media_id=cmd.back_media_id,
                business_proof_media_id=cmd.business_proof_media_id,
                submitted_at=self.clock.now(),
            )
            self.uow.kyc.save(sub)
            self.uow.outbox.add(
                [
                    DomainEvent(
                        "KycSubmitted",
                        sub.id,
                        {
                            "submission_id": str(sub.id),
                            "user_id": str(sub.user_id),
                            "id_type": sub.id_type.value,
                        },
                    )
                ]
            )
            self.uow.commit()
            return sub


@dataclass
class DecideKyc:
    uow: TrustUnitOfWork
    clock: Clock

    def __call__(self, cmd: DecideKycCmd) -> KycSubmission:
        with self.uow:
            sub = self.uow.kyc.get_for_update(cmd.submission_id)
            if cmd.approve:
                sub.approve(cmd.reviewer_id, self.clock.now())
            else:
                reason = cmd.reject_reason or RejectReason.OTHER
                sub.reject(cmd.reviewer_id, reason, self.clock.now(), cmd.note)
            self.uow.kyc.save(sub)
            self.uow.outbox.add(sub.pull_events())
            self.uow.commit()
            return sub


@dataclass
class RequestPoliceCheck:
    uow: TrustUnitOfWork

    def __call__(
        self, user_id: uuid.UUID, certificate_media_id: uuid.UUID | None = None
    ) -> PoliceCheck:
        with self.uow:
            existing = self.uow.police.latest_for_user(user_id)
            if existing and existing.status in {
                PoliceCheckStatus.REQUESTED,
                PoliceCheckStatus.IN_REVIEW,
            }:
                raise Conflict("police check already open")
            check = PoliceCheck(
                id=new_id(), user_id=user_id, certificate_media_id=certificate_media_id
            )
            self.uow.police.save(check)
            self.uow.commit()
            return check


@dataclass
class InProcessTrustGateway:
    kyc: KycRepository
    police: PoliceCheckRepository
    clock: Clock

    def kyc_status(self, user_id: uuid.UUID) -> str:
        sub = self.kyc.open_for_user(user_id)
        return sub.status.value if sub else KycStatus.IN_REVIEW.value

    def has_police_clearance(self, user_id: uuid.UUID) -> bool:
        chk = self.police.latest_for_user(user_id)
        if not chk or chk.status is not PoliceCheckStatus.CLEARED or chk.valid_until is None:
            return False
        return chk.valid_until >= date.fromisoformat(self.clock.now().date().isoformat())
