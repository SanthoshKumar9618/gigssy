"""Identity FastAPI endpoints (doc 3 API surface).

Routers stay thin (doc 2): validate the request shape, call exactly one use case, map the
result to a response model. Business rules live in the domain and application layers.
"""

from __future__ import annotations

import uuid
from dataclasses import asdict
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Request
from pydantic import AfterValidator, BaseModel, Field, model_validator

from gigssy.modules.identity.application.passwords import SignUpCmd
from gigssy.modules.identity.application.use_cases import (
    LEGAL_VERSION,
    RequestOtpCmd,
    TokenPairDTO,
    UpdateProfileCmd,
    VerifyOtpCmd,
    decrypt_address,
)
from gigssy.modules.identity.domain.models import (
    PLACEHOLDER_NAME,
    OtpChannel,
    ProfileAddress,
    UserAccount,
    UserRole,
)
from gigssy.modules.identity.infra.wiring import IdentityServices
from gigssy.shared.auth import STAFF_ROLES, CurrentUser, client_ip

router = APIRouter(tags=["identity"])


# ---------------------------------------------------------------- dependencies
def get_identity(request: Request) -> IdentityServices:
    services: IdentityServices = request.app.state.identity
    return services


Identity = Annotated[IdentityServices, Depends(get_identity)]


# ---------------------------------------------------------------- schemas
# Indian mobile: 10 digits starting 6-9, "+91" optional ("9876543210" or "+919876543210").
# Always handed to the use cases as E.164 (+91XXXXXXXXXX).
PHONE_PATTERN = r"^(\+91)?[6-9]\d{9}$"


def _to_e164(value: str) -> str:
    return value if value.startswith("+91") else "+91" + value


IndianPhone = Annotated[
    str,
    Field(pattern=PHONE_PATTERN, examples=["9876543210"]),
    AfterValidator(_to_e164),
]


class OtpRequestBody(BaseModel):
    phone_e164: IndianPhone


class OtpRequestResponse(BaseModel):
    status: str = "sent"
    phone_last4: str
    expires_in_seconds: int = 300


class OtpVerifyBody(BaseModel):
    phone_e164: IndianPhone
    code: str = Field(..., pattern=r"^\d{6}$")
    display_name: str = Field(default=PLACEHOLDER_NAME, min_length=2, max_length=80)
    city_code: str | None = Field(None, pattern=r"^[A-Z]{3}$")


class WidgetTokenBody(BaseModel):
    phone_e164: IndianPhone
    access_token: str = Field(
        ..., min_length=20, max_length=4096, description="From the MSG91 widget's verifyOTP"
    )


class WidgetCodeResponse(BaseModel):
    code: str = Field(..., description="Use at once as ``code`` in otp/verify or signup")
    expires_in_seconds: int = 300


EMAIL_FIELD = Field(..., min_length=3, max_length=254, examples=["asha@example.com"])
CODE_FIELD = Field(..., pattern=r"^\d{6}$")


class EmailCodeBody(BaseModel):
    email: str = EMAIL_FIELD


class EmailCodeResponse(BaseModel):
    status: str = "sent"
    email_masked: str = Field(..., examples=["a***@example.com"])
    expires_in_seconds: int = 300


class EmailCodeVerifyBody(BaseModel):
    email: str = EMAIL_FIELD
    code: str = CODE_FIELD


class TokenResponse(BaseModel):
    user_id: uuid.UUID
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int


# Email or Indian mobile ("+91" optional). The app strips spaces: "98765 43210" -> "9876543210".
IDENTIFIER_PATTERN = r"^((\+91)?[6-9]\d{9}|[^@\s]{1,64}@[^@\s]{1,189})$"


def _identifier(value: str) -> str:
    return value if "@" in value else _to_e164(value)


Identifier = Annotated[
    str,
    Field(pattern=IDENTIFIER_PATTERN, examples=["9876543210"]),
    AfterValidator(_identifier),
]
PASSWORD_FIELD = Field(
    ...,
    min_length=8,
    max_length=64,
    examples=["Monsoon@Kite42"],
    description="8-64 chars, no spaces, A-Z, a-z, 0-9 and a special character",
)


class SignUpBody(BaseModel):
    phone_e164: IndianPhone
    code: str = Field(
        ...,
        pattern=r"^\d{6}$",
        description="/v1/meta auth.code_channel 'email': from POST /v1/auth/email/code "
        "(sent to this email); 'sms': from POST /v1/auth/otp/request (sent to this phone)",
    )
    password: str = PASSWORD_FIELD
    display_name: str = Field(..., min_length=2, max_length=80)
    city_code: str | None = Field(
        None,
        pattern=r"^[A-Z]{3}$",
        description="Leave out to ask in the profile step (profile_complete stays false)",
    )
    email: str = Field(..., min_length=3, max_length=254, examples=["asha@example.com"])
    code_channel: OtpChannel | None = Field(
        None,
        description="What ``code`` proves: 'sms' (the phone; also codes from /v1/auth/otp/widget) "
        "or 'email'. Leave out for the server's own channel (/v1/meta auth.code_channel)",
    )


class PasswordLoginBody(BaseModel):
    identifier: Identifier
    password: str = Field(..., min_length=1, max_length=128)


class ForgotPasswordBody(BaseModel):
    identifier: Identifier


class ForgotPasswordResponse(BaseModel):
    status: str = "accepted"
    expires_in_seconds: int = 300
    channel: str = Field(
        "sms", description="Where the code goes if the account exists: 'sms' or 'email'"
    )


class ResetPasswordBody(BaseModel):
    identifier: Identifier
    code: str = Field(..., pattern=r"^\d{6}$")
    new_password: str = PASSWORD_FIELD


class RefreshBody(BaseModel):
    refresh_token: str = Field(..., min_length=20)


class AddressBody(BaseModel):
    """Optional home address, anywhere in India. Every part may be left empty."""

    line: str = Field("", max_length=200, examples=["12, 3rd Cross, Gandhi Nagar"])
    city: str = Field("", max_length=80, examples=["Coimbatore"])
    state: str = Field("", max_length=60, examples=["Tamil Nadu"])
    pincode: str = Field("", pattern=r"^([1-9][0-9]{5})?$", examples=["641001"])


class MeResponse(BaseModel):
    """Your own account. The phone is shown masked; it is never returned in full."""

    user_id: uuid.UUID
    display_name: str
    phone_last4: str
    phone_verified: bool = Field(
        True, description="False while the number was only typed at email sign-up"
    )
    home_city_code: str | None
    status: str
    roles: list[str]
    kyc_status: str
    police_status: str
    rating_avg: float | None
    rating_count: int
    jobs_done: int
    skills: list[str] = []
    bio: str | None = None
    profile_complete: bool = Field(
        True, description="False until there is a real name, a home city and a photo"
    )
    avatar_url: str | None = Field(
        None, description="Signed link to the profile photo (valid 1 hour), or null"
    )
    terms_accepted: bool = Field(
        False,
        description="True once the current Terms of use + Privacy policy are accepted "
        "(POST /v1/me/legal). Posting gigs and applying need it.",
    )
    address: AddressBody | None = Field(
        None, description="Your own optional address. Only you see it, never other users"
    )


class LegalBody(BaseModel):
    version: str = Field(..., min_length=1, max_length=20, examples=[LEGAL_VERSION])


class DeletionWithOtpBody(BaseModel):
    """The public 'delete my account' web page: the account's email + the code from
    /v1/auth/email/code, or (SMS codes) its phone + the code from /v1/auth/otp/request."""

    phone_e164: IndianPhone | None = None
    email: str | None = Field(None, min_length=3, max_length=254)
    code: str = CODE_FIELD

    @model_validator(mode="after")
    def _one_target(self) -> DeletionWithOtpBody:
        if (self.phone_e164 is None) == (self.email is None):
            raise ValueError("send either phone_e164 or email")
        return self


class DeletionOut(BaseModel):
    status: str = "deletion_pending"
    erase_after: datetime
    undo_window_days: int = 7


class ContactOut(BaseModel):
    """What you sign in with, masked."""

    phone_last4: str | None = Field(description="null = the account has no number")
    phone_verified: bool
    email_masked: str | None
    has_password: bool = Field(description="A change needs the password")


class ChangePhoneBody(BaseModel):
    phone_e164: IndianPhone
    code: str = Field(
        ..., pattern=r"^\d{6}$", description="Sent to the NEW number (otp/request or otp/widget)"
    )
    password: str = Field(..., min_length=1, max_length=128)


class ChangeEmailBody(BaseModel):
    email: str = EMAIL_FIELD
    code: str = Field(..., pattern=r"^\d{6}$", description="Sent to the NEW email (email/code)")
    password: str = Field(..., min_length=1, max_length=128)


class ProfileUpdateBody(BaseModel):
    """Send only what changes. An empty ``bio``, or an ``address`` with every part empty,
    clears it."""

    display_name: str | None = Field(None, min_length=2, max_length=80, examples=["Asha Rao"])
    home_city_code: str | None = Field(None, pattern=r"^[A-Z]{3}$", examples=["BLR"])
    bio: str | None = Field(None, max_length=500)
    address: AddressBody | None = None


class AvatarBody(BaseModel):
    media_id: uuid.UUID = Field(..., description="A completed upload with purpose avatar")


class RolesUpdateBody(BaseModel):
    roles: list[UserRole] = Field(..., min_length=1)


class DeviceRegisterBody(BaseModel):
    platform: str = Field(..., pattern=r"^(android|ios)$")
    push_token: str = Field(..., min_length=8)
    app_version: str | None = None


class DeviceUnregisterBody(BaseModel):
    push_token: str = Field(..., min_length=8)


class PublicProfileResponse(BaseModel):
    user_id: uuid.UUID
    display_name: str
    home_city_code: str | None
    id_verified: bool
    police_cleared: bool
    rating_avg: float | None
    rating_count: int
    jobs_done: int
    avatar_url: str | None = None
    available_today: bool = Field(
        default=False, description="They said so themselves, for today only (6.9)"
    )


def _me(user: UserAccount, identity: IdentityServices) -> MeResponse:
    phone = identity.cipher.decrypt(user.phone_enc) if user.phone_enc else ""
    address = decrypt_address(identity.address_cipher, user.address_enc)
    roles = {r.value for r in user.roles}
    if roles & STAFF_ROLES:  # suspended staff: the console must not open
        roles = (roles - STAFF_ROLES) | identity.staff_roles(user.id)
    return MeResponse(
        terms_accepted=identity.consents().has_accepted_legal(user.id),
        user_id=user.id,
        display_name=user.display_name,
        phone_last4=phone[-4:],
        phone_verified=user.phone_verified,
        home_city_code=user.home_city_code,
        status=user.status.value,
        roles=sorted(roles),
        kyc_status=user.kyc_status.value,
        police_status=user.police_status.value,
        rating_avg=user.rating_avg,
        rating_count=user.rating_count,
        jobs_done=user.jobs_done,
        skills=sorted(user.skills),
        bio=user.bio,
        profile_complete=user.profile_complete,
        avatar_url=identity.avatar_url(user.avatar_media_id),
        address=None if address is None else AddressBody(**asdict(address)),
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
@router.post("/auth/email/code", status_code=202, response_model=EmailCodeResponse)
def request_email_code(
    body: EmailCodeBody, request: Request, identity: Identity
) -> EmailCodeResponse:
    """Email a 6-digit code (MSG91), for sign-up, code sign-in and the deletion page. Valid
    5 minutes, 5 tries. Limits: 3 per email per 10 min, 10 per IP per hour (429).
    422 INVALID_EMAIL, 503 EMAIL_UNAVAILABLE (MSG91 refused; tap resend)."""
    masked = identity.request_email_code()(body.email, client_ip(request))
    return EmailCodeResponse(email_masked=masked)


@router.post("/auth/email/verify", response_model=TokenResponse)
def verify_email_code(body: EmailCodeVerifyBody, identity: Identity) -> TokenResponse:
    """Sign in with the emailed code (existing accounts only; new ones use /auth/signup).
    401 INVALID_OTP for a wrong code AND for an email with no account."""
    return _tokens(identity.sign_in_with_email_code()(body.email, body.code))


@router.post("/auth/otp/request", status_code=202, response_model=OtpRequestResponse)
def request_otp(body: OtpRequestBody, request: Request, identity: Identity) -> OtpRequestResponse:
    """Text a 6-digit OTP. Limits: 3 per phone per 10 min, 10 per IP per hour (429).
    503 SMS_CODES_OFF while codes go by email (/v1/meta auth.code_channel = 'email')."""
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


@router.post("/auth/otp/widget", response_model=WidgetCodeResponse)
def swap_widget_token(
    body: WidgetTokenBody, request: Request, identity: Identity
) -> WidgetCodeResponse:
    """MSG91 widget: swap the token for a one-time code that proves this phone, for
    /auth/otp/verify or /auth/signup (code_channel 'sms'). 401 INVALID_OTP: bad or used token, or
    another number. 503 SMS_CODES_OFF: widget off. 503 SMS_UNAVAILABLE: MSG91 did not answer."""
    code = identity.swap_widget_token()(body.phone_e164, body.access_token, client_ip(request))
    return WidgetCodeResponse(code=code)


def _tokens(pair: TokenPairDTO) -> TokenResponse:
    return TokenResponse(
        user_id=pair.user_id,
        access_token=pair.access_token,
        refresh_token=pair.refresh_token,
        expires_in=pair.expires_in,
    )


@router.post("/auth/signup", response_model=TokenResponse, status_code=201)
def sign_up(body: SignUpBody, identity: Identity) -> TokenResponse:
    """Create an account: name, phone, email, password and a code. With email codes the code
    proves the email and the phone is stored unchecked; with SMS codes it proves the phone.
    409 ACCOUNT_EXISTS (that phone has a password: sign in), 409 PHONE_TAKEN,
    409 EMAIL_TAKEN, 422 WEAK_PASSWORD / INVALID_EMAIL, 401 INVALID_OTP."""
    cmd = SignUpCmd(
        body.phone_e164, body.code, body.password, body.display_name, body.city_code, body.email
    )
    return _tokens(identity.sign_up(body.code_channel)(cmd))


@router.post("/auth/password/login", response_model=TokenResponse)
def password_login(body: PasswordLoginBody, identity: Identity) -> TokenResponse:
    """Sign in with phone or email + password. 401 INVALID_CREDENTIALS (same for every
    reason), 429 LOGIN_LOCKED after 5 wrong passwords (15 min; OTP login still works)."""
    return _tokens(identity.password_login()(body.identifier, body.password))


@router.post("/auth/password/forgot", status_code=202, response_model=ForgotPasswordResponse)
def forgot_password(
    body: ForgotPasswordBody, request: Request, identity: Identity
) -> ForgotPasswordResponse:
    """Send a reset code to the account's email (email codes) or phone (SMS codes). Always
    202, so it can't reveal whether an account exists. Same limits as other codes (429)."""
    identity.forgot_password()(body.identifier, client_ip(request))
    return ForgotPasswordResponse(channel=identity.otp_channel.value)


@router.post("/auth/password/reset", response_model=TokenResponse)
def reset_password(body: ResetPasswordBody, identity: Identity) -> TokenResponse:
    """Code + new password: sets it, signs out every other device, signs this one in."""
    return _tokens(identity.reset_password()(body.identifier, body.code, body.new_password))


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


@router.post("/auth/logout-all", status_code=204)
def logout_all(user_id: CurrentUser, identity: Identity) -> None:
    """Sign out on every phone (e.g. a lost phone): all refresh tokens are revoked."""
    identity.logout_everywhere()(user_id)


@router.post("/account/deletion-request", status_code=202, response_model=DeletionOut)
def request_deletion_on_web(body: DeletionWithOtpBody, identity: Identity) -> DeletionOut:
    """Google Play: ask for deletion WITHOUT the app (the public web page). Get a code with
    /v1/auth/email/code (or /v1/auth/otp/request with SMS codes) first. Same 7-day undo as in
    the app. 401 wrong code, 404 no account for this email/number."""
    target = body.email if body.email is not None else body.phone_e164
    assert target is not None  # the body validator guarantees exactly one
    v = identity.delete_with_otp()(target, body.code)
    return DeletionOut(erase_after=v.erase_after)


# ---------------------------------------------------------------- me
@router.get("/me", response_model=MeResponse)
def get_me(user_id: CurrentUser, identity: Identity) -> MeResponse:
    return _me(identity.get_me()(user_id), identity)


@router.patch("/me", response_model=MeResponse)
def update_me(body: ProfileUpdateBody, user_id: CurrentUser, identity: Identity) -> MeResponse:
    """Name, home city, bio and address (F1 onboarding and the edit-profile screen)."""
    address = None if body.address is None else ProfileAddress(**body.address.model_dump())
    cmd = UpdateProfileCmd(body.display_name, body.home_city_code, body.bio, address)
    return _me(identity.update_profile()(user_id, cmd), identity)


@router.get("/me/contact", response_model=ContactOut)
def my_contact(user_id: CurrentUser, identity: Identity) -> ContactOut:
    return ContactOut.model_validate(identity.my_contact(user_id))


@router.post("/me/phone", response_model=TokenResponse)
def change_phone(
    body: ChangePhoneBody, request: Request, user_id: CurrentUser, identity: Identity
) -> TokenResponse:
    """A new mobile number (or proving the one you typed at sign-up). Signs out every device and
    returns new tokens for this one. 422 WRONG_PASSWORD (5 = LOGIN_LOCKED) or INVALID_OTP,
    409 PASSWORD_MISSING, 409 PHONE_TAKEN: another account proved this number."""
    change = identity.change_my_contact()
    ip = client_ip(request)
    return _tokens(change.phone(user_id, body.phone_e164, body.code, body.password, ip))


@router.post("/me/email", response_model=TokenResponse)
def change_email(
    body: ChangeEmailBody, request: Request, user_id: CurrentUser, identity: Identity
) -> TokenResponse:
    """A new email address; the old one is told. Answers like /me/phone, with 409 EMAIL_TAKEN."""
    change = identity.change_my_contact()
    ip = client_ip(request)
    return _tokens(change.email(user_id, body.email, body.code, body.password, ip))


@router.put("/me/avatar", response_model=MeResponse)
def set_avatar(body: AvatarBody, user_id: CurrentUser, identity: Identity) -> MeResponse:
    """Profile photo: upload it first (``purpose: avatar``, then ``complete``), then send its
    id here. The old photo, if any, is deleted. 404 if the upload isn't yours, 409 if it
    isn't completed yet."""
    return _me(identity.set_avatar()(user_id, body.media_id), identity)


@router.delete("/me/avatar", response_model=MeResponse)
def remove_avatar(user_id: CurrentUser, identity: Identity) -> MeResponse:
    """Remove the profile photo (the file is deleted)."""
    return _me(identity.set_avatar()(user_id, None), identity)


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


@router.delete("/me/devices", status_code=204)
def unregister_device(body: DeviceUnregisterBody, user_id: CurrentUser, identity: Identity) -> None:
    """Called by the app just before sign-out, so this phone stops getting your alerts.
    Only removes your own token; always 204 (nothing to reveal about other accounts)."""
    identity.devices.unregister(user_id, body.push_token)


@router.put("/me/skills", response_model=MeResponse)
def set_skills(body: SkillsBody, user_id: CurrentUser, identity: Identity) -> MeResponse:
    """Categories you work in (max 10). Job alerts use them; an empty list means all."""
    return _me(identity.set_skills()(user_id, set(body.category_codes)), identity)


@router.get("/me/consents", response_model=list[ConsentOut])
def list_consents(user_id: CurrentUser, identity: Identity) -> list[ConsentOut]:
    return [ConsentOut(**c.__dict__) for c in identity.consents().list(user_id)]


@router.post("/me/legal", response_model=MeResponse)
def accept_legal(body: LegalBody, user_id: CurrentUser, identity: Identity) -> MeResponse:
    """Accept the Terms of use and the Privacy policy (version from /v1/meta ``legal``).
    409 TERMS_OUTDATED if the app showed an older version."""
    identity.consents().accept_legal(user_id, body.version)
    return _me(identity.get_me()(user_id), identity)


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
def get_public_profile(
    user_id: uuid.UUID, identity: Identity, _caller: CurrentUser
) -> PublicProfileResponse:
    """What everyone on Gigssy sees: name, badges, rating. Never the phone (BR-06). Signed in only
    (31 Dec 2026), so nobody outside can collect names and photos."""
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
        avatar_url=identity.avatar_url(p.avatar_media_id),
        available_today=bool(identity.free_today and identity.free_today([user_id])),
    )
