"""Admin FastAPI endpoints under /admin/v1 (doc 3 & 10)."""

from __future__ import annotations

import uuid
from typing import Annotated, Any, Protocol

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field

from gigssy.modules.admin.application.use_cases import default_pilot_kpi_snapshot
from gigssy.shared.auth import CurrentStaff, current_staff
from gigssy.shared.kernel import Conflict, DomainError, Forbidden, NotFound

# Every /admin/v1 endpoint requires a reviewer/admin token (doc 3: staff-only role).
# Router-level dependency, so a new endpoint can't be added without it by accident.
router = APIRouter(prefix="/admin/v1", tags=["admin"], dependencies=[Depends(current_staff)])


class SuspendUserBody(BaseModel):
    reason: str = Field(..., min_length=3, max_length=300)
    duration_days: int | None = Field(default=None, ge=1, le=365)


# KYC review endpoints (/admin/v1/kyc/...) live in the Trust module's admin_router,
# because Trust owns the decision and modules may not import each other (doc 2). Likewise
# /admin/v1/jobs (Jobs), /admin/v1/users (Identity), /admin/v1/orders|refunds|webhooks|
# unlocks|ledger (Payments). Dead letters are ops-wide: /admin/v1/dead-letters (workers).


@router.get("/reports")
def get_reports_queue() -> dict[str, object]:
    return {"items": []}


@router.post("/reports/{report_id}/resolve")
def resolve_report(report_id: uuid.UUID, actioned: bool = True) -> dict[str, str]:
    return {"report_id": str(report_id), "status": "actioned" if actioned else "dismissed"}


@router.post("/users/{user_id}/suspend")
def suspend_user(user_id: uuid.UUID, body: SuspendUserBody) -> dict[str, str]:
    return {"user_id": str(user_id), "status": "suspended", "reason": body.reason}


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


# ---------------------------------------------------------------- dead letters (ops-wide)
class DeadLetterStore(Protocol):
    """``gigssy.workers.relay.DeadLetters`` on the app container (modules never import workers)."""

    def list(self, only_open: bool, limit: int) -> list[dict[str, Any]]: ...
    def replay(self, dead_letter_id: int) -> str: ...


def _dead_letters(request: Request) -> DeadLetterStore:
    store: DeadLetterStore = request.app.state.container.dead_letters
    return store


@router.get("/dead-letters")
def list_dead_letters(
    request: Request,
    only_open: bool = True,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
) -> list[dict[str, Any]]:
    """Events a handler could not process (bad payload, bug). ``only_open`` = not replayed."""
    return _dead_letters(request).list(only_open, limit)


@router.post("/dead-letters/{dead_letter_id}/replay")
def replay_dead_letter(
    dead_letter_id: int, request: Request, staff: CurrentStaff
) -> dict[str, object]:
    """Admin only. Re-delivers the event to its handlers (they are idempotent); if it fails
    again it stays parked and the error is returned (409)."""
    if "admin" not in staff.roles:
        raise Forbidden("only admins can replay events")
    try:
        status = _dead_letters(request).replay(dead_letter_id)
    except LookupError:
        raise NotFound("dead letter") from None
    except DomainError:
        raise
    except Exception as exc:
        raise Conflict(f"replay failed again: {exc!r}"[:300]) from exc
    return {"id": dead_letter_id, "status": status}
