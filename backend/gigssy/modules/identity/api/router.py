"""Identity FastAPI endpoints (doc 3 API surface).

Routers stay thin (doc 2): validate the request shape, call exactly one use case, map the
result to a response model. Business rules live in the domain and application layers.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from gigssy.modules.identity.application.use_cases import RequestOtpCmd, VerifyOtpCmd
from gigssy.modules.identity.domain.models import UserAccount, UserRole
from gigssy.modules.identity.infra.wiring import IdentityServices
from gigssy.shared.auth import CurrentUser, client_ip

router = APIRouter(tags=["identity"])


# ---------------------------------------------------------------- dependencies
def get_identity(request: Request) -> IdentityServices:
    services: IdentityServices = request.app.state.identity
    return services


Identity = Annotated[IdentityServices, Depends(get_identity)]


# ---------------------------------------------------------------- schemas
PHONE_PATTERN = r"^\+91[6-9]\d{9}$"  # Indian mobile numbers in E.164


class OtpRequestBody(BaseModel):
    phone_e164: str = Field(..., pattern=PHONE_PATTERN, examples=["+919876543210"])


class OtpRequestResponse(BaseModel):
    status: str = "sent"
    phone_last4: str
    expires_in_seconds: int = 300


class OtpVerifyBody(BaseModel):
    phone_e164: str = Field(..., pattern=PHONE_PATTERN, examples=["+919876543210"])
    code: str = Field(..., pattern=r"^\d{6}$")
    display_name: str = Field(default="Gigssy User", min_length=2, max_length=80)
    city_code: str = Field(default="BLR", pattern=r"^[A-Z]{3}$")


class TokenResponse(BaseModel):
    user_id: uuid.UUID
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int


class RefreshBody(BaseModel):
    refresh_token: str = Field(..., min_length=20)


class MeResponse(BaseModel):
    """Your own account. The phone is shown masked; it is never returned in full."""

    user_id: uuid.UUID
    display_name: str
    phone_last4: str
    home_city_code: str | None
    status: str
    roles: list[str]
    kyc_status: str
    police_status: str
    rating_avg: float | None
    rating_count: int
    jobs_done: int
    skills: list[str] = []


class RolesUpdateBody(BaseModel):
    roles: list[UserRole] = Field(..., min_length=1)


class DeviceRegisterBody(BaseModel):
    platform: str = Field(..., pattern=r"^(android|ios)$")
    push_token: str = Field(..., min_length=8)
    app_version: str | None = None


class PublicProfileResponse(BaseModel):
    user_id: uuid.UUID
    display_name: str
    home_city_code: str | None
    id_verified: bool
    police_cleared: bool
    rating_avg: float | None
    rating_count: int
    jobs_done: int


def _me(user: UserAccount, identity: IdentityServices) -> MeResponse:
    phone = identity.cipher.decrypt(user.phone_enc) if user.phone_enc else ""
    return MeResponse(
        user_id=user.id,
        display_name=user.display_name,
        phone_last4=phone[-4:],
        home_city_code=user.home_city_code,
        status=user.status.value,
        roles=sorted(r.value for r in user.roles),
        kyc_status=user.kyc_status.value,
        police_status=user.police_status.value,
        rating_avg=user.rating_avg,
        rating_count=user.rating_count,
        jobs_done=user.jobs_done,
        skills=sorted(user.skills),
    )


class SkillsBody(BaseModel):
    category_codes: list[str] = Field(
        ..., max_length=10, examples=[["event_staff", "delivery"]], description="[] = all"
    )


class ConsentBody(BaseModel):
    purpose: str = Field(..., examples=["kyc_processing"])
    version: str = Field(..., min_length=1, max_length=20, examples=["2026-11"])


class ConsentOut(BaseModel):
    purpose: str
    version: str
    granted_at: datetime
    withdrawn_at: datetime | None


# ---------------------------------------------------------------- auth
@router.post("/auth/otp/request", status_code=202, response_model=OtpRequestResponse)
def request_otp(body: OtpRequestBody, request: Request, identity: Identity) -> OtpRequestResponse:
    """Send a 6-digit OTP. Limits: 3 per phone per 10 min, 10 per IP per hour (429)."""
    identity.request_otp()(RequestOtpCmd(body.phone_e164, request_ip=client_ip(request)))
    return OtpRequestResponse(phone_last4=body.phone_e164[-4:])


@router.post("/auth/otp/verify", response_model=TokenResponse)
def verify_otp(body: OtpVerifyBody, identity: Identity) -> TokenResponse:
    """Check the OTP; creates the account on first login. Returns access + refresh tokens."""
    pair = identity.verify_otp()(
        VerifyOtpCmd(body.phone_e164, body.code, body.display_name, body.city_code)
    )
    return TokenResponse(
        user_id=pair.user_id,
        access_token=pair.access_token,
        refresh_token=pair.refresh_token,
        expires_in=pair.expires_in,
    )


@router.post("/auth/refresh", response_model=TokenResponse)
def refresh_session(body: RefreshBody, identity: Identity) -> TokenResponse:
    """Rotate the refresh token. Reusing an old one revokes the session family (403)."""
    pair = identity.rotate_refresh()(body.refresh_token)
    return TokenResponse(
        user_id=pair.user_id,
        access_token=pair.access_token,
        refresh_token=pair.refresh_token,
        expires_in=pair.expires_in,
    )


@router.post("/auth/logout", status_code=204)
def logout(body: RefreshBody, identity: Identity) -> None:
    identity.logout()(body.refresh_token)


# ---------------------------------------------------------------- me
@router.get("/me", response_model=MeResponse)
def get_me(user_id: CurrentUser, identity: Identity) -> MeResponse:
    return _me(identity.get_me()(user_id), identity)


@router.put("/me/roles", response_model=MeResponse)
def update_roles(body: RolesUpdateBody, user_id: CurrentUser, identity: Identity) -> MeResponse:
    """Toggle "Find work" (freelancer) / "Need help" (client). One account holds both."""
    return _me(identity.toggle_roles()(user_id, set(body.roles)), identity)


@router.post("/me/deletion-request", status_code=202)
def request_deletion(user_id: CurrentUser, identity: Identity) -> dict[str, str]:
    """DPDP right to erasure: account goes to deletion_pending and is erased after a 7-day
    undo window. Asking again returns the same request."""
    v = identity.deletion().request(user_id)
    return {
        "request_id": str(v.request_id),
        "status": "deletion_pending",
        "erase_after": v.erase_after.isoformat(),
        "undo_window_days": "7",
    }


@router.post("/me/deletion-request/cancel", status_code=204)
def cancel_deletion(user_id: CurrentUser, identity: Identity) -> None:
    """Undo, any time before ``erase_after``. The account is active again."""
    identity.deletion().cancel(user_id)


@router.post("/me/devices", status_code=204)
def register_device(body: DeviceRegisterBody, user_id: CurrentUser, identity: Identity) -> None:
    """Save this phone's push token (FCM). Re-registering the same token is harmless; a token
    seen under a new account moves to that account."""
    identity.devices.register(user_id, body.platform, body.push_token, body.app_version)


@router.put("/me/skills", response_model=MeResponse)
def set_skills(body: SkillsBody, user_id: CurrentUser, identity: Identity) -> MeResponse:
    """Categories you work in (max 10). Job alerts use them; an empty list means all."""
    return _me(identity.set_skills()(user_id, set(body.category_codes)), identity)


@router.get("/me/consents", response_model=list[ConsentOut])
def list_consents(user_id: CurrentUser, identity: Identity) -> list[ConsentOut]:
    return [ConsentOut(**c.__dict__) for c in identity.consents().list(user_id)]


@router.post("/me/consents", response_model=ConsentOut, status_code=201)
def grant_consent(body: ConsentBody, user_id: CurrentUser, identity: Identity) -> ConsentOut:
    """DPDP: record consent for one purpose and the notice version the user saw."""
    return ConsentOut(**identity.consents().grant(user_id, body.purpose, body.version).__dict__)


@router.delete("/me/consents/{purpose}", status_code=204)
def withdraw_consent(purpose: str, user_id: CurrentUser, identity: Identity) -> None:
    """Withdraw as easily as granted (DPDP). Terms/privacy can't be withdrawn (delete instead)."""
    identity.consents().withdraw(user_id, purpose)


@router.get("/me/data-export")
def export_my_data(user_id: CurrentUser, request: Request) -> dict[str, object]:
    """DPDP right of access: everything Gigssy holds about you, as JSON, one section per
    module. Audited (``data.export``). Assembled by the app's composition root, because no
    single module may read the others' data."""
    exporter = request.app.state.container.data_export
    result: dict[str, object] = exporter(user_id)
    return result


# ---------------------------------------------------------------- public
@router.get("/users/{user_id}/public", response_model=PublicProfileResponse)
def get_public_profile(user_id: uuid.UUID, identity: Identity) -> PublicProfileResponse:
    """Public card for job tickets: name, badges, rating. Never the phone (BR-06)."""
    with identity.session_factory() as session:
        p = identity.gateway(session).public_profile(user_id)
    return PublicProfileResponse(
        user_id=p.user_id,
        display_name=p.display_name,
        home_city_code=p.home_city_code,
        id_verified=p.id_verified,
        police_cleared=p.police_cleared,
        rating_avg=p.rating_avg,
        rating_count=p.rating_count,
        jobs_done=p.jobs_done,
    )
