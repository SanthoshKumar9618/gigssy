"""Jobs FastAPI endpoints (doc 3 API surface): post, nearby feed, apply, accept and close out.

Thin routers (doc 2): validate shape, call one use case or one read query, map to a response.
"""

from __future__ import annotations

import uuid
from dataclasses import asdict
from datetime import date, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, Query, Request
from pydantic import AwareDatetime, BaseModel, Field

from gigssy.modules.jobs.application.address_access import HiddenBecause
from gigssy.modules.jobs.application.use_cases import ApplicationCmd, ApplyToJobCmd, PostJobCmd
from gigssy.modules.jobs.domain.models import (
    MAX_INVITES,
    Application,
    Job,
    JobEdit,
    PayUnit,
    StartsWhen,
    Urgency,
)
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
from gigssy.shared.months import MONTH_PATTERN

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
    draft_id: uuid.UUID | None = Field(None, description="The draft it came from; it is deleted")
    invite: list[uuid.UUID] = Field(
        default_factory=list,
        max_length=MAX_INVITES,
        description="From GET /v1/me/favourite-workers: they hear about it 30 minutes before "
        "everybody else, or at the same time when it starts within the hour",
    )


class EditJobBody(BaseModel):
    """Leave out what stays the same."""

    title: str | None = Field(None, min_length=5, max_length=120)
    description: str | None = Field(None, min_length=10, max_length=2000)
    pay_amount_paise: int | None = Field(None, ge=5000, le=10_000_000)
    slots: int | None = Field(None, ge=1, le=20)
    starts_at: AwareDatetime | None = None
    ends_at: AwareDatetime | None = None


class DraftForm(BaseModel):
    """The post form as far as it is filled in. Checked only when the gig is posted."""

    category_code: str | None = Field(None, max_length=32)
    title: str = Field("", max_length=120)
    description: str = Field("", max_length=2000)
    pay: str = Field("", max_length=12, description="Rupees, as typed")
    pay_unit: PayUnit = PayUnit.FIXED
    pay_note: str = Field("", max_length=80)
    slots: int = Field(1, ge=1, le=20)
    day: date | None = Field(None, description="A calendar day, never 'tomorrow'")
    start_time: str = Field("", max_length=5, description="HH:MM in India, or empty")
    hours: str = Field("", max_length=5)
    lat: float | None = Field(None, ge=-90, le=90)
    lng: float | None = Field(None, ge=-180, le=180)
    area_label: str = Field("", max_length=60)
    address: str = Field("", max_length=300, description="Encrypted at rest")
    map_address: str = Field("", max_length=300)
    invite: list[uuid.UUID] = Field(default_factory=list, max_length=MAX_INVITES)


class DraftBody(BaseModel):
    step: int = Field(..., ge=1, le=3, description="The page of the form it was saved on")
    form: DraftForm


class DraftOut(DraftBody):
    draft_id: uuid.UUID
    updated_at: datetime = Field(description="Deleted 30 days after this")


class DraftSaved(BaseModel):
    draft_id: uuid.UUID
    updated_at: datetime


class JobCreated(BaseModel):
    job_id: uuid.UUID
    status: str
    urgency: str
    slots: int
    invited: int = Field(0, description="How many people were invited; others were left out")
    public_from: datetime | None = Field(
        None, description="Only the invited see it before this; null = public now (6.8)"
    )


class FavouriteOut(BaseModel):
    user_id: uuid.UUID
    display_name: str
    rating_avg: float | None
    gigs_with_me: int = Field(description="Gigs they finished for me")
    last_gig_at: datetime
    available_today: bool = Field(default=False, description="They said so for today (6.9)")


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


class SavedJobOut(BaseModel):
    job_id: uuid.UUID
    title: str
    category: str
    pay_paise: int
    pay_unit: str
    area_label: str
    status: str = Field(description="Not open: leaves the list a day after it closed")
    starts_at: datetime
    saved_at: datetime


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
    can_edit: bool = Field(description="Your own gig, nobody accepted yet and not started (6.4)")
    my_application_id: uuid.UUID | None
    my_application_status: str | None
    address_revealed: bool = Field(
        description="The contact is unlocked, or it is your own gig (BR-06); false while you "
        "are suspended. Not whether the "
        "address is shown: that is address_visible"
    )
    address_visible: bool = Field(
        description="address, lat and lng are filled. Also before an unlock, for ID-verified "
        "workers while the gig is open and for the hired one until it is finished, on gigs "
        "posted since /v1/meta address_visible_from"
    )
    address_hidden_because: HiddenBecause | None
    address: str | None
    lat: float | None
    lng: float | None
    has_pano: bool = Field(
        default=False, description="A 360° photo exists; viewable after unlock (GET .../pano)"
    )
    saved: bool = Field(default=False, description="In your saved gigs (6.5)")
    my_accepted_at: datetime | None = None
    my_unlocked_at: datetime | None = None
    my_arrived_at: datetime | None = Field(default=None, description="When you said so (6.7)")
    invited: bool = Field(default=False, description="The client invited you (6.8)")
    public_from: datetime | None = Field(
        default=None, description="In the future: only the invited can see it until then"
    )
    hidden: bool = Field(False, description="Staff are checking it: nobody new finds it (A6)")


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
    arrived_at: datetime | None = Field(
        default=None, description="When the worker said they were there; not a position (6.7)"
    )
    category_gigs: int = Field(0, description="Finished gigs in this gig's category (6.8)")
    gigs_with_me: int = Field(0, description="Finished gigs for this client (6.8)")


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
    public_from: datetime | None = Field(None, description="Only the invited see it before (6.8)")
    hidden: bool = Field(False, description="Staff are checking it: nobody new finds it (A6)")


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


def _detail(d: JobDetail, viewer: uuid.UUID, now: datetime, saved: bool) -> JobDetailOut:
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
        can_edit=d.client_id == viewer
        and d.status == "open"
        and d.filled_slots == 0
        and d.starts_at > now,
        my_application_id=d.my_application_id,
        my_application_status=d.my_application_status,
        address_revealed=d.address_revealed,
        address_visible=d.address_hidden is None,
        address_hidden_because=d.address_hidden,
        address=d.address,
        lat=d.lat,
        lng=d.lng,
        has_pano=d.has_pano,
        saved=saved,
        my_accepted_at=d.my_accepted_at,
        my_unlocked_at=d.my_unlocked_at,
        my_arrived_at=d.my_arrived_at,
        invited=d.invited,
        public_from=d.public_from,
        hidden=d.hidden,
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
        arrived_at=a.arrived_at,
        category_gigs=a.category_gigs,
        gigs_with_me=a.gigs_with_me,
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
        public_from=m.public_from,
        hidden=m.hidden,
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
    category: Annotated[
        str | None,
        Query(
            pattern=r"^[a-z_]{2,32}(,[a-z_]{2,32}){0,39}$",
            description="One or more category codes, separated by commas",
        ),
    ] = None,
    q: Annotated[str | None, Query(max_length=80)] = None,
    starts: Annotated[
        StartsWhen | None, Query(description="soon = within 2 hours; days are days in India")
    ] = None,
    min_pay_paise: Annotated[
        int | None,
        Query(ge=0, le=100_000_000, description="For the gig: hourly pay counts all its hours"),
    ] = None,
    cursor: str | None = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
) -> FeedOut:
    """Nearby open jobs as tickets: URGENT, then TODAY, then nearest. Area only, no address.

    ``q`` searches the title, description, area and category name; every word must match.
    """
    page = jobs.read.nearby_feed(
        GeoPoint(lat, lng),
        radius_km,
        jobs.wanted(tuple(category.split(",")) if category else None, q, starts, min_pay_paise),
        limit,
        cursor,
        hidden=jobs.hidden(user_id),
    )
    return FeedOut(
        items=[_feed_item(i) for i in page.items], next_cursor=page.next_cursor, radius_km=radius_km
    )


@router.get("/jobs/{job_id}", response_model=JobDetailOut)
def get_job_detail(job_id: uuid.UUID, user_id: CurrentUser, jobs: Jobs) -> JobDetailOut:
    d = jobs.job_detail(job_id, user_id)
    return _detail(d, user_id, jobs.clock.now(), jobs.saved.has(user_id, job_id))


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
            draft_id=body.draft_id,
            invite=tuple(body.invite),
        )
    )
    return JobCreated(
        job_id=job.id,
        status=job.status.value,
        urgency=job.urgency.value,
        slots=job.slots,
        invited=len(job.invited),
        public_from=job.public_from,
    )


@router.get("/me/favourite-workers", response_model=list[FavouriteOut])
def my_favourites(user_id: CurrentUser, jobs: Jobs) -> list[FavouriteOut]:
    """People who finished a gig for me and whose newest rating from me is 5 stars."""
    found = jobs.favourites(user_id)
    free = jobs.free_today([f.user_id for f in found]) if jobs.free_today and found else set()
    return [FavouriteOut(**f.__dict__, available_today=f.user_id in free) for f in found]


@router.patch("/jobs/{job_id}", response_model=JobStatusOut)
def edit_job(
    job_id: uuid.UUID, body: EditJobBody, user_id: CurrentUser, jobs: Jobs
) -> JobStatusOut:
    """Your own open gig, until you accept someone (then ``409 GIG_LOCKED``). People waiting for
    an answer are told when the pay or the time changes. Sending the same again changes nothing."""
    change = JobEdit(
        title=body.title,
        description=body.description,
        pay=Money(body.pay_amount_paise) if body.pay_amount_paise is not None else None,
        slots=body.slots,
        starts_at=body.starts_at,
        ends_at=body.ends_at,
    )
    return _job_status(jobs.edit()(job_id, user_id, change))


# ---------------------------------------------------------------- saved gigs (6.5)
@router.get("/me/saved-jobs", response_model=list[SavedJobOut])
def my_saved_jobs(user_id: CurrentUser, jobs: Jobs) -> list[SavedJobOut]:
    """Open gigs first, newest first. A closed one stays a day, then leaves the list."""
    return [
        SavedJobOut(
            job_id=v.job_id,
            title=v.title,
            category=v.category,
            pay_paise=v.pay_paise,
            pay_unit=v.pay_unit,
            area_label=v.area_label,
            status=v.status,
            starts_at=v.starts_at,
            saved_at=v.saved_at,
        )
        for v in jobs.saved.mine(user_id, jobs.hidden(user_id))
    ]


@router.put("/me/saved-jobs/{job_id}", status_code=204)
def save_job(job_id: uuid.UUID, user_id: CurrentUser, jobs: Jobs) -> None:
    """Again = no change. ``409 JOB_NOT_OPEN``; ``409 SAVED_FULL`` at 100."""
    jobs.saved.save(user_id, job_id)


@router.delete("/me/saved-jobs/{job_id}", status_code=204)
def unsave_job(job_id: uuid.UUID, user_id: CurrentUser, jobs: Jobs) -> None:
    jobs.saved.remove(user_id, job_id)


# ---------------------------------------------------------------- earnings (6.6)
class EarnedGigOut(BaseModel):
    application_id: uuid.UUID
    job_id: uuid.UUID
    title: str
    category: str
    client_name: str | None
    pay_paise: int = Field(description="Agreed pay for the whole gig (hourly pay x its hours)")
    completed_at: datetime
    received_at: datetime | None = Field(description="When the worker ticked it; null = to collect")


class EarningsOut(BaseModel):
    month: str = Field(description="YYYY-MM, a month in India")
    first_month: str | None = Field(description="Month of the first finished gig, if any")
    items: list[EarnedGigOut] = Field(description="Gigs finished in this month, newest first")
    earned_paise: int
    received_paise: int
    to_collect_paise: int
    to_collect_before_paise: int = Field(description="Still to collect from earlier months")


@router.get("/me/earnings", response_model=EarningsOut)
def my_earnings(
    user_id: CurrentUser,
    jobs: Jobs,
    month: Annotated[
        str | None, Query(pattern=MONTH_PATTERN, description="YYYY-MM; leave out for this month")
    ] = None,
) -> EarningsOut:
    """Pay for gigs I finished as a worker. The client pays me directly, so "received" is only
    what I ticked myself."""
    e = jobs.earned(user_id, month)
    return EarningsOut(**{**e.__dict__, "items": [EarnedGigOut(**i.__dict__) for i in e.items]})


@router.put("/me/earnings/{application_id}/received", status_code=204)
def mark_pay_received(application_id: uuid.UUID, user_id: CurrentUser, jobs: Jobs) -> None:
    """Again = no change. ``409 GIG_NOT_FINISHED`` before the client marks the gig done."""
    jobs.earnings.set_received(user_id, application_id, received=True)


@router.delete("/me/earnings/{application_id}/received", status_code=204)
def unmark_pay_received(application_id: uuid.UUID, user_id: CurrentUser, jobs: Jobs) -> None:
    jobs.earnings.set_received(user_id, application_id, received=False)


# ---------------------------------------------------------------- calendar
class CalendarGigOut(BaseModel):
    kind: Literal["work", "posted", "saved"]
    job_id: uuid.UUID
    title: str
    category: str
    area_label: str
    job_status: str
    application_status: str | None = Field(description="Mine, for kind = work")
    starts_at: datetime = Field(description="The gig stands on this day in India")
    ends_at: datetime
    pay_paise: int = Field(description="Agreed pay for the whole gig (hourly pay x its hours)")


class CalendarOut(BaseModel):
    month: str = Field(description="YYYY-MM, a month in India")
    first_month: str | None = Field(description="Month of my first gig, if any")
    items: list[CalendarGigOut] = Field(description="Earliest first")


@router.get("/me/calendar", response_model=CalendarOut)
def my_calendar(
    user_id: CurrentUser,
    jobs: Jobs,
    month: Annotated[
        str | None, Query(pattern=MONTH_PATTERN, description="YYYY-MM; leave out for this month")
    ] = None,
) -> CalendarOut:
    """Gigs I work on, posted or saved that start in this month. Only for me. An application that
    was declined or withdrawn is left out; so is a saved gig that closed."""
    return CalendarOut(**asdict(jobs.calendar_month(user_id, month)))


# ---------------------------------------------------------------- your performance, goal (6.9)
class WorkWeekOut(BaseModel):
    starts_on: date = Field(description="A Monday")
    earned_paise: int


class WorkStatsOut(BaseModel):
    month: str = Field(description="This month in India, YYYY-MM")
    earned_paise: int = Field(description="Agreed pay of the gigs finished this month")
    earned_before_paise: int = Field(description="Last month, up to the same day and time")
    goal_paise: int | None
    last_gig_title: str | None
    last_gig_paise: int | None
    weeks: list[WorkWeekOut] = Field(description="The last 8 weeks, this one last")
    streak_weeks: int = Field(description="Weeks in a row with a finished gig")
    gigs_done: int
    gigs_this_month: int
    rating_avg: float | None = Field(description="From clients only")
    rating_count: int
    five_star_count: int
    decided: int = Field(description="Applications a client said yes or no to")
    hired: int = Field(description="Of those: yes")
    no_shows: int = Field(description="Without the ones withdrawn after a dispute")
    repeat_clients: int = Field(description="Clients I finished 2 or more gigs for")


class HiringWeekOut(BaseModel):
    starts_on: date = Field(description="A Monday")
    posted: int
    filled: int = Field(description="Of the gigs posted in this week")


class HiringStatsOut(BaseModel):
    weeks: list[HiringWeekOut] = Field(description="The last 6 weeks, this one last")
    posted: int
    filled: int = Field(description="Every place was taken at some moment")
    still_open: int
    first_applicant_minutes: int | None = Field(description="Median, posted to first application")
    fill_minutes: int | None = Field(description="Median, posted to filled")
    rehired: int = Field(description="Workers who finished 2 or more gigs for me, ever")
    rating_avg: float | None = Field(description="From workers only")
    rating_count: int


class GoalBody(BaseModel):
    monthly_paise: int = Field(ge=10_000, le=100_000_000)


@router.get("/me/stats/work", response_model=WorkStatsOut)
def my_work_stats(user_id: CurrentUser, jobs: Jobs) -> WorkStatsOut:
    """Only for me: nobody else can read these numbers."""
    return WorkStatsOut(**asdict(jobs.stats().work(user_id, jobs.clock.now())))


@router.get("/me/stats/hiring", response_model=HiringStatsOut)
def my_hiring_stats(user_id: CurrentUser, jobs: Jobs) -> HiringStatsOut:
    return HiringStatsOut(**asdict(jobs.stats().hiring(user_id, jobs.clock.now())))


@router.put("/me/goal", status_code=204)
def set_goal(body: GoalBody, user_id: CurrentUser, jobs: Jobs) -> None:
    """What I want to earn each month. It stays until I change or remove it."""
    jobs.stats().set_goal(user_id, body.monthly_paise)


@router.delete("/me/goal", status_code=204)
def remove_goal(user_id: CurrentUser, jobs: Jobs) -> None:
    jobs.stats().remove_goal(user_id)


# ---------------------------------------------------------------- drafts (6.4)
@router.get("/me/job-drafts", response_model=list[DraftOut])
def my_drafts(user_id: CurrentUser, jobs: Jobs) -> list[DraftOut]:
    """Newest first. Nobody else can see them."""
    return [
        DraftOut(
            draft_id=d.id,
            step=d.step,
            form=DraftForm.model_validate(d.form),
            updated_at=d.updated_at,
        )
        for d in jobs.drafts.mine(user_id)
    ]


@router.put("/me/job-drafts/{draft_id}", response_model=DraftSaved)
def save_draft(
    draft_id: uuid.UUID, body: DraftBody, user_id: CurrentUser, jobs: Jobs
) -> DraftSaved:
    """The app makes the id, so a retry saves the same draft. At most 10 (``DRAFTS_FULL``)."""
    form = body.form.model_dump(mode="json")
    saved = jobs.drafts.save(draft_id, user_id, body.step, form)
    return DraftSaved(draft_id=draft_id, updated_at=saved)


@router.delete("/me/job-drafts/{draft_id}", status_code=204)
def delete_draft(draft_id: uuid.UUID, user_id: CurrentUser, jobs: Jobs) -> None:
    jobs.drafts.delete(draft_id, user_id)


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
def my_posted_jobs(
    user_id: CurrentUser,
    jobs: Jobs,
    limit: Annotated[int, Query(ge=1, le=50)] = 50,
    after: Annotated[
        uuid.UUID | None, Query(description="job_id of the last gig of the page before")
    ] = None,
) -> list[MyJobOut]:
    """Gigs still going on first, then the newest. Fewer than ``limit`` = the last page."""
    return [_my_job(m) for m in jobs.read.my_jobs(user_id, limit, after)]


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


@router.put("/applications/{application_id}/arrived", status_code=204)
def mark_arrived(application_id: uuid.UUID, user_id: CurrentUser, jobs: Jobs) -> None:
    """The worker is at the gig: the client is told, no position is sent. From 2 h before the start
    until the end (409 ARRIVAL_CLOSED), on an unlocked gig (409 NOT_ON_GIG). Safe to repeat."""
    jobs.arrive()(ApplicationCmd(application_id, user_id))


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
