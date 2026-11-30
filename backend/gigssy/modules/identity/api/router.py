"""Identity FastAPI endpoints (doc 3 API surface).

Routers stay thin (doc 2): validate the request shape, call exactly one use case, map the
result to a response model. Business rules live in the domain and application layers.
"""

from __future__ import annotations

import ipaddress
import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field

from gigssy.modules.identity.application.use_cases import RequestOtpCmd, VerifyOtpCmd
from gigssy.modules.identity.domain.models import UserAccount, UserRole
from gigssy.modules.identity.infra.wiring import IdentityServices
from gigssy.shared.kernel import Unauthorized

router = APIRouter(tags=["identity"])
_bearer = HTTPBearer(auto_error=False)


# ---------------------------------------------------------------- dependencies
def get_identity(request: Request) -> IdentityServices:
    services: IdentityServices = request.app.state.identity
    return services


Identity = Annotated[IdentityServices, Depends(get_identity)]


def current_user_id(
    identity: Identity,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> uuid.UUID:
    """Authenticate ``Authorization: Bearer <access_token>`` (JWT, 15 min)."""
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise Unauthorized("missing bearer token")
    user_id, _roles = identity.tokens.verify(credentials.credentials)
    return user_id


CurrentUser = Annotated[uuid.UUID, Depends(current_user_id)]


def _client_ip(request: Request) -> str | None:
    """Client IP for OTP rate limiting; None if it is not a real IP (e.g. test client).

    Behind Cloudflare and Cloud Run, the real IP comes from the proxy headers; configure
    uvicorn's ``--proxy-headers`` / ``--forwarded-allow-ips`` there (doc 9).
    """
    host = request.client.host if request.client else None
    try:
        return str(ipaddress.ip_address(host)) if host else None
    except ValueError:
        return None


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
    )


# ---------------------------------------------------------------- auth
@router.post("/auth/otp/request", status_code=202, response_model=OtpRequestResponse)
def request_otp(body: OtpRequestBody, request: Request, identity: Identity) -> OtpRequestResponse:
    """Send a 6-digit OTP. Limits: 3 per phone per 10 min, 10 per IP per hour (429)."""
    identity.request_otp()(RequestOtpCmd(body.phone_e164, request_ip=_client_ip(request)))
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
    """DPDP right to erasure: account goes to deletion_pending; erased after a 7-day undo window."""
    identity.request_deletion()(user_id)
    return {"status": "deletion_pending", "undo_window_days": "7"}


@router.post("/me/devices", status_code=204)
def register_device(body: DeviceRegisterBody, user_id: CurrentUser) -> None:
    """Push-token registration: persisted in Phase 2 with the Notifications module."""
    return None


@router.get("/me/data-export")
def export_my_data(user_id: CurrentUser) -> dict[str, object]:
    """DPDP data export: full assembly across modules lands in Phase 4 (doc 10)."""
    return {"format": "json", "status": "not_implemented_yet", "phase": 4}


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
