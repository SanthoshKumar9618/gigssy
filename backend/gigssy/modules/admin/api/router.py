"""Admin FastAPI endpoints under /admin/v1 (doc 3 & 10)."""

from __future__ import annotations

import datetime as dt
from dataclasses import asdict
from typing import Annotated, Any, Protocol

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field

from gigssy.modules.admin.infra.kpis import read_kpis
from gigssy.modules.admin.infra.metrics import COHORT_WEEKS, read_cohorts, read_weekly
from gigssy.shared.auth import CurrentStaff, current_staff
from gigssy.shared.kernel import Conflict, DomainError, Forbidden, NotFound

# Every /admin/v1 endpoint requires a reviewer/admin token (doc 3: staff-only role).
# Router-level dependency, so a new endpoint can't be added without it by accident.
router = APIRouter(prefix="/admin/v1", tags=["admin"], dependencies=[Depends(current_staff)])


# KYC review endpoints (/admin/v1/kyc/...) live in the Trust module's admin_router,
# because Trust owns the decision and modules may not import each other (doc 2). Likewise
# /admin/v1/jobs (Jobs), /admin/v1/users (Identity), /admin/v1/orders|refunds|webhooks|
# unlocks|ledger (Payments), /admin/v1/reports + users/{id}/suspend (Safety).
# Dead letters are ops-wide: /admin/v1/dead-letters (here, via the worker relay).


@router.get("/kpis")
def get_kpis(request: Request) -> dict[str, object]:
    """Live pilot numbers from the database ("today" = IST calendar day), plus the
    safety/privacy queues: open reports, police checks waiting, no-shows (7 days), running
    apply bans, deletion requests pending and stuck (in progress over an hour)."""
    snap = read_kpis(request.app.state.container.identity.session_factory)
    return asdict(snap)


# ---------------------------------------------------------------- weekly metrics (F5.3)
class WeekMetricsOut(BaseModel):
    week_start: dt.date = Field(description="Monday, IST")
    partial: bool = Field(description="The current week: still counting")
    new_freelancers: int
    new_clients: int
    jobs_posted: int
    applications: int
    hires: int = Field(description="Applications accepted that week")
    unlocks: int
    unlock_to_hire_pct: float | None = Field(description="Of that week's unlocks, % completed")
    median_response_minutes: float | None = Field(description="Apply -> accept/decline")
    finished: int = Field(description="Completed + no-show, gigs ending that week")
    no_shows: int = Field(description="Counted (not voided)")
    no_show_rate_pct: float | None
    unlock_paid_paise: int = Field(description="Gross, by payment time")
    boost_paid_paise: int
    plan_paid_paise: int = Field(description="Worker plan months paid (GST included)")


class CohortOut(BaseModel):
    week_start: dt.date = Field(description="Signup week (Monday, IST)")
    size: int
    retention_pct: list[float | None] = Field(
        description=f"% active in weeks 1..{COHORT_WEEKS} after; null = week not over"
    )


class WeeklyMetricsOut(BaseModel):
    generated_at: dt.datetime
    timezone: str = "Asia/Kolkata"
    weeks: list[WeekMetricsOut] = Field(description="Newest first")
    freelancer_cohorts: list[CohortOut] = Field(description="Active = applied to a gig")
    client_cohorts: list[CohortOut] = Field(description="Active = posted a gig")


@router.get("/metrics/weekly", response_model=WeeklyMetricsOut)
def weekly_metrics(
    request: Request,
    staff: CurrentStaff,
    weeks: Annotated[int, Query(ge=4, le=52)] = 12,
) -> WeeklyMetricsOut:
    """Admin only. Pilot metrics per IST week (unlock-to-hire, median response, no-show rate,
    growth, money) and signup cohorts, for the ops view and the investor export. Counts only:
    no personal data."""
    if "admin" not in staff.roles:
        raise Forbidden("only admins can export metrics")
    sf = request.app.state.container.identity.session_factory
    return WeeklyMetricsOut(
        generated_at=dt.datetime.now(dt.UTC),
        weeks=[WeekMetricsOut(**asdict(w)) for w in read_weekly(sf, weeks)],
        freelancer_cohorts=[CohortOut(**asdict(c)) for c in read_cohorts(sf, "freelancer", weeks)],
        client_cohorts=[CohortOut(**asdict(c)) for c in read_cohorts(sf, "client", weeks)],
    )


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
