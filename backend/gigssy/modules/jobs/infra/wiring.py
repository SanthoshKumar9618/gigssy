"""Composition root for Jobs (doc 5, DIP). A fresh unit of work per request (thread safety)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from gigssy.modules.jobs import ApplicationFactsDTO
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
    SqlCategoryRules,
    SqlDueJobFinder,
    SqlJobsAdminReadModel,
    SqlJobsReadModel,
    SqlJobsUoW,
    application_facts,
    pano_access,
    set_pano,
)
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

    def __post_init__(self) -> None:
        self.rules = SqlCategoryRules(self.session_factory)
        self.read = SqlJobsReadModel(self.session_factory, self.cipher)
        self.admin_read = SqlJobsAdminReadModel(self.session_factory)

    def _uow(self) -> SqlJobsUoW:
        return SqlJobsUoW(self.session_factory)

    def post_job(self) -> PostJob:
        return PostJob(self._uow(), self.directory, self.cipher)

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
