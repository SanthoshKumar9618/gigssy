"""Composition root for Identity: builds use cases with real adapters (doc 5, DIP).

``main.create_app`` calls ``build_identity`` once and stores the result on ``app.state``.
Stateless, thread-safe parts (clock, cipher, token issuer, session store, OTP sender) are
shared. A unit of work holds an open DB session, so every request gets a **fresh** one:
FastAPI runs sync endpoints concurrently in a thread pool, and sharing one would mix
transactions between requests.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import datetime
from typing import TYPE_CHECKING

from gigssy.modules.identity.application.deletion import AccountDeletion
from gigssy.modules.identity.application.passwords import (
    ForgotPassword,
    PasswordHasher,
    PasswordLogin,
    ResetPassword,
    SignUp,
)
from gigssy.modules.identity.application.use_cases import (
    AVATAR_URL_TTL_SECONDS,
    AvatarFiles,
    GetMe,
    InProcessIdentityGateway,
    Logout,
    LogoutEverywhere,
    ManageConsents,
    OnKycDecidedUpdateBadge,
    OnKycSubmittedMarkInReview,
    OnPoliceCheckDecidedUpdateBadge,
    OnSafetyDecisionUpdateStatus,
    OtpSender,
    RequestAccountDeletion,
    RequestDeletionWithOtp,
    RequestOtp,
    RotateRefreshToken,
    SetAvatar,
    SetSkills,
    ToggleRoles,
    UpdateProfile,
    VerifyOtp,
)
from gigssy.modules.identity.infra.account_extras import (
    SqlConsents,
    SqlDevices,
    SqlIdentityAdminRead,
    SqlKnownCategories,
    SqlLiveCities,
)
from gigssy.modules.identity.infra.adapters import (
    AesGcmEmailCipher,
    AesGcmPhoneCipher,
    Argon2Passwords,
    ConsoleOtpSender,
    JwtAccessTokens,
    Msg91OtpSender,
)
from gigssy.modules.identity.infra.postgres import (
    SqlIdentityUoW,
    SqlSessionStore,
    SqlUsers,
    job_alert_audience,
)
from gigssy.shared.kernel import Clock, DomainEvent, NotFound, SystemClock

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

    from gigssy.config import Settings


@dataclass
class IdentityServices:
    session_factory: sessionmaker[Session]
    pepper: bytes
    cipher: AesGcmPhoneCipher
    tokens: JwtAccessTokens
    sender: OtpSender
    email_cipher: AesGcmEmailCipher
    hasher: PasswordHasher = field(default_factory=Argon2Passwords)
    clock: Clock = field(default_factory=SystemClock)
    # Media's gateway for the profile photo; set by the composition root after build_media.
    avatar_files: AvatarFiles | None = None

    def __post_init__(self) -> None:
        self.sessions = SqlSessionStore(self.session_factory, self.clock)
        self.devices = SqlDevices(self.session_factory)
        self.admin_read = SqlIdentityAdminRead(self.session_factory, self.cipher, self.pepper)

    def _uow(self) -> SqlIdentityUoW:
        return SqlIdentityUoW(self.session_factory)

    # -- use cases, one fresh instance per request
    def request_otp(self) -> RequestOtp:
        return RequestOtp(self._uow(), self.sender, self.clock, self.pepper)

    def verify_otp(self) -> VerifyOtp:
        return VerifyOtp(
            self._uow(), self.sessions, self.clock, self.pepper, self.cipher, self.tokens
        )

    def sign_up(self) -> SignUp:
        return SignUp(
            self._uow(), self.sessions, self.clock, self.pepper, self.cipher, self.tokens,
            self.hasher, self.email_cipher,
        )  # fmt: skip

    def password_login(self) -> PasswordLogin:
        return PasswordLogin(
            self._uow(), self.sessions, self.clock, self.pepper, self.tokens, self.hasher
        )

    def forgot_password(self) -> ForgotPassword:
        return ForgotPassword(self._uow(), self.pepper, self.cipher, self.request_otp())

    def reset_password(self) -> ResetPassword:
        return ResetPassword(
            self._uow(), self.sessions, self.clock, self.pepper, self.tokens, self.hasher,
            self.cipher, self.email_cipher,
        )  # fmt: skip

    def rotate_refresh(self) -> RotateRefreshToken:
        return RotateRefreshToken(self.sessions, self._uow(), self.tokens)

    def logout(self) -> Logout:
        return Logout(self.sessions)

    def logout_everywhere(self) -> LogoutEverywhere:
        return LogoutEverywhere(self.sessions)

    def delete_with_otp(self) -> RequestDeletionWithOtp:
        return RequestDeletionWithOtp(self._uow(), self.clock, self.pepper, self.deletion().request)

    def get_me(self) -> GetMe:
        return GetMe(self._uow())

    def toggle_roles(self) -> ToggleRoles:
        return ToggleRoles(self._uow())

    def set_skills(self) -> SetSkills:
        return SetSkills(self._uow(), SqlKnownCategories(self.session_factory))

    def update_profile(self) -> UpdateProfile:
        return UpdateProfile(self._uow(), SqlLiveCities(self.session_factory))

    def set_avatar(self) -> SetAvatar:
        assert self.avatar_files is not None, "composition wires identity.avatar_files"
        return SetAvatar(self._uow(), self.avatar_files)

    def avatar_url(self, media_id: uuid.UUID | None) -> str | None:
        """A signed link to the profile photo, or None (no photo, file gone, not wired)."""
        if media_id is None or self.avatar_files is None:
            return None
        try:
            return self.avatar_files.signed_read_url(media_id, ttl_seconds=AVATAR_URL_TTL_SECONDS)
        except NotFound:
            return None

    def consents(self) -> ManageConsents:
        return ManageConsents(SqlConsents(self.session_factory))

    def has_active_consent(self, user_id: uuid.UUID, purpose: str) -> bool:
        """For other modules (Trust's KYC gate): an active, not withdrawn consent of any
        version for this purpose."""
        return any(c.purpose == purpose for c in SqlConsents(self.session_factory).active(user_id))

    def has_accepted_legal(self, user_id: uuid.UUID) -> bool:
        """For Jobs' gate (Play user-content rule): current Terms + Privacy accepted."""
        return self.consents().has_accepted_legal(user_id)

    def request_deletion(self) -> RequestAccountDeletion:
        return RequestAccountDeletion(self._uow(), self.clock)

    def record_export(self, user_id: uuid.UUID) -> None:
        """Audit: a DPDP data export was handed out (who, when)."""
        from gigssy.shared.audit import AuditEntry, SqlAuditLog

        with self.session_factory.begin() as s:
            SqlAuditLog(s).append(
                AuditEntry(user_id, "user", "data.export", "user", user_id, {}, None)
            )

    def deletion(self) -> AccountDeletion:
        """DPDP erasure: request / cancel / start due / erase identity / steps / export."""
        return AccountDeletion(self._uow(), self.clock)

    # -- outbox event handlers (run by the worker's relay); fresh UoW per event
    def on_kyc_submitted(self, event: DomainEvent) -> None:
        OnKycSubmittedMarkInReview(self._uow())(event)

    def on_kyc_decided(self, event: DomainEvent) -> None:
        OnKycDecidedUpdateBadge(self._uow())(event)

    def on_police_check_decided(self, event: DomainEvent) -> None:
        OnPoliceCheckDecidedUpdateBadge(self._uow())(event)

    def set_rating(self, user_id: uuid.UUID, average: float | None, count: int) -> None:
        with self._uow() as uow:
            user = uow.users.get(user_id)
            user.set_public_stats(average, count)
            uow.users.save(user)
            uow.commit()

    def joined_at(self, user_id: uuid.UUID) -> datetime | None:
        """When the account was made (F5.5: referral codes only in the first days)."""
        from sqlalchemy import text

        with self.session_factory() as s:
            row = s.execute(
                text("SELECT created_at FROM identity.users WHERE id = :u"), {"u": user_id}
            ).first()
            return row[0] if row else None

    def set_jobs_done(self, user_id: uuid.UUID, jobs_done: int) -> None:
        with self._uow() as uow:
            user = uow.users.get(user_id)
            user.set_public_stats(user.rating_avg, user.rating_count, jobs_done)
            uow.users.save(user)
            uow.commit()

    def on_safety_decision(self, event: DomainEvent) -> None:
        """UserSuspended / UserReinstated -> account status."""
        OnSafetyDecisionUpdateStatus(self._uow())(event)

    def job_alert_audience(self, user_ids: list[uuid.UUID], category: str) -> set[uuid.UUID]:
        """Read-side helper for Notifications' fan-out (wired in the composition root)."""
        with self.session_factory() as session:
            return job_alert_audience(session, user_ids, category)

    def gateway(self, session: Session) -> InProcessIdentityGateway:
        """Read-side gateway for other modules, bound to the caller's session."""
        return InProcessIdentityGateway(SqlUsers(session), self.cipher)


def _build_sender(settings: Settings) -> OtpSender:
    if settings.sms_provider == "console":
        return ConsoleOtpSender(echo=settings.app_env != "test")
    if settings.sms_provider == "msg91":
        return Msg91OtpSender(settings.msg91_auth_key, settings.msg91_template_id)
    raise RuntimeError(f"unknown SMS_PROVIDER={settings.sms_provider!r}")


def build_identity(settings: Settings, session_factory: sessionmaker[Session]) -> IdentityServices:
    clock = SystemClock()
    return IdentityServices(
        session_factory=session_factory,
        pepper=settings.phone_pepper.encode("utf-8"),
        cipher=AesGcmPhoneCipher(settings.pii_key_b64),
        tokens=JwtAccessTokens(settings.jwt_secret, clock),
        sender=_build_sender(settings),
        email_cipher=AesGcmEmailCipher(settings.pii_key_b64),
        # Tests create thousands of accounts: cheap settings there, real cost everywhere else.
        hasher=Argon2Passwords(1, 1024, 1) if settings.app_env == "test" else Argon2Passwords(),
        clock=clock,
    )
