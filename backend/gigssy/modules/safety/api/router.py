"""Safety FastAPI endpoints (doc 3 API surface)."""

from __future__ import annotations

import uuid

from fastapi import APIRouter
from pydantic import BaseModel, Field

from gigssy.modules.safety.domain.models import ReportReason
from gigssy.shared.kernel import new_id

router = APIRouter(tags=["safety"])


class ReportBody(BaseModel):
    reported_user_id: uuid.UUID
    job_id: uuid.UUID | None = None
    reason: ReportReason
    details: str | None = Field(default=None, max_length=1000)


class BlockBody(BaseModel):
    blocked_user_id: uuid.UUID


@router.post("/reports", status_code=201)
def file_report(body: ReportBody) -> dict[str, str]:
    return {"id": str(new_id()), "status": "open", "reason": body.reason.value}


@router.post("/blocks", status_code=204)
def block_user(body: BlockBody) -> None:
    return None


@router.delete("/blocks/{user_id}", status_code=204)
def unblock_user(user_id: uuid.UUID) -> None:
    return None
