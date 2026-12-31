"""Admin FastAPI endpoints under /admin/v1 (doc 3 & 10)."""

from __future__ import annotations

import datetime as dt
import uuid
from dataclasses import asdict
from typing import Annotated, Any, Literal, Protocol

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field

from gigssy.modules.admin.infra.audit_log import AuditFilter, export_audit, read_audit
from gigssy.modules.admin.infra.decisions import give_back, queues_for, read_decisions, take
from gigssy.modules.admin.infra.kpis import read_kpis
from gigssy.modules.admin.infra.metrics import COHORT_WEEKS, read_cohorts, read_weekly
from gigssy.shared.auth import Caller, CurrentStaff, current_staff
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


# ---------------------------------------------------------------- needs a decision (A10)
class DecisionOut(BaseModel):
    queue: Literal["kyc", "report", "case", "refund", "refund_failed", "contact", "announcement"]
    item_id: uuid.UUID
    person_id: uuid.UUID | None = Field(description="Who it is about; null for an announcement")
    person_name: str | None
    since: dt.datetime | None = Field(description="Waiting since")
    about: str | None = Field(description="Kind or reason, or an announcement's title")
    asked_by: uuid.UUID | None = Field(description="Set = another admin than this one decides")
    asked_by_name: str | None
    owner_id: uuid.UUID | None
    owner_name: str | None


TakeQueue = Literal["kyc", "report", "refund", "refund_failed", "contact", "announcement"]


@router.get("/decisions", response_model=list[DecisionOut])
def needs_a_decision(request: Request, staff: CurrentStaff) -> list[dict[str, Any]]:
    """Everything that waits for staff, oldest first, at most 200. A reviewer sees ID checks."""
    sf = request.app.state.container.identity.session_factory
    return read_decisions(sf, queues_for(staff.roles))


def _may(staff: Caller, queue: str) -> None:
    if queue not in queues_for(staff.roles):
        raise Forbidden("only admins decide here")


@router.put("/decisions/{queue}/{item_id}/owner", status_code=204)
def take_item(queue: TakeQueue, item_id: uuid.UUID, request: Request, staff: CurrentStaff) -> None:
    """ "I'm on it", audited. 409 = a colleague has it; 404 = nothing waits under this id."""
    _may(staff, queue)
    take(
        request.app.state.container.identity.session_factory,
        staff.user_id,
        queue,
        item_id,
        staff.ip,
    )


@router.delete("/decisions/{queue}/{item_id}/owner", status_code=204)
def give_item_back(
    queue: TakeQueue, item_id: uuid.UUID, request: Request, staff: CurrentStaff
) -> None:
    """Free again, audited. Any of the staff who may decide here: the owner can be on holiday."""
    _may(staff, queue)
    sf = request.app.state.container.identity.session_factory
    give_back(sf, staff.user_id, queue, item_id, staff.ip)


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


# ---------------------------------------------------------------- audit log (6.3)
EXPORT_LIMIT = 5000


class AuditRowOut(BaseModel):
    id: int
    at: dt.datetime
    actor_kind: Literal["staff", "system", "user"]
    actor_id: uuid.UUID | None
    actor_name: str | None
    action: str = Field(description="e.g. kyc.approve")
    entity_type: str
    entity_id: uuid.UUID | None
    about_id: uuid.UUID | None = Field(description="The person it was about, if any")
    about_name: str | None
    label: str | None = Field(description="Case number or gig title")
    data: dict[str, Any]
    ip: str | None = Field(description="Staff entries only")


class AuditPageOut(BaseModel):
    items: list[AuditRowOut] = Field(description="Newest first")
    next_before: int | None = Field(description="Pass as `before` for older ones; null = no more")


class AuditExportOut(BaseModel):
    items: list[AuditRowOut]
    more: bool = Field(description=f"True = over {EXPORT_LIMIT} rows matched; choose fewer days")


def _audit_filter(
    kind: Annotated[Literal["staff", "system", "user"] | None, Query()] = None,
    group: Annotated[
        str | None, Query(pattern=r"^[a-z_]{2,30}$", description="kyc = every kyc.* action")
    ] = None,
    actor_id: uuid.UUID | None = None,
    about_id: uuid.UUID | None = None,
    first_day: Annotated[dt.date | None, Query(description="Day in India, included")] = None,
    last_day: Annotated[dt.date | None, Query(description="Day in India, included")] = None,
) -> AuditFilter:
    return AuditFilter(kind, group, actor_id, about_id, first_day, last_day)


AuditQuery = Annotated[AuditFilter, Depends(_audit_filter)]


def _audit_admin(staff: Caller) -> Caller:
    if "admin" not in staff.roles:
        raise Forbidden("only admins can read the audit log")
    return staff


@router.get("/audit", response_model=AuditPageOut)
def list_audit(
    request: Request,
    staff: CurrentStaff,
    query: AuditQuery,
    before: Annotated[int | None, Query(ge=1)] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
) -> AuditPageOut:
    """Admin only. Every staff action, every view of personal data, and what the system did."""
    _audit_admin(staff)
    sf = request.app.state.container.identity.session_factory
    rows, next_before = read_audit(sf, query, limit, before)
    return AuditPageOut(items=[AuditRowOut(**asdict(r)) for r in rows], next_before=next_before)


@router.post("/audit/export", response_model=AuditExportOut)
def export_audit_log(request: Request, staff: CurrentStaff, query: AuditQuery) -> AuditExportOut:
    """Admin only. The rows for a CSV file. A POST, because the export is itself logged."""
    s = _audit_admin(staff)
    sf = request.app.state.container.identity.session_factory
    rows, more = export_audit(sf, query, EXPORT_LIMIT, s.user_id, s.ip)
    return AuditExportOut(items=[AuditRowOut(**asdict(r)) for r in rows], more=more)


# ---------------------------------------------------------------- dead letters (ops-wide)
class DeadLetterStore(Protocol):
    """``gigssy.workers.relay.DeadLetters`` on the app container (modules never import workers)."""

    def list(self, only_open: bool, limit: int, offset: int) -> list[dict[str, Any]]: ...
    def replay(self, dead_letter_id: int) -> str: ...


def _dead_letters(request: Request) -> DeadLetterStore:
    store: DeadLetterStore = request.app.state.container.dead_letters
    return store


@router.get("/dead-letters")
def list_dead_letters(
    request: Request,
    only_open: bool = True,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[dict[str, Any]]:
    """Events a handler could not process (bad payload, bug). ``only_open`` = not replayed."""
    return _dead_letters(request).list(only_open, limit, offset)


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
