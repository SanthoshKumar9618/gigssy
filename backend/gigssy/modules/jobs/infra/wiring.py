"""Composition root for Jobs (doc 5, DIP). A fresh unit of work per request (thread safety)."""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime
from typing import TYPE_CHECKING

from gigssy.modules.jobs import ApplicationFactsDTO, JobFactsDTO
from gigssy.modules.jobs.application.address_access import AddressLocked, SeeAddress
from gigssy.modules.jobs.application.pano import JobPano, MediaPort
from gigssy.modules.jobs.application.use_cases import (
    AcceptByApplication,
    AddressCipher,
    AnnounceDueJobs,
    ApplicantDirectory,
    ApplyToJob,
    CancelJob,
    CloseForDeletedClient,
    CompleteForgottenJobs,
    CompleteJob,
    DeclineApplicant,
    EditJob,
    ExpireDueJobs,
    MarkArrived,
    MarkUnlocked,
    PostJob,
    RecordNoShow,
    StaffCancelJob,
    StaffCorrectJob,
    WithdrawApplication,
    default_apply_rules,
)
from gigssy.modules.jobs.domain.models import GigFilter, StartsWhen, start_window
from gigssy.modules.jobs.infra.calendar import CalendarMonth, SqlCalendar
from gigssy.modules.jobs.infra.drafts import SqlDrafts
from gigssy.modules.jobs.infra.earnings import Earnings, SqlEarnings
from gigssy.modules.jobs.infra.favourites import Favourite, FiveStars, SqlFavourites
from gigssy.modules.jobs.infra.hired import RemindHired
from gigssy.modules.jobs.infra.postgres import (
    JobDetail,
    RatingFacts,
    SqlAddressViews,
    SqlCategoryRules,
    SqlDueJobFinder,
    SqlForgottenJobFinder,
    SqlHeldJobFinder,
    SqlJobsAdminReadModel,
    SqlJobsReadModel,
    SqlJobsUoW,
    application_facts,
    apply_boost,
    completed_gigs,
    finished_gigs_any_role,
    gig_labels,
    gig_people,
    job_facts,
    pano_access,
    rating_facts,
    set_pano,
)
from gigssy.modules.jobs.infra.saved import RemindSaved, SqlSavedJobs
from gigssy.modules.jobs.infra.stats import RatingsReceived, SqlStats
from gigssy.shared.cities import SqlCities
from gigssy.shared.crypto import AesGcmCipher
from gigssy.shared.kernel import Clock, DomainEvent, GeoPoint, SystemClock
from gigssy.shared.months import month

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

    from gigssy.config import Settings


@dataclass
class JobsServices:
    session_factory: sessionmaker[Session]
    directory: ApplicantDirectory
    cipher: AddressCipher
    media: MediaPort | None = None  # Media's gateway, for the 360° photo (composition root)
    clock: Clock = field(default_factory=SystemClock)
    # Safety's answer (composition root): people blocked either way disappear from the feed
    # and from applicant lists (F4.2). None = nobody hidden (tests without Safety).
    hidden_from: Callable[[uuid.UUID], frozenset[uuid.UUID]] | None = None
    # M6a: gigs posted from this moment show ID-verified workers the address before an unlock.
    address_visible_from: datetime | None = None
    police_checks: bool = True  # POLICE_CHECKS_ENABLED
    # Reviews' answer (composition root): whom this client rated 5 stars (6.8). None = nobody.
    five_stars: FiveStars | None = None
    is_rated: Callable[[uuid.UUID], bool] | None = None  # Reviews' answer too (A6)
    # Payments' answer (composition root): does this person have an active plan? None = free.
    may_apply: Callable[[uuid.UUID], bool] | None = None
    # For "your performance" (6.9): Reviews, Safety and Notifications answer.
    ratings_received: RatingsReceived | None = None
    no_show_count: Callable[[uuid.UUID], int] | None = None
    free_today: Callable[[list[uuid.UUID]], set[uuid.UUID]] | None = None

    def stats(self) -> SqlStats:
        return SqlStats(self.session_factory, self.ratings_received, self.no_show_count)

    def favourites(self, client_id: uuid.UUID) -> list[Favourite]:
        if self.five_stars is None:
            return []
        found = SqlFavourites(self.session_factory, self.five_stars)
        return found.of(client_id, self.hidden(client_id))

    def hidden(self, user_id: uuid.UUID) -> frozenset[uuid.UUID]:
        return self.hidden_from(user_id) if self.hidden_from else frozenset()

    def wanted(
        self,
        categories: tuple[str, ...] | None,
        search: str | None,
        starts: StartsWhen | None,
        min_pay_paise: int | None,
    ) -> GigFilter:
        """The filters of the list and the map, with "today" worked out from the clock."""
        since, before = start_window(starts, self.clock.now())
        return GigFilter(categories, search, since, before, min_pay_paise)

    def __post_init__(self) -> None:
        self.rules = SqlCategoryRules(self.session_factory, police_checks=self.police_checks)
        self.read = SqlJobsReadModel(self.session_factory, self.cipher)
        self.admin_read = SqlJobsAdminReadModel(self.session_factory)
        self.drafts = SqlDrafts(self.session_factory, self.cipher)
        self.saved = SqlSavedJobs(self.session_factory)
        self.earnings = SqlEarnings(self.session_factory)
        self.calendar = SqlCalendar(self.session_factory)

    def _uow(self) -> SqlJobsUoW:
        return SqlJobsUoW(self.session_factory)

    def see_address(self) -> SeeAddress:
        return SeeAddress(
            self.directory,
            SqlAddressViews(self.session_factory),
            self.clock,
            self.address_visible_from,
        )

    def job_detail(self, job_id: uuid.UUID, viewer: uuid.UUID) -> JobDetail:
        return self.read.job_detail(job_id, viewer, self.see_address())

    def destination_for(self, job_id: uuid.UUID, viewer: uuid.UUID) -> GeoPoint:
        """The exact place, for a route (M6b): exactly when the gig page shows the address."""
        job = self.job_detail(job_id, viewer)
        if job.lat is None or job.lng is None:
            raise AddressLocked(f"the exact address is hidden: {job.address_hidden}")
        return GeoPoint(job.lat, job.lng)

    def post_job(self) -> PostJob:
        return PostJob(
            self._uow(),
            self.directory,
            self.cipher,
            self.rules,
            SqlCities(self.session_factory).nearest,
            lambda client: frozenset(f.user_id for f in self.favourites(client)),
            self.clock,
        )

    def apply(self) -> ApplyToJob:
        rules = default_apply_rules(self.rules)
        return ApplyToJob(self._uow(), self.directory, rules, self.clock, self.may_apply)

    def accept(self) -> AcceptByApplication:
        return AcceptByApplication(self._uow(), self.clock, self.directory)

    def decline(self) -> DeclineApplicant:
        return DeclineApplicant(self._uow(), self.clock)

    def withdraw(self) -> WithdrawApplication:
        return WithdrawApplication(self._uow(), self.clock)

    def arrive(self) -> MarkArrived:
        return MarkArrived(self._uow(), self.clock)

    def cancel(self) -> CancelJob:
        return CancelJob(self._uow(), self.clock)

    def edit(self) -> EditJob:
        return EditJob(self._uow(), self.directory, self.clock)

    def complete(self) -> CompleteJob:
        return CompleteJob(self._uow(), self.clock)

    def no_show(self) -> RecordNoShow:
        return RecordNoShow(self._uow(), self.clock)

    # -- for other modules (wired in the composition root)
    def application_facts(self, application_id: uuid.UUID) -> ApplicationFactsDTO | None:
        return application_facts(self.session_factory, application_id)

    def rating_facts(self, job_id: uuid.UUID) -> RatingFacts | None:
        return rating_facts(self.session_factory, job_id)

    def completed_gigs(self, freelancer_id: uuid.UUID) -> int:
        return completed_gigs(self.session_factory, freelancer_id)

    def finished_gigs_any_role(self, user_id: uuid.UUID) -> int:
        return finished_gigs_any_role(self.session_factory, user_id)

    def gig_labels(self, job_ids: list[uuid.UUID]) -> dict[uuid.UUID, tuple[str, str | None]]:
        """Safety's no-show list: what each gig was called and whose it was."""
        return gig_labels(self.session_factory, job_ids)

    def gig_people(self, job_id: uuid.UUID) -> tuple[uuid.UUID, frozenset[uuid.UUID]] | None:
        """Safety's cases: who may open one about this gig."""
        return gig_people(self.session_factory, job_id)

    def job_facts(self, job_id: uuid.UUID) -> JobFactsDTO | None:
        """Payments' boost checks (BR-18), answered by Jobs (customer-supplier, doc 6)."""
        return job_facts(self.session_factory, job_id)

    def on_job_boosted(self, event: DomainEvent) -> None:
        """JobBoosted (Payments) -> URGENT stamp / boost window, then JobPromoted."""
        p = event.payload
        apply_boost(
            self.session_factory,
            event.event_id,
            uuid.UUID(str(p["job_id"])),
            str(p["tier"]),
            datetime.fromisoformat(str(p["ends_at"])),
        )

    def on_contact_unlocked(self, event: DomainEvent) -> None:
        MarkUnlocked(self._uow(), self.clock)(event)

    def pano(self) -> JobPano:
        assert self.media is not None, "build_jobs(..., media=...) wires the 360° photo"
        return JobPano(
            lambda job, viewer: pano_access(self.session_factory, job, viewer),
            lambda job, media_id: set_pano(self.session_factory, job, media_id),
            self.media,
            lambda viewer: self.directory.profile_for(viewer, viewer).suspended,
        )

    def staff_cancel(self) -> StaffCancelJob:
        return StaffCancelJob(self._uow())

    def staff_correct(self) -> StaffCorrectJob:
        return StaffCorrectJob(self._uow(), self.clock, self.is_rated)

    def expire_due(self) -> ExpireDueJobs:
        """BR-17 sweep, run by the worker every 5 minutes."""
        return ExpireDueJobs(self._uow, SqlDueJobFinder(self.session_factory), self.clock)

    def complete_forgotten(self) -> CompleteForgottenJobs:
        """Run by the worker every 15 minutes."""
        return CompleteForgottenJobs(
            self._uow, SqlForgottenJobFinder(self.session_factory), self.clock
        )

    def announce_due(self) -> AnnounceDueJobs:
        """Run by the worker every minute."""
        return AnnounceDueJobs(self._uow, SqlHeldJobFinder(self.session_factory), self.clock)

    def earned(self, user_id: uuid.UUID, label: str | None) -> Earnings:
        return self.earnings.of(user_id, month(label, self.clock.now()))

    def calendar_month(self, user_id: uuid.UUID, label: str | None) -> CalendarMonth:
        return self.calendar.of(user_id, month(label, self.clock.now()), self.hidden(user_id))

    def remind_saved(self) -> int:
        """Run by the worker every 5 minutes."""
        return RemindSaved(self.session_factory, self.hidden)(self.clock.now())

    def remind_hired(self) -> int:
        """Run by the worker every 5 minutes."""
        return RemindHired(self.session_factory)(self.clock.now())

    # -- DPDP (Phase 4d): erase / export this user's Jobs data
    def erase_user(self, user_id: uuid.UUID) -> None:
        """Their open jobs are cancelled (JobCancelled -> refunds for anyone who paid), or marked
        done when people were hired and the time is over; their
        open applications withdrawn, and the street address on every job they posted erased.
        Re-running is harmless: closed jobs and applications are skipped."""
        from sqlalchemy import text

        from gigssy.modules.jobs.application.use_cases import ApplicationCmd

        with self.session_factory() as s:
            jobs = (
                s.execute(
                    text(
                        "SELECT id FROM jobs.jobs WHERE client_id = :u "
                        "AND status IN ('open','filled','in_progress')"
                    ),
                    {"u": user_id},
                )
                .scalars()
                .all()
            )
            apps = (
                s.execute(
                    text(
                        "SELECT id FROM jobs.applications WHERE freelancer_id = :u "
                        "AND status IN ('pending','accepted','unlocked')"
                    ),
                    {"u": user_id},
                )
                .scalars()
                .all()
            )
        for job_id in jobs:
            CloseForDeletedClient(self._uow(), self.clock)(job_id)
        for app_id in apps:
            self.withdraw()(ApplicationCmd(app_id, user_id))
        self.drafts.erase(user_id)
        self.saved.erase(user_id)
        self.stats().remove_goal(user_id)
        with self.session_factory.begin() as s:
            s.execute(
                text("UPDATE jobs.jobs SET address_enc = :enc WHERE client_id = :u"),
                {"enc": self.cipher.encrypt("[erased: account deleted]"), "u": user_id},
            )
            s.execute(
                text(
                    "DELETE FROM jobs.invites WHERE worker_id = :u "
                    "OR job_id IN (SELECT id FROM jobs.jobs WHERE client_id = :u)"
                ),
                {"u": user_id},
            )

    def export_for(self, user_id: uuid.UUID) -> dict[str, object]:
        from sqlalchemy import text

        with self.session_factory() as s:
            posted = [
                dict(r)
                for r in s.execute(
                    text(
                        "SELECT id, title, category_code, status, starts_at, area_label, "
                        "address_enc, created_at FROM jobs.jobs WHERE client_id = :u "
                        "ORDER BY created_at"
                    ),
                    {"u": user_id},
                ).mappings()
            ]
            applied = [
                dict(r)
                for r in s.execute(
                    text(
                        "SELECT a.id, a.job_id, j.title, a.status, a.note, a.created_at, "
                        "a.arrived_at, a.pay_received_at "
                        "FROM jobs.applications a JOIN jobs.jobs j ON j.id = a.job_id "
                        "WHERE a.freelancer_id = :u ORDER BY a.created_at"
                    ),
                    {"u": user_id},
                ).mappings()
            ]
            invited = [
                dict(r)
                for r in s.execute(
                    text(
                        "SELECT i.job_id, j.title, i.created_at FROM jobs.invites i "
                        "JOIN jobs.jobs j ON j.id = i.job_id "
                        "WHERE i.worker_id = :u ORDER BY i.created_at"
                    ),
                    {"u": user_id},
                ).mappings()
            ]
        for p in posted:  # their own address, decrypted for them
            enc = p.pop("address_enc")
            p["address"] = self.cipher.decrypt(bytes(enc)) if enc else None
        drafts = [
            {"id": d.id, "updated_at": d.updated_at, **d.form} for d in self.drafts.mine(user_id)
        ]
        saved = [
            {"job_id": v.job_id, "title": v.title, "saved_at": v.saved_at}
            for v in self.saved.mine(user_id, frozenset())
        ]
        return {
            "jobs_posted": posted,
            "applications": applied,
            "gig_drafts": drafts,
            "saved_gigs": saved,
            "invited_to": invited,
            "monthly_goal_paise": self.stats().goal(user_id),
        }


def build_jobs(
    settings: Settings,
    session_factory: sessionmaker[Session],
    directory: ApplicantDirectory,
    media: MediaPort | None = None,
) -> JobsServices:
    """``directory`` (KYC/police/suspended/blocked flags) is assembled by the app's
    composition root from Identity (and, in Phase 4, Safety)."""
    return JobsServices(
        session_factory=session_factory,
        directory=directory,
        cipher=AesGcmCipher(settings.pii_key_b64, purpose="job_address"),
        media=media,
        address_visible_from=settings.address_visible_from,
        police_checks=settings.police_checks_enabled,
    )
