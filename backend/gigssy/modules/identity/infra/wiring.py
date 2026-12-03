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
from typing import TYPE_CHECKING

from gigssy.modules.identity.application.deletion import AccountDeletion
from gigssy.modules.identity.application.use_cases import (
    GetMe,
    InProcessIdentityGateway,
    Logout,
    ManageConsents,
    OnKycDecidedUpdateBadge,
    OnKycSubmittedMarkInReview,
    OnPoliceCheckDecidedUpdateBadge,
    OnSafetyDecisionUpdateStatus,
    OtpSender,
    RequestAccountDeletion,
    RequestOtp,
    RotateRefreshToken,
    SetSkills,
    ToggleRoles,
    VerifyOtp,
)
from gigssy.modules.identity.infra.account_extras import (
    SqlConsents,
    SqlDevices,
    SqlIdentityAdminRead,
    SqlKnownCategories,
)
from gigssy.modules.identity.infra.adapters import (
    AesGcmPhoneCipher,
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
from gigssy.shared.kernel import Clock, DomainEvent, SystemClock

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
    clock: Clock = field(default_factory=SystemClock)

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

    def rotate_refresh(self) -> RotateRefreshToken:
        return RotateRefreshToken(self.sessions, self._uow(), self.tokens)

    def logout(self) -> Logout:
        return Logout(self.sessions)

    def get_me(self) -> GetMe:
        return GetMe(self._uow())

    def toggle_roles(self) -> ToggleRoles:
        return ToggleRoles(self._uow())

    def set_skills(self) -> SetSkills:
        return SetSkills(self._uow(), SqlKnownCategories(self.session_factory))

    def consents(self) -> ManageConsents:
        return ManageConsents(SqlConsents(self.session_factory))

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
        clock=clock,
    )
