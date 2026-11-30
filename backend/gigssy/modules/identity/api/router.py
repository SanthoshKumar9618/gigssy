"""Identity FastAPI endpoints (doc 3 API surface)."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from gigssy.modules.identity.domain.models import UserRole

router = APIRouter(tags=["identity"])


class OtpRequestBody(BaseModel):
    phone_e164: str = Field(..., pattern=r"^\+91[6-9]\d{9}$")


class OtpVerifyBody(BaseModel):
    phone_e164: str = Field(..., pattern=r"^\+91[6-9]\d{9}$")
    code: str = Field(..., min_length=6, max_length=6)
    display_name: str = Field(default="Gigssy User", min_length=2, max_length=80)
    city_code: str = Field(default="BLR", pattern=r"^[A-Z]{3}$")


class RolesUpdateBody(BaseModel):
    roles: list[UserRole]


class DeviceRegisterBody(BaseModel):
    platform: str = Field(..., pattern=r"^(android|ios)$")
    push_token: str = Field(..., min_length=8)
    app_version: str | None = None


@router.post("/auth/otp/request", status_code=202)
def request_otp(body: OtpRequestBody) -> dict[str, str]:
    return {"status": "sent", "phone_last4": body.phone_e164[-4:]}


@router.post("/auth/otp/verify")
def verify_otp(body: OtpVerifyBody) -> dict[str, str]:
    return {"token_type": "bearer", "expires_in": "900", "city_code": body.city_code}


@router.post("/auth/refresh")
def refresh_session() -> dict[str, str]:
    return {"token_type": "bearer", "expires_in": "900"}


@router.post("/auth/logout", status_code=204)
def logout() -> None:
    return None


@router.get("/me")
def get_me() -> dict[str, object]:
    return {"status": "active", "roles": ["freelancer", "client"]}


@router.put("/me/roles")
def update_roles(body: RolesUpdateBody) -> dict[str, list[str]]:
    return {"roles": [r.value for r in body.roles]}


@router.post("/me/devices", status_code=204)
def register_device(body: DeviceRegisterBody) -> None:
    return None


@router.post("/me/deletion-request", status_code=202)
def request_deletion() -> dict[str, str]:
    return {"status": "deletion_pending", "undo_window_days": "7"}


@router.get("/me/data-export")
def export_my_data() -> dict[str, object]:
    return {"format": "json", "status": "ready"}


@router.get("/users/{user_id}/public")
def get_public_profile(user_id: uuid.UUID) -> dict[str, object]:
    raise HTTPException(status_code=404, detail=f"user {user_id} not found in stub")
