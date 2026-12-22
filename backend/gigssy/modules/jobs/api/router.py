"""Jobs FastAPI endpoints (doc 3 API surface): post, nearby feed, apply, accept and close out.

Thin routers (doc 2): validate shape, call one use case or one read query, map to a response.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Query, Request
from pydantic import BaseModel, Field

from gigssy.modules.jobs.application.use_cases import ApplicationCmd, ApplyToJobCmd, PostJobCmd
from gigssy.modules.jobs.domain.models import Application, Job, PayUnit, Urgency
from gigssy.modules.jobs.infra.postgres import (
    Applicant,
    FeedItem,
    JobDetail,
    MyApplication,
    MyJob,
)
from gigssy.modules.jobs.infra.wiring import JobsServices
from gigssy.shared.auth import CurrentUser
from gigssy.shared.kernel import GeoPoint, Money

router = APIRouter(tags=["jobs"])

BENGALURU = (12.9716, 77.5946)


def get_jobs(request: Request) -> JobsServices:
    services: JobsServices = request.app.state.jobs
    return services


Jobs = Annotated[JobsServices, Depends(get_jobs)]


# ---------------------------------------------------------------- schemas
class PostJobBody(BaseModel):
    category_code: str = Field(..., pattern=r"^[a-z_]{2,32}$", examples=["event_staff"])
    city_code: str | None = Field(
        None,
        pattern=r"^[A-Z]{3}$",
        description="Leave out: the server uses the open city nearest to lat/lng",
    )
    title: str = Field(..., min_length=5, max_length=120, examples=["Registration desk staff"])
    description: str = Field(..., min_length=10, max_length=2000)
    pay_amount_paise: int = Field(..., ge=5000, le=10_000_000, examples=[80000])
    pay_unit: PayUnit = PayUnit.FIXED
    pay_note: str | None = Field(default=None, max_length=80, examples=["+ lunch"])
    slots: int = Field(default=1, ge=1, le=20)
    starts_at: datetime
    ends_at: datetime
    lat: float = Field(..., ge=-90, le=90, examples=[12.9784])
    lng: float = Field(..., ge=-180, le=180, examples=[77.6408])
    area_label: str = Field(..., min_length=2, max_length=60, examples=["Indiranagar"])
    address: str = Field(..., min_length=5, max_length=300, description="Encrypted at rest")
    urgency: Urgency = Field(default=Urgency.NORMAL, description="'urgent' needs a paid boost")


class JobCreated(BaseModel):
    job_id: uuid.UUID
    status: str
    urgency: str
    slots: int


class FeedItemOut(BaseModel):
    job_id: uuid.UUID
    title: str
    category: str
    pay_paise: int
    pay_unit: str
    pay_note: str | None
    area_label: str
    urgency: str
    starts_at: datetime
    ends_at: datetime
    slots: int
    filled_slots: int
    interested: int
    distance_km: float
    client_name: str | None
    client_verified: bool
    client_rating: float | None
    client_id: uuid.UUID | None = Field(
        default=None,
        description="The poster. The app reads their photo from GET /v1/users/{id}/public.",
    )


class FeedOut(BaseModel):
    items: list[FeedItemOut]
    next_cursor: str | None
    radius_km: float


class JobDetailOut(BaseModel):
    job_id: uuid.UUID
    title: str
    description: str
    category: str
    pay_paise: int
    pay_unit: str
    pay_note: str | None
    area_label: str
    urgency: str
    status: str
    starts_at: datetime
    ends_at: datetime
    slots: int
    filled_slots: int
    interested: int
    client_id: uuid.UUID
    client_name: str | None
    client_verified: bool
    client_rating: float | None
    is_mine: bool
    my_application_id: uuid.UUID | None
    my_application_status: str | None
    address_revealed: bool = Field(description="Exact address and pin only after unlock (BR-06)")
    address: str | None
    lat: float | None
    lng: float | None
    has_pano: bool = Field(
        default=False, description="A 360° photo exists; viewable after unlock (GET .../pano)"
    )


class PanoBody(BaseModel):
    media_id: uuid.UUID = Field(description="From POST /v1/media/upload-url with purpose job_360")


class PanoOut(BaseModel):
    url: str
    expires_in_seconds: int


class ApplyBody(BaseModel):
    note: str | None = Field(default=None, max_length=300)


class CancelBody(BaseModel):
    reason: str = Field(default="client_cancelled", max_length=60)


class NoShowBody(BaseModel):
    application_id: uuid.UUID


class ApplicationOut(BaseModel):
    application_id: uuid.UUID
    job_id: uuid.UUID
    freelancer_id: uuid.UUID
    status: str


class JobStatusOut(BaseModel):
    job_id: uuid.UUID
    status: str
    filled_slots: int
    slots: int


class ApplicantOut(BaseModel):
    application_id: uuid.UUID
    freelancer_id: uuid.UUID
    status: str
    note: str | None
    applied_at: datetime
    display_name: str | None
    id_verified: bool
    police_cleared: bool
    rating_avg: float | None
    jobs_done: int


class MyJobOut(BaseModel):
    job_id: uuid.UUID
    title: str
    status: str
    urgency: str
    slots: int
    filled_slots: int
    interested: int
    starts_at: datetime
    # Added 11 Dec 2026 (UI redesign U2), so the client's home can show what needs a decision.
    area_label: str = Field("", description="Public area name, never the address (BR-06)")
    pending: int = Field(0, description="Applications waiting for accept / decline")
    unlocked: int = Field(0, description="Applicants whose contact was unlocked")


class MyApplicationOut(BaseModel):
    application_id: uuid.UUID
    status: str
    job_id: uuid.UUID
    job_title: str
    job_status: str
    area_label: str
    starts_at: datetime
    applied_at: datetime


def _app_out(app: Application) -> ApplicationOut:
    return ApplicationOut(
        application_id=app.id,
        job_id=app.job_id,
        freelancer_id=app.freelancer_id,
        status=app.status.value,
    )


def _job_status(job: Job) -> JobStatusOut:
    return JobStatusOut(
        job_id=job.id, status=job.status.value, filled_slots=job.filled_slots, slots=job.slots
    )


def _feed_item(f: FeedItem) -> FeedItemOut:
    return FeedItemOut(
        job_id=f.job_id,
        title=f.title,
        category=f.category,
        pay_paise=f.pay_paise,
        pay_unit=f.pay_unit,
        pay_note=f.pay_note,
        area_label=f.area_label,
        urgency=f.urgency,
        starts_at=f.starts_at,
        ends_at=f.ends_at,
        slots=f.slots,
        filled_slots=f.filled_slots,
        interested=f.applications_count,
        distance_km=f.distance_km,
        client_name=f.client_name,
        client_verified=f.client_verified,
        client_rating=f.client_rating,
        client_id=f.client_id,
    )


def _detail(d: JobDetail, viewer: uuid.UUID) -> JobDetailOut:
    return JobDetailOut(
        job_id=d.job_id,
        title=d.title,
        description=d.description,
        category=d.category,
        pay_paise=d.pay_paise,
        pay_unit=d.pay_unit,
        pay_note=d.pay_note,
        area_label=d.area_label,
        urgency=d.urgency,
        status=d.status,
        starts_at=d.starts_at,
        ends_at=d.ends_at,
        slots=d.slots,
        filled_slots=d.filled_slots,
        interested=d.applications_count,
        client_id=d.client_id,
        client_name=d.client_name,
        client_verified=d.client_verified,
        client_rating=d.client_rating,
        is_mine=d.client_id == viewer,
        my_application_id=d.my_application_id,
        my_application_status=d.my_application_status,
        address_revealed=d.address_revealed,
        address=d.address,
        lat=d.lat,
        lng=d.lng,
        has_pano=d.has_pano,
    )


def _applicant(a: Applicant) -> ApplicantOut:
    return ApplicantOut(
        application_id=a.application_id,
        freelancer_id=a.freelancer_id,
        status=a.status,
        note=a.note,
        applied_at=a.applied_at,
        display_name=a.display_name,
        id_verified=a.id_verified,
        police_cleared=a.police_cleared,
        rating_avg=a.rating_avg,
        jobs_done=a.jobs_done,
    )


def _my_job(m: MyJob) -> MyJobOut:
    return MyJobOut(
        job_id=m.job_id,
        title=m.title,
        status=m.status,
        urgency=m.urgency,
        slots=m.slots,
        filled_slots=m.filled_slots,
        interested=m.applications_count,
        starts_at=m.starts_at,
        area_label=m.area_label,
        pending=m.pending_count,
        unlocked=m.unlocked_count,
    )


def _my_app(m: MyApplication) -> MyApplicationOut:
    return MyApplicationOut(
        application_id=m.application_id,
        status=m.status,
        job_id=m.job_id,
        job_title=m.job_title,
        job_status=m.job_status,
        area_label=m.area_label,
        starts_at=m.starts_at,
        applied_at=m.applied_at,
    )


# ---------------------------------------------------------------- feed + details
@router.get("/jobs", response_model=FeedOut)
def list_nearby_jobs(
    user_id: CurrentUser,
    jobs: Jobs,
    lat: Annotated[float, Query(ge=-90, le=90)] = BENGALURU[0],
    lng: Annotated[float, Query(ge=-180, le=180)] = BENGALURU[1],
    radius_km: Annotated[float, Query(ge=1.0, le=50.0)] = 10.0,
    category: Annotated[str | None, Query(pattern=r"^[a-z_]{2,32}$")] = None,
    q: Annotated[str | None, Query(max_length=80)] = None,
    cursor: str | None = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
) -> FeedOut:
    """Nearby open jobs as tickets: URGENT, then TODAY, then nearest. Area only, no address.

    ``q`` searches the title, description, area and category name; every word must match.
    """
    page = jobs.read.nearby_feed(
        GeoPoint(lat, lng),
        radius_km,
        category,
        limit,
        cursor,
        hidden=jobs.hidden(user_id),
        search=q,
    )
    return FeedOut(
        items=[_feed_item(i) for i in page.items], next_cursor=page.next_cursor, radius_km=radius_km
    )


@router.get("/jobs/{job_id}", response_model=JobDetailOut)
def get_job_detail(job_id: uuid.UUID, user_id: CurrentUser, jobs: Jobs) -> JobDetailOut:
    return _detail(jobs.read.job_detail(job_id, user_id), user_id)


# ---------------------------------------------------------------- client side
@router.post("/jobs", status_code=201, response_model=JobCreated)
def post_job(
    body: PostJobBody,
    user_id: CurrentUser,
    jobs: Jobs,
    idempotency_key: Annotated[str | None, Header(min_length=8, max_length=80)] = None,
) -> JobCreated:
    """Requires a verified client (BR-01). Nearby freelancers are alerted asynchronously.

    Send an ``Idempotency-Key`` (one per "Post" tap): a retry with the same key and body gets
    the same gig back, never a second gig or a second alert. Same key, different body:
    ``422 IDEMPOTENCY_KEY_REUSED``. Keys are kept 24 hours."""
    job = jobs.post_job()(
        PostJobCmd(
            client_id=user_id,
            category=body.category_code,
            city_code=body.city_code,
            title=body.title,
            pay=Money(body.pay_amount_paise),
            slots=body.slots,
            starts_at=body.starts_at,
            ends_at=body.ends_at,
            area_label=body.area_label,
            urgency=body.urgency,
            pay_unit=body.pay_unit,
            description=body.description,
            location=GeoPoint(body.lat, body.lng),
            address=body.address,
            pay_note=body.pay_note,
            idempotency_key=idempotency_key,
        )
    )
    return JobCreated(
        job_id=job.id, status=job.status.value, urgency=job.urgency.value, slots=job.slots
    )


@router.get("/jobs/{job_id}/applications", response_model=list[ApplicantOut])
def list_job_applicants(job_id: uuid.UUID, user_id: CurrentUser, jobs: Jobs) -> list[ApplicantOut]:
    """The client's applicant list: badges, rating, jobs done. Never a phone number.
    Hides anyone blocked either way (F4.2)."""
    return [
        _applicant(a) for a in jobs.read.applicants(job_id, user_id, hidden=jobs.hidden(user_id))
    ]


@router.post("/applications/{application_id}/accept", response_model=ApplicationOut)
def accept_application(
    application_id: uuid.UUID, user_id: CurrentUser, jobs: Jobs
) -> ApplicationOut:
    """Reserves a slot. The job row is locked, so the last slot can't be given out twice."""
    return _app_out(jobs.accept()(ApplicationCmd(application_id, user_id)))


@router.post("/applications/{application_id}/decline", response_model=ApplicationOut)
def decline_application(
    application_id: uuid.UUID, user_id: CurrentUser, jobs: Jobs
) -> ApplicationOut:
    return _app_out(jobs.decline()(ApplicationCmd(application_id, user_id)))


@router.post("/jobs/{job_id}/cancel", response_model=JobStatusOut)
def cancel_job(
    job_id: uuid.UUID, body: CancelBody, user_id: CurrentUser, jobs: Jobs
) -> JobStatusOut:
    return _job_status(jobs.cancel()(job_id, user_id, body.reason))


@router.post("/jobs/{job_id}/complete", response_model=JobStatusOut)
def complete_job(job_id: uuid.UUID, user_id: CurrentUser, jobs: Jobs) -> JobStatusOut:
    return _job_status(jobs.complete()(job_id, user_id))


@router.post("/jobs/{job_id}/no-show", response_model=JobStatusOut)
def record_no_show(
    job_id: uuid.UUID, body: NoShowBody, user_id: CurrentUser, jobs: Jobs
) -> JobStatusOut:
    """BR-14: only after start time + 30 minutes."""
    return _job_status(jobs.no_show()(job_id, body.application_id, user_id))


@router.get("/me/jobs", response_model=list[MyJobOut])
def my_posted_jobs(user_id: CurrentUser, jobs: Jobs) -> list[MyJobOut]:
    return [_my_job(m) for m in jobs.read.my_jobs(user_id)]


# ---------------------------------------------------------------- freelancer side
@router.post("/jobs/{job_id}/applications", status_code=201, response_model=ApplicationOut)
def apply_to_job(
    job_id: uuid.UUID, body: ApplyBody, user_id: CurrentUser, jobs: Jobs
) -> ApplicationOut:
    """'I'm interested'. Gate: not suspended, KYC verified, police clearance if the category
    needs it (BR-02, BR-03). One application per job (BR-04)."""
    return _app_out(jobs.apply()(ApplyToJobCmd(job_id, user_id, body.note)))


@router.post("/applications/{application_id}/withdraw", response_model=ApplicationOut)
def withdraw_application(
    application_id: uuid.UUID, user_id: CurrentUser, jobs: Jobs
) -> ApplicationOut:
    return _app_out(jobs.withdraw()(ApplicationCmd(application_id, user_id)))


@router.get("/me/applications", response_model=list[MyApplicationOut])
def my_applications(user_id: CurrentUser, jobs: Jobs) -> list[MyApplicationOut]:
    """Applications tracker: pending -> accepted -> unlocked -> completed."""
    return [_my_app(m) for m in jobs.read.my_applications(user_id)]


# ---------------------------------------------------------------- 360° photo (Phase 3d)
@router.put("/jobs/{job_id}/pano", status_code=204)
def attach_pano(job_id: uuid.UUID, body: PanoBody, user_id: CurrentUser, jobs: Jobs) -> None:
    """Client only: attach your own ``job_360`` upload (replaces any earlier photo)."""
    jobs.pano().attach(job_id, user_id, body.media_id)


@router.delete("/jobs/{job_id}/pano", status_code=204)
def remove_pano(job_id: uuid.UUID, user_id: CurrentUser, jobs: Jobs) -> None:
    jobs.pano().remove(job_id, user_id)


@router.get("/jobs/{job_id}/pano", response_model=PanoOut)
def view_pano(job_id: uuid.UUID, user_id: CurrentUser, jobs: Jobs) -> PanoOut:
    """A 5-minute signed URL: the client, or a freelancer whose contact is unlocked (BR-06).
    Anyone else: 403 PANO_LOCKED."""
    p = jobs.pano().read(job_id, user_id)
    return PanoOut(url=p.url, expires_in_seconds=p.expires_in_seconds)
