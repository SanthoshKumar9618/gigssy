"""Composition root for Jobs (doc 5, DIP). A fresh unit of work per request (thread safety)."""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime
from typing import TYPE_CHECKING

from gigssy.modules.jobs import ApplicationFactsDTO, JobFactsDTO
from gigssy.modules.jobs.application.pano import JobPano, MediaPort
from gigssy.modules.jobs.application.use_cases import (
    AcceptByApplication,
    AddressCipher,
    ApplicantDirectory,
    ApplyToJob,
    CancelJob,
    CompleteJob,
    DeclineApplicant,
    ExpireDueJobs,
    MarkUnlocked,
    PostJob,
    RecordNoShow,
    StaffCancelJob,
    WithdrawApplication,
    default_apply_rules,
)
from gigssy.modules.jobs.infra.postgres import (
    RatingFacts,
    SqlCategoryRules,
    SqlDueJobFinder,
    SqlJobsAdminReadModel,
    SqlJobsReadModel,
    SqlJobsUoW,
    application_facts,
    apply_boost,
    completed_gigs,
    finished_gigs_any_role,
    job_facts,
    pano_access,
    rating_facts,
    set_pano,
)
from gigssy.shared.cities import SqlCities
from gigssy.shared.crypto import AesGcmCipher
from gigssy.shared.kernel import Clock, DomainEvent, SystemClock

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

    def hidden(self, user_id: uuid.UUID) -> frozenset[uuid.UUID]:
        return self.hidden_from(user_id) if self.hidden_from else frozenset()

    def __post_init__(self) -> None:
        self.rules = SqlCategoryRules(self.session_factory)
        self.read = SqlJobsReadModel(self.session_factory, self.cipher)
        self.admin_read = SqlJobsAdminReadModel(self.session_factory)

    def _uow(self) -> SqlJobsUoW:
        return SqlJobsUoW(self.session_factory)

    def post_job(self) -> PostJob:
        return PostJob(
            self._uow(),
            self.directory,
            self.cipher,
            self.rules,
            SqlCities(self.session_factory).nearest,
        )

    def apply(self) -> ApplyToJob:
        return ApplyToJob(self._uow(), self.directory, default_apply_rules(self.rules))

    def accept(self) -> AcceptByApplication:
        return AcceptByApplication(self._uow(), self.clock)

    def decline(self) -> DeclineApplicant:
        return DeclineApplicant(self._uow(), self.clock)

    def withdraw(self) -> WithdrawApplication:
        return WithdrawApplication(self._uow(), self.clock)

    def cancel(self) -> CancelJob:
        return CancelJob(self._uow(), self.clock)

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
        )

    def staff_cancel(self) -> StaffCancelJob:
        return StaffCancelJob(self._uow())

    def expire_due(self) -> ExpireDueJobs:
        """BR-17 sweep, run by the worker every 5 minutes."""
        return ExpireDueJobs(self._uow, SqlDueJobFinder(self.session_factory), self.clock)

    # -- DPDP (Phase 4d): erase / export this user's Jobs data
    def erase_user(self, user_id: uuid.UUID) -> None:
        """Their open jobs are cancelled (JobCancelled -> refunds for anyone who paid), their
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
            self.cancel()(job_id, user_id, "client_cancelled: account deleted")
        for app_id in apps:
            self.withdraw()(ApplicationCmd(app_id, user_id))
        with self.session_factory.begin() as s:
            s.execute(
                text("UPDATE jobs.jobs SET address_enc = :enc WHERE client_id = :u"),
                {"enc": self.cipher.encrypt("[erased: account deleted]"), "u": user_id},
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
                        "SELECT a.id, a.job_id, j.title, a.status, a.note, a.created_at "
                        "FROM jobs.applications a JOIN jobs.jobs j ON j.id = a.job_id "
                        "WHERE a.freelancer_id = :u ORDER BY a.created_at"
                    ),
                    {"u": user_id},
                ).mappings()
            ]
        for p in posted:  # their own address, decrypted for them
            enc = p.pop("address_enc")
            p["address"] = self.cipher.decrypt(bytes(enc)) if enc else None
        return {"jobs_posted": posted, "applications": applied}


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
    )
