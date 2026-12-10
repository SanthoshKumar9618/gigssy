"""Safety endpoints (doc 3): report a user, block / unblock, and the staff reports queue."""

from __future__ import annotations

import uuid
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field

from gigssy.modules.safety.domain.models import ReportReason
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
) -> list[dict[str, Any]]:
    """Open reports oldest first, decided ones newest first; ``user_id`` = about that person.
    Each row says how many different people reported them in 24 h and if they're suspended."""
    return safety.staff().reports(limit, status, user_id)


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


@admin_router.get("/no-shows")
def no_shows(
    safety: Safety,
    status: Literal["counted", "voided"] = "counted",
    user_id: uuid.UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
) -> list[dict[str, Any]]:
    """F4.7: no-show strikes for review. ``counted`` = still counts towards BR-15 (newest
    first); ``voided`` = withdrawn after a dispute (newest decision first). Each row carries
    the worker's counted no-shows in 30 days and their running apply ban, if any."""
    return safety.no_shows().list(status == "voided", user_id, limit)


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
