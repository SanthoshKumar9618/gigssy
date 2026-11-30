"""Jobs FastAPI endpoints (doc 3 API surface)."""

from __future__ import annotations

import uuid
from datetime import datetime

from fastapi import APIRouter, Query
from pydantic import BaseModel, Field

from gigssy.modules.jobs.domain.models import PayUnit, Urgency
from gigssy.shared.kernel import new_id

router = APIRouter(tags=["jobs"])


class PostJobBody(BaseModel):
    category_code: str
    city_code: str = Field(default="BLR", pattern=r"^[A-Z]{3}$")
    title: str = Field(..., min_length=5, max_length=120)
    description: str = Field(..., min_length=10, max_length=2000)
    pay_amount_paise: int = Field(..., ge=5000, le=10_000_000)
    pay_unit: PayUnit = PayUnit.FIXED
    slots: int = Field(default=1, ge=1, le=20)
    starts_at: datetime
    ends_at: datetime
    lat: float = Field(..., ge=-90, le=90)
    lng: float = Field(..., ge=-180, le=180)
    area_label: str = Field(..., max_length=60)
    address: str = Field(..., min_length=5, max_length=300)
    urgency: Urgency = Urgency.NORMAL


class ApplyBody(BaseModel):
    note: str | None = Field(default=None, max_length=300)


@router.get("/jobs")
def list_nearby_jobs(
    lat: float = Query(12.9716),
    lng: float = Query(77.5946),
    radius_km: float = Query(10.0, ge=1.0, le=50.0),
    category: str | None = None,
    cursor: str | None = None,
    limit: int = Query(20, ge=1, le=50),
) -> dict[str, object]:
    return {"items": [], "next_cursor": None, "radius_km": radius_km}


@router.get("/jobs/{job_id}")
def get_job_detail(job_id: uuid.UUID) -> dict[str, object]:
    return {"id": str(job_id), "address_unlocked": False}


@router.post("/jobs", status_code=201)
def post_job(body: PostJobBody) -> dict[str, object]:
    return {"id": str(new_id()), "status": "open", "title": body.title}


@router.post("/jobs/{job_id}/cancel")
def cancel_job(job_id: uuid.UUID) -> dict[str, str]:
    return {"id": str(job_id), "status": "cancelled"}


@router.post("/jobs/{job_id}/complete")
def complete_job(job_id: uuid.UUID) -> dict[str, str]:
    return {"id": str(job_id), "status": "completed"}


@router.post("/jobs/{job_id}/no-show")
def record_no_show(job_id: uuid.UUID, application_id: uuid.UUID) -> dict[str, str]:
    return {"job_id": str(job_id), "application_id": str(application_id), "status": "no_show"}


@router.post("/jobs/{job_id}/applications", status_code=201)
def apply_to_job(job_id: uuid.UUID, body: ApplyBody) -> dict[str, str]:
    return {"application_id": str(new_id()), "job_id": str(job_id), "status": "pending"}


@router.get("/jobs/{job_id}/applications")
def list_job_applicants(job_id: uuid.UUID) -> dict[str, object]:
    return {"job_id": str(job_id), "items": []}


@router.post("/applications/{application_id}/accept")
def accept_application(application_id: uuid.UUID) -> dict[str, str]:
    return {"application_id": str(application_id), "status": "accepted"}


@router.post("/applications/{application_id}/decline")
def decline_application(application_id: uuid.UUID) -> dict[str, str]:
    return {"application_id": str(application_id), "status": "declined"}


@router.post("/applications/{application_id}/withdraw")
def withdraw_application(application_id: uuid.UUID) -> dict[str, str]:
    return {"application_id": str(application_id), "status": "withdrawn"}


@router.get("/me/jobs")
def my_posted_jobs() -> dict[str, object]:
    return {"items": []}


@router.get("/me/applications")
def my_applications() -> dict[str, object]:
    return {"items": []}
