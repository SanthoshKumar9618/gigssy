"""Trust FastAPI endpoints."""

from __future__ import annotations

import uuid

from fastapi import APIRouter
from pydantic import BaseModel, Field

from gigssy.modules.trust.domain.models import IdType

router = APIRouter(tags=["trust"])


class KycSubmissionBody(BaseModel):
    id_type: IdType
    id_last4: str = Field(..., pattern=r"^[0-9A-Z]{4}$")
    front_media_id: uuid.UUID
    selfie_media_id: uuid.UUID
    back_media_id: uuid.UUID | None = None
    business_proof_media_id: uuid.UUID | None = None


class PoliceCheckRequestBody(BaseModel):
    certificate_media_id: uuid.UUID | None = None


@router.post("/kyc/submissions", status_code=201)
def submit_kyc(body: KycSubmissionBody) -> dict[str, str]:
    return {"status": "in_review", "id_type": body.id_type.value}


@router.get("/kyc/status")
def get_kyc_status() -> dict[str, str]:
    return {"kyc_status": "none"}


@router.post("/police-checks", status_code=201)
def request_police_check(body: PoliceCheckRequestBody) -> dict[str, str]:
    return {"status": "requested"}


@router.get("/police-checks/me")
def get_my_police_check() -> dict[str, str]:
    return {"police_status": "none"}
