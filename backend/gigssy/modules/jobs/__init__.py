"""Jobs public module interface and DTOs (doc 2, 3 & 6)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Protocol


@dataclass(frozen=True)
class JobSummaryDTO:
    job_id: uuid.UUID
    client_id: uuid.UUID
    category: str
    city_code: str
    title: str
    area_label: str
    pay_paise: int
    slots: int
    filled_slots: int
    status: str
    urgency: str
    starts_at: datetime
    ends_at: datetime


@dataclass(frozen=True)
class ApplicationSummaryDTO:
    application_id: uuid.UUID
    job_id: uuid.UUID
    freelancer_id: uuid.UUID
    status: str


@dataclass(frozen=True)
class ApplicationFactsDTO:
    """For Payments' unlock checks: whose application, which job, accepted or not."""

    application_id: uuid.UUID
    job_id: uuid.UUID
    freelancer_id: uuid.UUID
    client_id: uuid.UUID
    status: str
    category: str
    city_code: str
    job_status: str = "open"


@dataclass(frozen=True)
class JobFactsDTO:
    """For Payments' boost checks (BR-18): whose job, its state, category and times."""

    job_id: uuid.UUID
    client_id: uuid.UUID
    status: str
    category: str
    starts_at: datetime
    ends_at: datetime


class JobsGateway(Protocol):
    def get_job(self, job_id: uuid.UUID) -> JobSummaryDTO: ...
    def application_for(
        self, job_id: uuid.UUID, freelancer_id: uuid.UUID
    ) -> ApplicationSummaryDTO | None: ...
