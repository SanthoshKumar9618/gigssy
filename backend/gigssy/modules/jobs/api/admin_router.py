"""Staff console endpoints for Jobs under ``/admin/v1/jobs`` (doc 10, Phase 2 admin):
jobs list, job detail (status history, applicants), manual cancel with a reason.

They live in Jobs, like Trust's KYC endpoints live in Trust: the module that owns the data
owns its admin API, and modules may not import each other (doc 2).
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field

from gigssy.modules.jobs.application.use_cases import StaffCancelCmd, StaffGigCmd
from gigssy.modules.jobs.domain.models import JobStatus
from gigssy.modules.jobs.infra.postgres import AdminJobDetail, AdminJobRow
from gigssy.modules.jobs.infra.wiring import JobsServices
from gigssy.shared.auth import CurrentStaff, current_staff
from gigssy.shared.kernel import Forbidden

admin_router = APIRouter(
    prefix="/admin/v1", tags=["admin: jobs"], dependencies=[Depends(current_staff)]
)


def get_jobs(request: Request) -> JobsServices:
    services: JobsServices = request.app.state.jobs
    return services


Jobs = Annotated[JobsServices, Depends(get_jobs)]


class AdminJobOut(BaseModel):
    job_id: uuid.UUID
    title: str
    category: str
    city_code: str
    area_label: str
    status: str
    urgency: str
    slots: int
    filled_slots: int
    applications_count: int
    starts_at: datetime
    created_at: datetime
    client_id: uuid.UUID
    client_name: str | None

    @classmethod
    def of(cls, r: AdminJobRow) -> AdminJobOut:
        return cls(**r.__dict__)


class AdminJobListOut(BaseModel):
    items: list[AdminJobOut]
    next_cursor: str | None
    status_counts: dict[str, int]


class AdminApplicantOut(BaseModel):
    application_id: uuid.UUID
    freelancer_id: uuid.UUID
    display_name: str | None
    status: str
    note: str | None
    applied_at: datetime
    decided_at: datetime | None
    unlocked_at: datetime | None
    arrived_at: datetime | None = Field(description="The worker said so; not a position (6.7)")


class StatusChangeOut(BaseModel):
    from_status: str | None
    to_status: str
    changed_at: datetime


class StaffActionOut(BaseModel):
    action: str
    actor_id: uuid.UUID | None
    data: dict[str, Any]
    at: datetime


class AdminJobDetailOut(AdminJobOut):
    description: str
    pay_paise: int
    pay_unit: str
    pay_note: str | None
    ends_at: datetime
    cancelled_at: datetime | None
    completed_at: datetime | None
    hidden_at: datetime | None = Field(description="Hidden by staff since; null = shown (A6)")
    applicants: list[AdminApplicantOut]
    history: list[StatusChangeOut]
    staff_actions: list[StaffActionOut]

    @classmethod
    def from_detail(cls, d: AdminJobDetail) -> AdminJobDetailOut:
        return cls(
            **d.row.__dict__,
            description=d.description,
            pay_paise=d.pay_paise,
            pay_unit=d.pay_unit,
            pay_note=d.pay_note,
            ends_at=d.ends_at,
            cancelled_at=d.cancelled_at,
            completed_at=d.completed_at,
            hidden_at=d.hidden_at,
            applicants=[AdminApplicantOut(**a.__dict__) for a in d.applicants],
            history=[StatusChangeOut(**h.__dict__) for h in d.history],
            staff_actions=[StaffActionOut(**x.__dict__) for x in d.staff_actions],
        )


class StaffCancelBody(BaseModel):
    reason: str = Field(..., min_length=5, max_length=300, examples=["Duplicate of another post"])


@admin_router.get("/jobs", response_model=AdminJobListOut)
def list_jobs(
    jobs: Jobs,
    status: JobStatus | None = None,
    q: Annotated[str | None, Query(max_length=80, description="Title or area contains")] = None,
    client_id: uuid.UUID | None = None,
    cursor: str | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> AdminJobListOut:
    page = jobs.admin_read.list_jobs(status.value if status else None, q, client_id, cursor, limit)
    return AdminJobListOut(
        items=[AdminJobOut.of(r) for r in page.items],
        next_cursor=page.next_cursor,
        status_counts=page.status_counts,
    )


@admin_router.get("/jobs/{job_id}", response_model=AdminJobDetailOut)
def job_detail(job_id: uuid.UUID, jobs: Jobs) -> AdminJobDetailOut:
    return AdminJobDetailOut.from_detail(jobs.admin_read.job_detail(job_id))


@admin_router.post("/jobs/{job_id}/cancel", response_model=AdminJobDetailOut)
def staff_cancel_job(
    job_id: uuid.UUID, body: StaffCancelBody, staff: CurrentStaff, jobs: Jobs
) -> AdminJobDetailOut:
    """Admins only (reviewers moderate KYC, not jobs). Audited as ``job.cancel``."""
    if "admin" not in staff.roles:
        raise Forbidden("only admins can cancel jobs")
    jobs.staff_cancel()(StaffCancelCmd(job_id, staff.user_id, body.reason, staff.ip))
    return AdminJobDetailOut.from_detail(jobs.admin_read.job_detail(job_id))


def _gig_cmd(job_id: uuid.UUID, body: StaffCancelBody, staff: CurrentStaff) -> StaffGigCmd:
    if "admin" not in staff.roles:
        raise Forbidden("only admins can change a gig")
    return StaffGigCmd(job_id, staff.user_id, body.reason, staff.ip)


@admin_router.post("/jobs/{job_id}/reopen", response_model=AdminJobDetailOut)
def staff_reopen_job(
    job_id: uuid.UUID, body: StaffCancelBody, staff: CurrentStaff, jobs: Jobs
) -> AdminJobDetailOut:
    """Admins only, audited (A6): a gig marked as done by mistake is in progress again. 409 = not
    done, more than 48 hours ago, already rated, or a worker marked the pay as received."""
    jobs.staff_correct().reopen(_gig_cmd(job_id, body, staff))
    return AdminJobDetailOut.from_detail(jobs.admin_read.job_detail(job_id))


@admin_router.post("/jobs/{job_id}/hide", response_model=AdminJobDetailOut)
def staff_hide_job(
    job_id: uuid.UUID, body: StaffCancelBody, staff: CurrentStaff, jobs: Jobs
) -> AdminJobDetailOut:
    """Admins only, audited (A6): nobody new finds the gig. Its client is told, not why."""
    jobs.staff_correct().hide(_gig_cmd(job_id, body, staff))
    return AdminJobDetailOut.from_detail(jobs.admin_read.job_detail(job_id))


@admin_router.post("/jobs/{job_id}/show", response_model=AdminJobDetailOut)
def staff_show_job(
    job_id: uuid.UUID, body: StaffCancelBody, staff: CurrentStaff, jobs: Jobs
) -> AdminJobDetailOut:
    """Admins only, audited (A6): people find the gig again. Its client is told."""
    jobs.staff_correct().show(_gig_cmd(job_id, body, staff))
    return AdminJobDetailOut.from_detail(jobs.admin_read.job_detail(job_id))


class AdminApplicationOut(BaseModel):
    application_id: uuid.UUID
    job_id: uuid.UUID
    job_title: str
    job_status: str
    status: str
    applied_at: datetime
    decided_at: datetime | None


@admin_router.get("/applications", response_model=list[AdminApplicationOut])
def applications_of_freelancer(
    freelancer_id: uuid.UUID,
    jobs: Jobs,
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
) -> list[AdminApplicationOut]:
    """User detail page: what this freelancer applied to (posted jobs: ``/jobs?client_id=``)."""
    return [
        AdminApplicationOut(**a.__dict__)
        for a in jobs.admin_read.applications_of(freelancer_id, limit)
    ]
