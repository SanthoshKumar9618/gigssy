"""Trust FastAPI endpoints: user KYC + police check, and the reviewer console API.

The reviewer endpoints sit under ``/admin/v1`` but live in Trust, because Trust owns the KYC
decision and modules may not import each other (doc 2). Admin stays a thin orchestrator.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field

from gigssy.modules.trust.application.use_cases import (
    DecideKycCmd,
    DecidePoliceCheckCmd,
    SubmitKycCmd,
    queue_age_minutes,
)
from gigssy.modules.trust.domain.models import (
    IdType,
    KycSubmission,
    PoliceCheck,
    RejectReason,
)
from gigssy.modules.trust.infra.wiring import TrustServices
from gigssy.shared.auth import CurrentStaff, CurrentUser

router = APIRouter(tags=["trust"])
admin_router = APIRouter(prefix="/admin/v1", tags=["admin: trust"])

REVIEW_URL_TTL_SECONDS = 60  # doc 3: KYC images via 60-second signed read URLs


def get_trust(request: Request) -> TrustServices:
    services: TrustServices = request.app.state.trust
    return services


Trust = Annotated[TrustServices, Depends(get_trust)]


# ---------------------------------------------------------------- schemas
class KycSubmissionBody(BaseModel):
    id_type: IdType
    id_last4: str = Field(..., pattern=r"^[0-9A-Z]{4}$", description="Never the full number")
    front_media_id: uuid.UUID
    selfie_media_id: uuid.UUID
    back_media_id: uuid.UUID | None = None
    business_proof_media_id: uuid.UUID | None = None


class KycStatusResponse(BaseModel):
    submission_id: uuid.UUID | None
    status: str  # none | in_review | approved | rejected
    id_type: str | None = None
    reject_reason: str | None = None
    submitted_at: datetime | None = None
    decided_at: datetime | None = None


class PoliceCheckRequestBody(BaseModel):
    certificate_media_id: uuid.UUID | None = None


class PoliceCheckResponse(BaseModel):
    check_id: uuid.UUID | None
    status: str  # none | requested | in_review | cleared | rejected | expired
    valid_until: date | None = None


class QueueItem(BaseModel):
    submission_id: uuid.UUID
    user_id: uuid.UUID
    id_type: str
    submitted_at: datetime | None
    age_minutes: int


class QueueResponse(BaseModel):
    items: list[QueueItem]
    oldest_age_minutes: int


class SubmissionDetail(BaseModel):
    submission_id: uuid.UUID
    user_id: uuid.UUID
    id_type: str
    id_last4: str
    status: str
    image_urls: dict[str, str]
    urls_expire_in_seconds: int = REVIEW_URL_TTL_SECONDS


class KycDecisionBody(BaseModel):
    approve: bool
    reject_reason: RejectReason | None = None
    note: str | None = Field(default=None, max_length=500)


class PoliceDecisionBody(BaseModel):
    clear: bool
    valid_until: date | None = None
    note: str | None = Field(default=None, max_length=500)


def _kyc_status(sub: KycSubmission | None) -> KycStatusResponse:
    if sub is None:
        return KycStatusResponse(submission_id=None, status="none")
    return KycStatusResponse(
        submission_id=sub.id,
        status=sub.status.value,
        id_type=sub.id_type.value,
        reject_reason=sub.reject_reason.value if sub.reject_reason else None,
        submitted_at=sub.submitted_at,
        decided_at=sub.decided_at,
    )


def _police(check: PoliceCheck | None) -> PoliceCheckResponse:
    if check is None:
        return PoliceCheckResponse(check_id=None, status="none")
    return PoliceCheckResponse(
        check_id=check.id, status=check.status.value, valid_until=check.valid_until
    )


# ---------------------------------------------------------------- user endpoints
@router.post("/kyc/submissions", status_code=201, response_model=KycStatusResponse)
def submit_kyc(body: KycSubmissionBody, user_id: CurrentUser, trust: Trust) -> KycStatusResponse:
    """Step 3 of KYC: after uploading front/back/selfie via /media/upload-url."""
    sub = trust.submit_kyc()(
        SubmitKycCmd(
            user_id=user_id,
            id_type=body.id_type,
            id_last4=body.id_last4,
            front_media_id=body.front_media_id,
            selfie_media_id=body.selfie_media_id,
            back_media_id=body.back_media_id,
            business_proof_media_id=body.business_proof_media_id,
        )
    )
    return _kyc_status(sub)


@router.get("/kyc/status", response_model=KycStatusResponse)
def get_kyc_status(user_id: CurrentUser, trust: Trust) -> KycStatusResponse:
    return _kyc_status(trust.my_kyc()(user_id))


@router.post("/police-checks", status_code=201, response_model=PoliceCheckResponse)
def request_police_check(
    body: PoliceCheckRequestBody, user_id: CurrentUser, trust: Trust
) -> PoliceCheckResponse:
    """Manual in v1: upload a police clearance certificate, a reviewer checks it."""
    return _police(trust.request_police_check()(user_id, body.certificate_media_id))


@router.get("/police-checks/me", response_model=PoliceCheckResponse)
def get_my_police_check(user_id: CurrentUser, trust: Trust) -> PoliceCheckResponse:
    return _police(trust.my_police_check()(user_id))


# ---------------------------------------------------------------- reviewer endpoints
@admin_router.get("/kyc/queue", response_model=QueueResponse)
def get_kyc_queue(
    staff: CurrentStaff, trust: Trust, limit: Annotated[int, Query(ge=1, le=200)] = 50
) -> QueueResponse:
    """Oldest first (doc 3). No images here: opening one is a separate, audited call."""
    now = trust.clock.now()
    subs = trust.review_queue()(limit)
    items = [
        QueueItem(
            submission_id=s.id,
            user_id=s.user_id,
            id_type=s.id_type.value,
            submitted_at=s.submitted_at,
            age_minutes=queue_age_minutes(s, now),
        )
        for s in subs
    ]
    return QueueResponse(items=items, oldest_age_minutes=items[0].age_minutes if items else 0)


@admin_router.get("/kyc/{submission_id}", response_model=SubmissionDetail)
def view_kyc_submission(
    submission_id: uuid.UUID, staff: CurrentStaff, trust: Trust
) -> SubmissionDetail:
    """Opens the ID images (60 s signed URLs). Writes a ``pii.view`` audit row first."""
    sub = trust.view_submission()(submission_id, staff.user_id, staff.ip)
    slots = {
        "front": sub.front_media_id,
        "back": sub.back_media_id,
        "selfie": sub.selfie_media_id,
        "business_proof": sub.business_proof_media_id,
    }
    urls = {
        name: trust.media.signed_read_url(media_id, ttl_seconds=REVIEW_URL_TTL_SECONDS)
        for name, media_id in slots.items()
        if media_id is not None
    }
    return SubmissionDetail(
        submission_id=sub.id,
        user_id=sub.user_id,
        id_type=sub.id_type.value,
        id_last4=sub.id_last4,
        status=sub.status.value,
        image_urls=urls,
    )


@admin_router.post("/kyc/{submission_id}/decision", response_model=KycStatusResponse)
def decide_kyc(
    submission_id: uuid.UUID, body: KycDecisionBody, staff: CurrentStaff, trust: Trust
) -> KycStatusResponse:
    """Approve, or reject with a reason code. Audited; the badge updates via the outbox."""
    sub = trust.decide_kyc()(
        DecideKycCmd(
            submission_id=submission_id,
            reviewer_id=staff.user_id,
            approve=body.approve,
            reject_reason=body.reject_reason,
            note=body.note,
            reviewer_ip=staff.ip,
        )
    )
    return _kyc_status(sub)


class PoliceQueueItem(BaseModel):
    check_id: uuid.UUID
    user_id: uuid.UUID
    status: str
    has_certificate: bool
    requested_at: datetime | None


class PoliceCheckDetail(BaseModel):
    check_id: uuid.UUID
    user_id: uuid.UUID
    status: str
    certificate_url: str | None = Field(description="60-second signed URL; every open is audited")
    urls_expire_in_seconds: int = REVIEW_URL_TTL_SECONDS
    valid_until: date | None


@admin_router.get("/police-checks/queue", response_model=list[PoliceQueueItem])
def police_queue(
    staff: CurrentStaff, trust: Trust, limit: Annotated[int, Query(ge=1, le=200)] = 50
) -> list[PoliceQueueItem]:
    """Waiting police checks, oldest first. No certificate here: opening one is audited."""
    return [
        PoliceQueueItem(
            check_id=c.id,
            user_id=c.user_id,
            status=c.status.value,
            has_certificate=c.certificate_media_id is not None,
            requested_at=c.requested_at,
        )
        for c in trust.police_queue()(limit)
    ]


@admin_router.get("/police-checks/{check_id}", response_model=PoliceCheckDetail)
def view_police_check(check_id: uuid.UUID, staff: CurrentStaff, trust: Trust) -> PoliceCheckDetail:
    """Opens the certificate (60 s signed URL). Writes a ``pii.view`` audit row first."""
    c = trust.view_police_check()(check_id, staff.user_id, staff.ip)
    url = (
        trust.media.signed_read_url(c.certificate_media_id, ttl_seconds=REVIEW_URL_TTL_SECONDS)
        if c.certificate_media_id
        else None
    )
    return PoliceCheckDetail(
        check_id=c.id,
        user_id=c.user_id,
        status=c.status.value,
        certificate_url=url,
        valid_until=c.valid_until,
    )


@admin_router.post("/police-checks/{check_id}/decision", response_model=PoliceCheckResponse)
def decide_police_check(
    check_id: uuid.UUID, body: PoliceDecisionBody, staff: CurrentStaff, trust: Trust
) -> PoliceCheckResponse:
    check = trust.decide_police_check()(
        DecidePoliceCheckCmd(
            check_id=check_id,
            reviewer_id=staff.user_id,
            clear=body.clear,
            valid_until=body.valid_until,
            note=body.note,
            reviewer_ip=staff.ip,
        )
    )
    return _police(check)
