"""Admin FastAPI endpoints under /admin/v1 (doc 3 & 10)."""

from __future__ import annotations

import uuid

from fastapi import APIRouter
from pydantic import BaseModel, Field

from gigssy.modules.admin.application.use_cases import default_pilot_kpi_snapshot
from gigssy.shared.kernel import new_id

router = APIRouter(prefix="/admin/v1", tags=["admin"])


class KycDecisionBody(BaseModel):
    approve: bool
    reject_reason: str | None = None
    note: str | None = None


class SuspendUserBody(BaseModel):
    reason: str = Field(..., min_length=3, max_length=300)
    duration_days: int | None = Field(default=None, ge=1, le=365)


class RefundRequestBody(BaseModel):
    payment_id: uuid.UUID
    amount_paise: int = Field(..., gt=0)
    reason: str


@router.get("/kyc/queue")
def get_kyc_queue() -> dict[str, object]:
    return {"items": [], "oldest_age_minutes": 0}


@router.post("/kyc/{submission_id}/decision")
def decide_kyc(submission_id: uuid.UUID, body: KycDecisionBody) -> dict[str, str]:
    return {
        "submission_id": str(submission_id),
        "status": "approved" if body.approve else "rejected",
    }


@router.get("/reports")
def get_reports_queue() -> dict[str, object]:
    return {"items": []}


@router.post("/reports/{report_id}/resolve")
def resolve_report(report_id: uuid.UUID, actioned: bool = True) -> dict[str, str]:
    return {"report_id": str(report_id), "status": "actioned" if actioned else "dismissed"}


@router.post("/users/{user_id}/suspend")
def suspend_user(user_id: uuid.UUID, body: SuspendUserBody) -> dict[str, str]:
    return {"user_id": str(user_id), "status": "suspended", "reason": body.reason}


@router.get("/orders")
def list_orders() -> dict[str, object]:
    return {"items": []}


@router.post("/refunds", status_code=201)
def create_or_approve_refund(body: RefundRequestBody) -> dict[str, object]:
    return {"refund_id": str(new_id()), "payment_id": str(body.payment_id), "status": "requested"}


@router.get("/webhooks")
def list_webhooks() -> dict[str, object]:
    return {"items": []}


@router.get("/dead-letters")
def list_dead_letters() -> dict[str, object]:
    return {"items": []}


@router.post("/dead-letters/{dead_letter_id}/replay")
def replay_dead_letter(dead_letter_id: int) -> dict[str, object]:
    return {"id": dead_letter_id, "status": "requeued"}


@router.get("/kpis")
def get_kpis() -> dict[str, object]:
    snap = default_pilot_kpi_snapshot()
    return {
        "open_jobs": snap.open_jobs,
        "applications_today": snap.applications_today,
        "unlocks_today": snap.unlocks_today,
        "unlock_to_hire_pct": snap.unlock_to_hire_pct,
        "kyc_queue_depth": snap.kyc_queue_depth,
        "oldest_kyc_minutes": snap.oldest_kyc_minutes,
        "dead_letters_count": snap.dead_letters_count,
    }
