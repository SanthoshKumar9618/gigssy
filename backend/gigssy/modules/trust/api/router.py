"""Trust FastAPI endpoints: user KYC + police check, and the reviewer console API.

The reviewer endpoints sit under ``/admin/v1`` but live in Trust, because Trust owns the KYC
decision and modules may not import each other (doc 2). Admin stays a thin orchestrator.
"""

from __future__ import annotations

import html
import uuid
from datetime import date, datetime
from typing import Annotated, Literal
from urllib.parse import parse_qs

from anyio import to_thread
from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field

from gigssy.modules.trust.application.use_cases import (
    DecideKycCmd,
    DecidePoliceCheckCmd,
    RevokeKycCmd,
    SubmitKycCmd,
    queue_age_minutes,
)
from gigssy.modules.trust.domain.models import (
    FACE_MATCH_AUTO_APPROVE,
    FACE_MATCH_AUTO_REJECT,
    IdType,
    KycStatus,
    KycSubmission,
    PoliceCheck,
    PoliceCheckStatus,
    RejectReason,
    names_match,
)
from gigssy.modules.trust.infra.kyc_providers import MOCK_OUTCOMES, MockKycProvider
from gigssy.modules.trust.infra.wiring import TrustServices
from gigssy.shared.auth import CurrentStaff, CurrentUser
from gigssy.shared.kernel import NotFound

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


class KycCheckOut(BaseModel):
    check_type: str = Field(description="digilocker | liveness | face_match")
    status: str = Field(description="passed | failed | error")


class AdminKycCheckOut(KycCheckOut):
    """K3: what a reviewer sees of one hosted check. Staff only: the person's own status has no
    scores, so nobody can tune a retry against the threshold."""

    score: float | None = Field(default=None, description="0-100; face match and liveness")
    result_code: str | None = Field(
        default=None, description="the provider's code, e.g. FACE_MISMATCH"
    )


class FaceMatchLimits(BaseModel):
    """The rule's face-score limits (``decide_hosted``), sent so the console never keeps
    its own copy: at or above ``auto_approve`` a match, under ``auto_reject`` refused."""

    auto_approve: float = float(FACE_MATCH_AUTO_APPROVE)
    auto_reject: float = float(FACE_MATCH_AUTO_REJECT)


class KycStatusResponse(BaseModel):
    submission_id: uuid.UUID | None
    status: str = Field(
        description="none | pending (still on the provider's page) | in_review | approved | "
        "rejected (show the reason and 'Try again')"
    )
    method: str | None = Field(default=None, description="manual (ID photos) | hosted")
    id_type: str | None = None
    reject_reason: str | None = None
    decided_by: str | None = Field(default=None, description="staff | auto")
    checks: list[KycCheckOut] = Field(
        default_factory=list, description="Hosted only: the result of each check, no scores"
    )
    submitted_at: datetime | None = None
    decided_at: datetime | None = None
    ended_reason: str | None = Field(
        default=None,
        description="The newest DigiLocker check ended with nothing checked: cancelled | expired | "
        "abandoned (not finished within a day). ``status`` is then the last real result, or none",
    )


class HostedStartBody(BaseModel):
    selfie_media_id: uuid.UUID = Field(
        description="A finished ``kyc_selfie`` upload; compared with the document's photo"
    )


class HostedStartResponse(BaseModel):
    submission_id: uuid.UUID
    status: str = Field(description="Always 'pending' here")
    provider: str
    verify_url: str = Field(
        description="Open in the browser; the person comes back to KYC_RETURN_URL. "
        "The result arrives by the provider's signed webhook: poll GET /v1/kyc/status."
    )


class PoliceCheckRequestBody(BaseModel):
    certificate_media_id: uuid.UUID | None = None


class PoliceCheckResponse(BaseModel):
    check_id: uuid.UUID | None
    status: str  # none | requested | in_review | cleared | rejected | expired
    valid_until: date | None = None


class QueueItem(BaseModel):
    submission_id: uuid.UUID
    user_id: uuid.UUID
    display_name: str | None = Field(default=None, description="null once hidden or suspended")
    id_type: str | None
    method: str = "manual"
    submitted_at: datetime | None
    age_minutes: int


class QueueResponse(BaseModel):
    items: list[QueueItem]
    oldest_age_minutes: int


class SubmissionDetail(BaseModel):
    submission_id: uuid.UUID
    user_id: uuid.UUID
    id_type: str | None
    id_last4: str | None
    status: str
    method: str = "manual"
    provider: str | None = None
    submitted_at: datetime | None = None
    checks: list[AdminKycCheckOut] = Field(default_factory=list)
    face_match_limits: FaceMatchLimits = Field(default_factory=FaceMatchLimits)
    verified_name: str | None = Field(default=None, description="Hosted: the name on the ID")
    name_matches: bool | None = Field(
        default=None, description="Hosted: is it the profile name? A hint; the reviewer decides"
    )
    adult: bool | None = Field(default=None, description="Hosted: 18 or older by the document")
    same_id_user_id: uuid.UUID | None = Field(
        default=None, description="Another account already verified with this same document"
    )
    approve_blockers: list[str] = Field(
        default_factory=list,
        description="Why approving will be refused: digilocker | liveness | face_match | age | "
        "duplicate. Empty: the reviewer may approve",
    )
    image_urls: dict[str, str]
    urls_expire_in_seconds: int = REVIEW_URL_TTL_SECONDS


class KycDecisionBody(BaseModel):
    approve: bool
    reject_reason: RejectReason | None = None
    note: str | None = Field(default=None, max_length=500)


class KycRevokeBody(BaseModel):
    reason: RejectReason
    note: str = Field(min_length=5, max_length=500, description="Why; staff see it later")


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
        method=sub.method.value,
        id_type=sub.id_type.value if sub.id_type else None,
        reject_reason=sub.reject_reason.value if sub.reject_reason else None,
        decided_by=sub.decided_by,
        checks=_checks(sub),
        submitted_at=sub.submitted_at,
        decided_at=sub.decided_at,
    )


def _checks(sub: KycSubmission) -> list[KycCheckOut]:
    return [KycCheckOut(check_type=c.check_type.value, status=c.status.value) for c in sub.checks]


def _admin_checks(sub: KycSubmission) -> list[AdminKycCheckOut]:
    order = {"digilocker": 0, "liveness": 1, "face_match": 2}  # the order the provider runs them
    return [
        AdminKycCheckOut(
            check_type=c.check_type.value,
            status=c.status.value,
            score=float(c.score) if c.score is not None else None,
            result_code=c.result_code,
        )
        for c in sorted(sub.checks, key=lambda c: order.get(c.check_type.value, 9))
    ]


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
    """While a hosted check is pending, this also asks the provider (K4): the app's polling
    finishes it even when the provider's webhook is late or never comes."""
    trust.refresh_hosted_kyc()(user_id)
    status = _kyc_status(trust.my_kyc()(user_id))
    if status.status in ("none", "rejected"):  # else the person has nothing to start again
        ending = trust.my_kyc_ending()(user_id)
        status.ended_reason = ending.value if ending else None
    return status


@router.post("/kyc/hosted/start", status_code=201, response_model=HostedStartResponse)
def start_hosted_kyc(
    body: HostedStartBody, user_id: CurrentUser, trust: Trust, request: Request
) -> HostedStartResponse:
    """ "Verify with DigiLocker": the selfie just taken, then the DigiLocker document on the
    provider's page; liveness and face match run on the server when the document arrives.
    Needs the ``kyc_processing`` consent first. Starting again replaces an
    unfinished link. 409 ``KYC_ALREADY_VERIFIED`` / while a review is open; 503
    ``VERIFICATION_UNAVAILABLE`` when no provider is set up (photo KYC still works)."""
    started = trust.start_hosted_kyc()(user_id, body.selfie_media_id)
    url = started.url
    if url.startswith("/"):  # the mock page lives on this API: use the address the app used
        url = str(request.base_url).rstrip("/") + url
    return HostedStartResponse(
        submission_id=started.submission.id,
        status=started.submission.status.value,
        provider=started.submission.provider or "",
        verify_url=url,
    )


@router.post("/kyc/webhooks/{provider}")
async def kyc_webhook(provider: str, request: Request, trust: Trust) -> dict[str, str]:
    """The provider's signed result. Raw body: the signature is over the exact bytes.
    Bad signature -> 400; unknown or repeated -> 200 with no change."""
    body = await request.body()
    headers = dict(request.headers)
    handle = trust.kyc_webhook()
    # S9: blocking database work on a worker thread, never on the event loop.
    outcome = await to_thread.run_sync(lambda: handle(provider, body, headers))
    return {"provider": provider, "status": outcome}


@router.get("/kyc/return", include_in_schema=False)
def kyc_return_page(trust: Trust) -> HTMLResponse:
    """KYC_RETURN_URL: providers accept only https, so they send the person here and this page
    opens the app, which closes the browser. It proves nothing about the result and reads
    nothing from the address; the app asks GET /v1/kyc/status. The button is for phones that
    don't open an app without a tap."""
    link = html.escape(trust.kyc_app_link, quote=True)
    page = _page(
        "Back to Gigssy",
        "<p>Your ID check continues in the Gigssy app.</p>"
        f"<p><a href='{link}' style='display:block;padding:14px;border-radius:24px;"
        "background:#C2521D;color:#fff;text-align:center;text-decoration:none'>"
        "Open Gigssy</a></p><p>If nothing happens, close this page and open the app.</p>",
        head=f"<meta http-equiv='refresh' content='0;url={link}'>",
    )
    page.headers["Cache-Control"] = "no-store"
    page.headers["Referrer-Policy"] = "no-referrer"
    return page


# ---- the mock provider's page (KYC_PROVIDER=mock: local dev and tests only, not in the API docs)
def _mock(trust: TrustServices) -> MockKycProvider:
    if not isinstance(trust.kyc_provider, MockKycProvider):
        raise NotFound("page")
    return trust.kyc_provider


def _page(title: str, inner: str, head: str = "") -> HTMLResponse:
    return HTMLResponse(
        "<!doctype html><html><head><meta name='viewport' content='width=device-width'>"
        f"{head}"
        f"<title>{html.escape(title)}</title><style>body{{font-family:sans-serif;"
        "max-width:420px;margin:24px auto;padding:0 16px}button{display:block;width:100%;"
        "margin:8px 0;padding:14px;border-radius:24px;border:1px solid #999;font-size:16px}"
        f"</style></head><body><h2>{html.escape(title)}</h2>{inner}</body></html>"
    )


@router.get("/kyc/mock-provider/{ref}", include_in_schema=False)
def mock_provider_page(ref: str, trust: Trust) -> HTMLResponse:
    _mock(trust)
    buttons = "".join(
        f"<button name='outcome' value='{o}'>{o.replace('_', ' ').capitalize()}</button>"
        for o in MOCK_OUTCOMES
    )
    return _page(
        "Test KYC provider",
        "<p>Not a real check. Pick what the provider should report.</p>"
        f"<form method='post'>{buttons}</form>",
    )


@router.post("/kyc/mock-provider/{ref}", include_in_schema=False)
async def mock_provider_finish(ref: str, request: Request, trust: Trust) -> HTMLResponse:
    mock = _mock(trust)
    outcome = parse_qs((await request.body()).decode("utf-8")).get("outcome", [""])[0]
    if outcome not in MOCK_OUTCOMES:
        raise NotFound("outcome")
    body, headers = mock.webhook_for(ref, outcome)
    status = trust.kyc_webhook()(mock.name, body, headers)  # same path as a real webhook
    back = html.escape(trust.kyc_app_link, quote=True)
    return _page(
        "Done",
        f"<p>Reported <b>{html.escape(outcome)}</b>; Gigssy says: {html.escape(status)}.</p>"
        f"<p><a href='{back}'>Back to Gigssy</a></p>",
    )


@router.post("/police-checks", status_code=201, response_model=PoliceCheckResponse)
def request_police_check(
    body: PoliceCheckRequestBody, user_id: CurrentUser, trust: Trust
) -> PoliceCheckResponse:
    """Manual in v1: upload a police clearance certificate, a reviewer checks it.
    409 ``POLICE_CHECKS_OFF`` while police verification is not used (POLICE_CHECKS_ENABLED)."""
    return _police(trust.request_police_check()(user_id, body.certificate_media_id))


@router.get("/police-checks/me", response_model=PoliceCheckResponse)
def get_my_police_check(user_id: CurrentUser, trust: Trust) -> PoliceCheckResponse:
    return _police(trust.my_police_check()(user_id))


# ---------------------------------------------------------------- reviewer endpoints
@admin_router.get("/kyc/queue", response_model=QueueResponse)
def get_kyc_queue(
    staff: CurrentStaff,
    trust: Trust,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> QueueResponse:
    """Oldest first (doc 3), so ``oldest_age_minutes`` of the first page is the queue's. No
    images here: opening one is a separate, audited call."""
    now = trust.clock.now()
    subs = trust.review_queue()(limit, offset)
    names = trust.names_of([s.user_id for s in subs])
    items = [
        QueueItem(
            submission_id=s.id,
            user_id=s.user_id,
            display_name=names.get(s.user_id),
            id_type=s.id_type.value if s.id_type else None,
            method=s.method.value,
            submitted_at=s.submitted_at,
            age_minutes=queue_age_minutes(s, now),
        )
        for s in subs
    ]
    return QueueResponse(items=items, oldest_age_minutes=items[0].age_minutes if items else 0)


class DecidedKycItem(BaseModel):
    submission_id: uuid.UUID
    user_id: uuid.UUID
    display_name: str | None = Field(default=None, description="null once hidden or suspended")
    id_type: str | None
    method: str
    status: str
    reject_reason: str | None
    reviewer_note: str | None
    decided_by: str | None = Field(description="staff | auto")
    reviewer_id: uuid.UUID | None
    reviewer_name: str | None
    submitted_at: datetime | None
    decided_at: datetime | None


@admin_router.get("/kyc/decided", response_model=list[DecidedKycItem])
def get_decided_kyc(
    staff: CurrentStaff,
    trust: Trust,
    status: Literal["approved", "rejected"] = "approved",
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[DecidedKycItem]:
    """Approved or rejected submissions, newest decision first. No images and no ID digits:
    opening one is the separate, audited call. Declared before ``/kyc/{submission_id}``."""
    subs = trust.kyc_decided()(KycStatus(status), limit, offset)
    names = trust.names_of([u for s in subs for u in (s.user_id, s.reviewer_id) if u])
    return [
        DecidedKycItem(
            submission_id=s.id,
            user_id=s.user_id,
            display_name=names.get(s.user_id),
            id_type=s.id_type.value if s.id_type else None,
            method=s.method.value,
            status=s.status.value,
            reject_reason=s.reject_reason.value if s.reject_reason else None,
            reviewer_note=s.reviewer_note,
            decided_by=s.decided_by,
            reviewer_id=s.reviewer_id,
            reviewer_name=names.get(s.reviewer_id) if s.reviewer_id else None,
            submitted_at=s.submitted_at,
            decided_at=s.decided_at,
        )
        for s in subs
    ]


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
    profile = trust.names_of([sub.user_id]).get(sub.user_id)
    same_id = trust.same_identity()(sub)
    return SubmissionDetail(
        submission_id=sub.id,
        user_id=sub.user_id,
        id_type=sub.id_type.value if sub.id_type else None,
        id_last4=sub.id_last4,
        status=sub.status.value,
        method=sub.method.value,
        provider=sub.provider,
        submitted_at=sub.submitted_at,
        checks=_admin_checks(sub),
        verified_name=sub.verified_name,
        name_matches=(
            names_match(profile, sub.verified_name) if profile and sub.verified_name else None
        ),
        adult=sub.adult,
        same_id_user_id=same_id,
        approve_blockers=[*sub.approval_blockers(), *(["duplicate"] if same_id else [])],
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


@admin_router.post("/kyc/{submission_id}/revoke", response_model=KycStatusResponse)
def revoke_kyc(
    submission_id: uuid.UUID, body: KycRevokeBody, staff: CurrentStaff, trust: Trust
) -> KycStatusResponse:
    """Take an approved verification back: the badge goes, the person is told and can verify
    again. 409 when it isn't approved. Audited as ``kyc.revoke``."""
    sub = trust.revoke_kyc()(
        RevokeKycCmd(submission_id, staff.user_id, body.reason, body.note.strip(), staff.ip)
    )
    return _kyc_status(sub)


class PoliceQueueItem(BaseModel):
    check_id: uuid.UUID
    user_id: uuid.UUID
    display_name: str | None = Field(default=None, description="null once hidden or suspended")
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
    checks = trust.police_queue()(limit)
    names = trust.names_of([c.user_id for c in checks])
    return [
        PoliceQueueItem(
            check_id=c.id,
            user_id=c.user_id,
            display_name=names.get(c.user_id),
            status=c.status.value,
            has_certificate=c.certificate_media_id is not None,
            requested_at=c.requested_at,
        )
        for c in checks
    ]


class DecidedPoliceItem(BaseModel):
    check_id: uuid.UUID
    user_id: uuid.UUID
    display_name: str | None = Field(default=None, description="null once hidden or suspended")
    status: str
    valid_until: date | None
    reviewer_note: str | None
    reviewer_id: uuid.UUID | None
    reviewer_name: str | None
    requested_at: datetime | None
    decided_at: datetime | None


@admin_router.get("/police-checks/decided", response_model=list[DecidedPoliceItem])
def decided_police_checks(
    staff: CurrentStaff,
    trust: Trust,
    status: Literal["cleared", "rejected", "expired"] = "cleared",
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[DecidedPoliceItem]:
    """Decided police checks, newest decision first; ``expired`` = was approved, now out of date.
    No certificate here: opening one is audited."""
    checks = trust.police_decided()(PoliceCheckStatus(status), limit, offset)
    names = trust.names_of([u for c in checks for u in (c.user_id, c.reviewer_id) if u])
    return [
        DecidedPoliceItem(
            check_id=c.id,
            user_id=c.user_id,
            display_name=names.get(c.user_id),
            status=c.status.value,
            valid_until=c.valid_until,
            reviewer_note=c.reviewer_note,
            reviewer_id=c.reviewer_id,
            reviewer_name=names.get(c.reviewer_id) if c.reviewer_id else None,
            requested_at=c.requested_at,
            decided_at=c.decided_at,
        )
        for c in checks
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
