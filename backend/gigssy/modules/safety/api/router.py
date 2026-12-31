"""Safety endpoints (doc 3): report a user, block / unblock, cases about a gig, and the staff
queues for both."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field, StringConstraints

from gigssy.modules.safety.domain.models import DisputeKind, ReportReason
from gigssy.modules.safety.infra.wiring import SafetyServices
from gigssy.shared.auth import Caller, CurrentStaff, CurrentUser, current_staff
from gigssy.shared.kernel import Forbidden

router = APIRouter(tags=["safety"])
admin_router = APIRouter(
    prefix="/admin/v1", tags=["admin: safety"], dependencies=[Depends(current_staff)]
)


def get_safety(request: Request) -> SafetyServices:
    services: SafetyServices = request.app.state.safety
    return services


Safety = Annotated[SafetyServices, Depends(get_safety)]


class ReportBody(BaseModel):
    reported_user_id: uuid.UUID
    job_id: uuid.UUID | None = None
    reason: ReportReason
    details: str | None = Field(default=None, max_length=1000)


class ReportOut(BaseModel):
    report_id: uuid.UUID
    status: str


class BlockBody(BaseModel):
    blocked_user_id: uuid.UUID


@router.post("/reports", status_code=201, response_model=ReportOut)
def file_report(body: ReportBody, user_id: CurrentUser, safety: Safety) -> ReportOut:
    """Report someone. Reporting the same person again within 24 h returns the same report.
    The reporter is never told what happens next (no hint that would help someone game it)."""
    v = safety.report()(
        user_id, body.reported_user_id, body.reason.value, body.job_id, body.details
    )
    return ReportOut(report_id=v.report_id, status=v.status)


@router.post("/blocks", status_code=204)
def block_user(body: BlockBody, user_id: CurrentUser, safety: Safety) -> None:
    """Either side blocking stops applying to each other's jobs and chatting."""
    safety.blocks().block(user_id, body.blocked_user_id)


@router.delete("/blocks/{blocked_user_id}", status_code=204)
def unblock_user(blocked_user_id: uuid.UUID, user_id: CurrentUser, safety: Safety) -> None:
    safety.blocks().unblock(user_id, blocked_user_id)


@router.get("/blocks")
def list_blocks(user_id: CurrentUser, safety: Safety) -> list[dict[str, Any]]:
    return safety.blocks().list(user_id)


# ---------------------------------------------------------------- help cases (6.2, A2)
Words = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
Sentence = Annotated[str, StringConstraints(strip_whitespace=True, min_length=10, max_length=1000)]


class DisputeBody(BaseModel):
    job_id: uuid.UUID | None = Field(
        default=None,
        description="Leave out for appeal, id_check, payment, account and app; the others need it",
    )
    kind: DisputeKind
    message: Sentence
    about_user_id: uuid.UUID | None = Field(
        default=None, description="Client with several accepted workers: which one"
    )


class DisputeReplyBody(BaseModel):
    message_id: uuid.UUID = Field(description="Made by the app; a retry with it posts nothing new")
    message: Words


class DisputeMessageOut(BaseModel):
    message_id: uuid.UUID
    author: Literal["user", "staff"]
    body: str
    created_at: datetime


class DisputeOut(BaseModel):
    dispute_id: uuid.UUID
    case_no: int
    job_id: uuid.UUID | None = Field(description="null = not about a gig")
    job_title: str | None
    kind: DisputeKind
    status: Literal["open", "waiting", "resolved"] = Field(
        description="open = waits for Gigssy; waiting = waits for this person"
    )
    outcome: Literal["upheld", "rejected"] | None
    in_review: bool
    created_at: datetime
    updated_at: datetime
    decided_at: datetime | None


class DisputeDetailOut(DisputeOut):
    messages: list[DisputeMessageOut]


@router.post("/disputes", status_code=201, response_model=DisputeDetailOut)
def open_dispute(body: DisputeBody, user_id: CurrentUser, safety: Safety) -> dict[str, Any]:
    """Open a case. About a gig: its client, or a worker accepted on it. About the account
    (no ``job_id``): anyone signed in, also while suspended. The same request again returns the
    same case; 409 ``DISPUTE_OPEN`` = another one about this gig, or of this kind, is running."""
    return safety.my_disputes().open(
        user_id, body.job_id, body.kind.value, body.message, body.about_user_id
    )


@router.get("/disputes", response_model=list[DisputeOut])
def my_disputes(user_id: CurrentUser, safety: Safety) -> list[dict[str, Any]]:
    """The caller's own cases: running ones first, then the newest decided ones (at most 50)."""
    return safety.my_disputes().list(user_id)


@router.get("/disputes/{dispute_id}", response_model=DisputeDetailOut)
def my_dispute(dispute_id: uuid.UUID, user_id: CurrentUser, safety: Safety) -> dict[str, Any]:
    return safety.my_disputes().get(user_id, dispute_id)


@router.post("/disputes/{dispute_id}/messages", response_model=DisputeDetailOut)
def reply_to_dispute(
    dispute_id: uuid.UUID, body: DisputeReplyBody, user_id: CurrentUser, safety: Safety
) -> dict[str, Any]:
    """409 once the case is decided."""
    return safety.my_disputes().reply(user_id, dispute_id, body.message_id, body.message)


# ---------------------------------------------------------------- staff
def _admin(staff: Caller) -> Caller:
    if "admin" not in staff.roles:
        raise Forbidden("only admins can take safety actions")
    return staff


class ResolveBody(BaseModel):
    action: Literal["dismiss", "warn", "suspend"]
    note: str = Field(..., min_length=3, max_length=300, description="Kept in the audit log")
    duration_days: int | None = Field(default=None, ge=1, le=365, description="suspend only")


class SuspendBody(BaseModel):
    reason: str = Field(..., min_length=3, max_length=300)
    duration_days: int | None = Field(default=None, ge=1, le=365, description="None = until lifted")


class LiftBody(BaseModel):
    note: str = Field(..., min_length=3, max_length=300)


@admin_router.get("/reports")
def reports_queue(
    safety: Safety,
    status: Literal["open", "actioned", "dismissed"] = "open",
    user_id: uuid.UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[dict[str, Any]]:
    """Open reports oldest first, decided ones newest first; ``user_id`` = about that person.
    Each row says how many different people reported them in 24 h and if they're suspended."""
    return safety.staff().reports(limit, status, user_id, offset)


@admin_router.post("/reports/{report_id}/resolve")
def resolve_report(
    report_id: uuid.UUID, body: ResolveBody, staff: CurrentStaff, safety: Safety
) -> dict[str, object]:
    """``user_suspended`` true after dismiss or warn = the account is still hidden (BR-20 or an
    earlier suspension); lift it with ``/users/{id}/unsuspend`` if they should be back."""
    s = _admin(staff)
    res = safety.staff().resolve(
        s.user_id, report_id, body.action, body.note, body.duration_days, s.ip
    )
    return {
        "report_id": str(report_id),
        "status": res.status,
        "user_suspended": res.user_suspended,
    }


@admin_router.post("/users/{user_id}/suspend", status_code=201)
def suspend_user(
    user_id: uuid.UUID, body: SuspendBody, staff: CurrentStaff, safety: Safety
) -> dict[str, str]:
    s = _admin(staff)
    sid = safety.staff().suspend(s.user_id, user_id, body.reason, body.duration_days, s.ip)
    return {"suspension_id": str(sid), "user_id": str(user_id), "status": "suspended"}


@admin_router.post("/users/{user_id}/unsuspend")
def unsuspend_user(
    user_id: uuid.UUID, body: LiftBody, staff: CurrentStaff, safety: Safety
) -> dict[str, object]:
    """Lifts every active suspension (including a BR-20 auto hide) and reinstates the user."""
    s = _admin(staff)
    lifted = safety.staff().lift_all(s.user_id, user_id, body.note, s.ip)
    return {"user_id": str(user_id), "lifted": lifted, "status": "active"}


@admin_router.get("/users/{user_id}/suspensions")
def suspension_history(user_id: uuid.UUID, safety: Safety) -> list[dict[str, Any]]:
    return safety.staff().history(user_id)


class ReportChatMessageOut(BaseModel):
    message_id: uuid.UUID
    sender: Literal["reporter", "reported", "system", "deleted"] = Field(
        description="deleted = written by an account that was erased since"
    )
    body: str
    created_at: datetime


class ReportChatOut(BaseModel):
    messages: list[ReportChatMessageOut] = Field(description="Oldest first; empty = no chat")
    older_left_out: bool = Field(description="Only the newest 500 are sent")


@admin_router.get("/reports/{report_id}/chat", response_model=ReportChatOut)
def report_chat(report_id: uuid.UUID, staff: CurrentStaff, safety: Safety) -> dict[str, Any]:
    """Admin only. What the reporter and the reported person wrote to each other on the gig of
    this report. Writes a ``report.chat_view`` audit row first, on every call. 422 = the report
    names no gig; 403 = the admin is part of it."""
    s = _admin(staff)
    return safety.reported_chat()(s.user_id, report_id, s.ip)


class StaffDisputeMessageOut(DisputeMessageOut):
    author_id: uuid.UUID | None


class StaffDisputeOut(BaseModel):
    dispute_id: uuid.UUID
    case_no: int
    opened_by: uuid.UUID
    opened_by_name: str | None
    opened_as: Literal["client", "worker"] | None = Field(description="null = not about a gig")
    against_id: uuid.UUID | None
    against_name: str | None
    job_id: uuid.UUID | None
    job_title: str | None
    kind: DisputeKind
    status: Literal["open", "waiting", "resolved"]
    outcome: Literal["upheld", "rejected"] | None
    assigned_to: uuid.UUID | None
    waiting_since: datetime | None
    decided_by: uuid.UUID | None
    decided_at: datetime | None
    created_at: datetime
    updated_at: datetime


class StaffDisputeDetailOut(StaffDisputeOut):
    messages: list[StaffDisputeMessageOut]
    opener_other_cases: int
    against_other_cases: int


class DisputeAnswerBody(BaseModel):
    message: Words


class DisputeResolveBody(BaseModel):
    outcome: Literal["upheld", "rejected"]
    message: Sentence = Field(
        description="Sent to the person who opened the case; kept in the audit log"
    )
    other_message: Words | None = Field(
        default=None, description="Also tell the other person, in these words. None = don't"
    )
    client_no_show: bool = Field(
        default=False,
        description="Count it: the client did not come (A6). Only when agreeing with a worker",
    )


@admin_router.get("/disputes", response_model=list[StaffDisputeOut])
def disputes_queue(
    safety: Safety,
    status: Literal["open", "waiting", "resolved"] = "open",
    user_id: uuid.UUID | None = None,
    about: Literal["gig", "account"] | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[dict[str, Any]]:
    """Help cases; ``about`` = only those with a gig, or only those without. ``open`` = waits for
    us, longest wait first; ``waiting`` = waits for the person; ``user_id`` = opened by or about
    them. A name is null once that person is hidden."""
    return safety.staff_disputes().queue(status, user_id, limit, offset, about)


@admin_router.get("/disputes/{dispute_id}", response_model=StaffDisputeDetailOut)
def dispute_detail(dispute_id: uuid.UUID, safety: Safety) -> dict[str, Any]:
    return safety.staff_disputes().get(dispute_id)


@admin_router.post("/disputes/{dispute_id}/assign", response_model=StaffDisputeDetailOut)
def assign_dispute(dispute_id: uuid.UUID, staff: CurrentStaff, safety: Safety) -> dict[str, Any]:
    """Admin only, audited: the caller takes the case (also from another admin)."""
    s = _admin(staff)
    safety.staff_disputes().assign(s.user_id, dispute_id, s.ip)
    return safety.staff_disputes().get(dispute_id)


@admin_router.post("/disputes/{dispute_id}/reply", response_model=StaffDisputeDetailOut)
def answer_dispute(
    dispute_id: uuid.UUID, body: DisputeAnswerBody, staff: CurrentStaff, safety: Safety
) -> dict[str, Any]:
    """Admin only, audited: ask for details. The case then waits for the person."""
    s = _admin(staff)
    safety.staff_disputes().ask(s.user_id, dispute_id, body.message, s.ip)
    return safety.staff_disputes().get(dispute_id)


@admin_router.post("/disputes/{dispute_id}/resolve", response_model=StaffDisputeDetailOut)
def resolve_dispute(
    dispute_id: uuid.UUID, body: DisputeResolveBody, staff: CurrentStaff, safety: Safety
) -> dict[str, Any]:
    """Admin only, audited, final. Moves no money and voids no no-show: do that with the refund
    and no-show endpoints. 409 = already decided; 403 = the admin is part of the case."""
    s = _admin(staff)
    safety.staff_disputes().resolve(
        s.user_id,
        dispute_id,
        body.outcome,
        body.message,
        body.other_message,
        s.ip,
        body.client_no_show,
    )
    return safety.staff_disputes().get(dispute_id)


@admin_router.get("/no-shows")
def no_shows(
    safety: Safety,
    status: Literal["counted", "voided"] = "counted",
    user_id: uuid.UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[dict[str, Any]]:
    """F4.7: no-show strikes for review. ``counted`` = still counts towards BR-15 (newest
    first); ``voided`` = withdrawn after a dispute (newest decision first). Each row carries
    the worker's name, the gig's title and client, the worker's counted no-shows in 30 days
    and their running apply ban, if any. A name is null once that person is hidden."""
    return safety.no_shows().list(status == "voided", user_id, limit, offset)


@admin_router.post("/signals/{kind}/{user_id}/dismiss", status_code=204)
def dismiss_signal(
    kind: Literal["fee_bypass", "unlock_no_show", "cancels_after_unlock"],
    user_id: uuid.UUID,
    body: LiftBody,
    staff: CurrentStaff,
    safety: Safety,
) -> None:
    """Admin only, audited. The signal (``GET /admin/v1/signals``) stays away until something new
    happens."""
    s = _admin(staff)
    safety.dismiss_signal()(s.user_id, kind, user_id, body.note, s.ip)


@admin_router.post("/no-shows/{strike_id}/void")
def void_no_show(
    strike_id: uuid.UUID, body: LiftBody, staff: CurrentStaff, safety: Safety
) -> dict[str, object]:
    """Admin only, audited. The strike stops counting; if fewer than 2 remain in 30 days the
    apply ban ends now. The worker gets an inbox item. 409 = already voided."""
    s = _admin(staff)
    r = safety.no_shows().void(s.user_id, strike_id, body.note, s.ip)
    return {
        "strike_id": str(strike_id),
        "user_id": str(r.user_id),
        "strikes_30d": r.strikes_30d,
        "ban_lifted": r.ban_lifted,
    }


@admin_router.post("/users/{user_id}/lift-apply-ban")
def lift_apply_ban(
    user_id: uuid.UUID, body: LiftBody, staff: CurrentStaff, safety: Safety
) -> dict[str, object]:
    """BR-15 bans end on their own after 7 days; an admin may end one early (audited)."""
    s = _admin(staff)
    return {
        "user_id": str(user_id),
        "lifted": safety.apply_bans().lift(s.user_id, user_id, body.note, s.ip),
    }
