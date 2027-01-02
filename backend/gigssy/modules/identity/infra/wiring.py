"""Composition root for Identity: builds use cases with real adapters (doc 5, DIP).

``main.create_app`` calls ``build_identity`` once and stores the result on ``app.state``.
Stateless, thread-safe parts (clock, cipher, token issuer, session store, OTP sender) are
shared. A unit of work holds an open DB session, so every request gets a **fresh** one:
FastAPI runs sync endpoints concurrently in a thread pool, and sharing one would mix
transactions between requests.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime
from typing import TYPE_CHECKING

from gigssy.modules.identity.application.contact import ChangeMyContact, StaffContactChanges
from gigssy.modules.identity.application.deletion import AccountDeletion, EvidenceLookup
from gigssy.modules.identity.application.holds import LegalHolds
from gigssy.modules.identity.application.moderation import RemoveProfileParts
from gigssy.modules.identity.application.passwords import (
    EmailCodeSender,
    ForgotPassword,
    PasswordHasher,
    PasswordLogin,
    RequestEmailCode,
    ResetPassword,
    SignInWithEmailCode,
    SignUp,
    hash_email,
    make_dummy_hash,
)
from gigssy.modules.identity.application.second_step import SECOND_STEP_TTL, StaffSecondStep
from gigssy.modules.identity.application.staff import SetReviewer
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
    PhoneTokenVerifier,
    RequestAccountDeletion,
    RequestDeletionWithOtp,
    RequestOtp,
    RotateRefreshToken,
    SetAvatar,
    SetSkills,
    SwapWidgetToken,
    ToggleRoles,
    UpdateProfile,
    VerifyOtp,
)
from gigssy.modules.identity.domain.models import (
    AccountStatus,
    OtpChannel,
    PhoneNeeded,
    mask_email,
    normalise_email,
)
from gigssy.modules.identity.infra.account_extras import (
    SqlConsents,
    SqlDevices,
    SqlIdentityAdminRead,
    SqlKnownCategories,
    SqlLiveCities,
    city_audience,
    city_audience_size,
)
from gigssy.modules.identity.infra.adapters import (
    AesGcmAddressCipher,
    AesGcmEmailCipher,
    AesGcmPhoneCipher,
    AesGcmSecondStepCipher,
    Argon2Passwords,
    ConsoleEmailCodeSender,
    ConsoleOtpSender,
    JwtAccessTokens,
    LimitedPasswords,
    Msg91EmailCodeSender,
    Msg91OtpSender,
    Msg91WidgetVerifier,
)
from gigssy.modules.identity.infra.contact import ContactChangesRead
from gigssy.modules.identity.infra.notes import StaffNotes
from gigssy.modules.identity.infra.postgres import (
    SqlIdentityUoW,
    SqlSessionStore,
    SqlUsers,
    job_alert_audience,
)
from gigssy.shared.auth import STAFF_ROLES
from gigssy.shared.kernel import Clock, DomainEvent, NotFound, SystemClock
from gigssy.shared.observability import get_logger

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

    from gigssy.config import Settings

logger = get_logger(__name__)


@dataclass
class IdentityServices:
    session_factory: sessionmaker[Session]
    pepper: bytes
    cipher: AesGcmPhoneCipher
    tokens: JwtAccessTokens
    sender: OtpSender
    email_cipher: AesGcmEmailCipher
    address_cipher: AesGcmAddressCipher
    second_step_cipher: AesGcmSecondStepCipher
    hasher: PasswordHasher = field(default_factory=Argon2Passwords)
    clock: Clock = field(default_factory=SystemClock)
    # Where one-time codes go (OTP_CHANNEL); email codes are sent by ``email_sender``.
    otp_channel: OtpChannel = OtpChannel.SMS
    email_sender: EmailCodeSender = field(
        default_factory=lambda: ConsoleEmailCodeSender(echo=False)
    )
    second_step_required: bool = True
    # The name in the authenticator app; other than production it says which one it is.
    second_step_issuer: str = "Gigssy staff"
    # MSG91 OTP widget; None = off.
    widget_verifier: PhoneTokenVerifier | None = None
    # Media's gateway for the profile photo; set by the composition root after build_media.
    avatar_files: AvatarFiles | None = None
    # Safety's answer (undoing a deletion must not end a suspension); set after build_safety.
    is_suspended: Callable[[uuid.UUID], bool] | None = None
    # Safety's answer: open reports and cases that keep an account from being erased (A3).
    evidence_about: EvidenceLookup | None = None
    # Safety's answer: suspended by a member of staff, not by the automatic hide.
    suspended_by_staff: Callable[[uuid.UUID], bool] | None = None
    # Notifications' answer: who of these said "available today" (6.9).
    free_today: Callable[[list[uuid.UUID]], set[uuid.UUID]] | None = None
    # Chat's answer: who has the app open now (the console's "Online" and "Offline" lists).
    online_now: Callable[[], list[uuid.UUID]] | None = None
    # Trust's answer: the name on the ID that verified this person (console only).
    verified_name: Callable[[uuid.UUID], str | None] | None = None

    def __post_init__(self) -> None:
        self._dummy_hash = make_dummy_hash(self.hasher)
        self.sessions = SqlSessionStore(self.session_factory, self.clock)
        self.devices = SqlDevices(self.session_factory)
        self.admin_read = SqlIdentityAdminRead(
            self.session_factory, self.cipher, self.email_cipher, self.pepper
        )

        self.contact_changes = ContactChangesRead(
            self.session_factory, self.cipher.decrypt, self.email_cipher.decrypt
        )

    def _uow(self) -> SqlIdentityUoW:
        return SqlIdentityUoW(self.session_factory)

    # -- use cases, one fresh instance per request
    def request_otp(self) -> RequestOtp:
        return RequestOtp(
            self._uow(), self.sender, self.clock, self.pepper,
            sms_on=self.otp_channel is OtpChannel.SMS,
        )  # fmt: skip

    def swap_widget_token(self) -> SwapWidgetToken:
        return SwapWidgetToken(self._uow(), self.widget_verifier, self.clock, self.pepper)

    def request_email_code(self) -> RequestEmailCode:
        return RequestEmailCode(self._uow(), self.email_sender, self.clock, self.pepper)

    def sign_in_with_email_code(self) -> SignInWithEmailCode:
        return SignInWithEmailCode(self._uow(), self.sessions, self.clock, self.pepper, self.tokens)

    def verify_otp(self) -> VerifyOtp:
        return VerifyOtp(
            self._uow(), self.sessions, self.clock, self.pepper, self.cipher, self.tokens
        )

    def sign_up(self, proves: OtpChannel | None = None) -> SignUp:
        """``proves``: what the code proves, if the app says so (widget). The app may choose:
        a phone code only exists for a proved phone, and an emailed one leaves it unchecked."""
        return SignUp(
            self._uow(), self.sessions, self.clock, self.pepper, self.cipher, self.tokens,
            self.hasher, self.email_cipher, proves or self.otp_channel,
        )  # fmt: skip

    def password_login(self) -> PasswordLogin:
        return PasswordLogin(
            self._uow(), self.sessions, self.clock, self.pepper, self.tokens, self.hasher,
            self._dummy_hash,
        )  # fmt: skip

    def forgot_password(self) -> ForgotPassword:
        return ForgotPassword(
            self._uow(), self.pepper, self.request_email_code(), self.email_cipher
        )

    def reset_password(self) -> ResetPassword:
        return ResetPassword(
            self._uow(), self.sessions, self.clock, self.pepper, self.tokens, self.hasher,
            self.cipher, self.email_cipher,
        )  # fmt: skip

    def change_my_contact(self) -> ChangeMyContact:
        return ChangeMyContact(
            self._uow(), self.sessions, self.clock, self.pepper, self.cipher, self.email_cipher,
            self.tokens, self.hasher,
        )  # fmt: skip

    def second_step(self) -> StaffSecondStep:
        return StaffSecondStep(
            self._uow(), self.clock, self.pepper, self.second_step_cipher, self.second_step_issuer
        )

    def second_step_passed(self, user_id: uuid.UUID, session_id: uuid.UUID) -> bool:
        at = self.sessions.second_step_at(user_id, session_id)
        return at is not None and self.clock.now() - at < SECOND_STEP_TTL

    def on_second_step_changed(self, event: DomainEvent) -> None:
        """Outbox handler: an email too, so somebody who set it up with a stolen password is
        noticed."""
        with self._uow() as uow:
            creds = uow.credentials.get(uuid.UUID(str(event.payload["user_id"])))
        if creds is None or creds.email_enc is None:
            return
        address = self.email_cipher.decrypt(creds.email_enc)
        if not self.email_sender.send_notice(address, "staff sign-in code"):
            logger.warning("second_step_notice_not_sent", extra={"why": "no email template"})

    def staff_contact_changes(self) -> StaffContactChanges:
        return StaffContactChanges(self._uow(), self.clock, self.pepper, self.email_cipher)

    def my_contact(self, user_id: uuid.UUID) -> dict[str, object]:
        """What the account signs in with, masked."""
        with self._uow() as uow:
            user, creds = uow.users.get(user_id), uow.credentials.get(user_id)
        email = self.email_cipher.decrypt(creds.email_enc) if creds and creds.email_enc else None
        return {
            "phone_last4": self.cipher.decrypt(user.phone_enc)[-4:] if user.phone_enc else None,
            "phone_verified": user.phone_verified,
            "email_masked": mask_email(email) if email else None,
            "has_password": creds is not None and creds.password_hash is not None,
        }

    def on_contact_changed(self, event: DomainEvent) -> None:
        """Outbox handler: warn the address the account had before. Retried when MSG91 fails."""
        address = self.contact_changes.notice_address(uuid.UUID(str(event.payload["change_id"])))
        if address is None:
            return
        changed = "email address" if event.payload["kind"] == "email" else "mobile number"
        if not self.email_sender.send_notice(address, changed):
            logger.warning("contact_notice_not_sent", extra={"why": "no email template"})

    def rotate_refresh(self) -> RotateRefreshToken:
        return RotateRefreshToken(self.sessions, self._uow(), self.tokens)

    def logout(self) -> Logout:
        return Logout(self.sessions)

    def logout_everywhere(self) -> LogoutEverywhere:
        return LogoutEverywhere(self.sessions)

    def delete_with_otp(self) -> RequestDeletionWithOtp:
        return RequestDeletionWithOtp(
            self._uow(), self.clock, self.pepper, self.deletion().request,
            user_for_email=self._user_for_email, email_hash=self._email_hash,
        )  # fmt: skip

    def _email_hash(self, raw_email: str) -> bytes:
        return hash_email(normalise_email(raw_email), self.pepper)

    def _user_for_email(self, raw_email: str) -> uuid.UUID | None:
        with self._uow() as uow:
            return uow.credentials.user_for_email(self._email_hash(raw_email))

    def get_me(self) -> GetMe:
        return GetMe(self._uow())

    def toggle_roles(self) -> ToggleRoles:
        return ToggleRoles(self._uow())

    def set_reviewer(self) -> SetReviewer:
        return SetReviewer(self._uow())

    def set_skills(self) -> SetSkills:
        return SetSkills(self._uow(), SqlKnownCategories(self.session_factory))

    def update_profile(self) -> UpdateProfile:
        return UpdateProfile(self._uow(), SqlLiveCities(self.session_factory), self.address_cipher)

    def set_avatar(self) -> SetAvatar:
        assert self.avatar_files is not None, "composition wires identity.avatar_files"
        return SetAvatar(self._uow(), self.avatar_files)

    def remove_profile_parts(self) -> RemoveProfileParts:
        assert self.avatar_files is not None, "composition wires identity.avatar_files"
        return RemoveProfileParts(self._uow(), self.avatar_files)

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
        return AccountDeletion(self._uow(), self.clock, self.is_suspended, self.evidence_about)

    # -- announcements (A9): who is in a city, or has a role
    def audience(
        self, city: str | None, role: str | None, after: uuid.UUID | None, limit: int
    ) -> list[uuid.UUID]:
        return city_audience(self.session_factory, city, role, after, limit)

    def audience_size(self, city: str | None, role: str | None) -> int:
        return city_audience_size(self.session_factory, city, role)

    def is_active(self, user_id: uuid.UUID) -> bool | None:
        """Can still get a message; None = no such account."""
        with self._uow() as uow:
            try:
                status = uow.users.get(user_id).status
            except NotFound:
                return None
        return status in (AccountStatus.ACTIVE, AccountStatus.SUSPENDED)

    def display_name_of(self, user_id: uuid.UUID) -> str | None:
        """For "New message from ..."; None = no such account."""
        with self._uow() as uow:
            try:
                return uow.users.get(user_id).display_name
            except NotFound:
                return None

    def notes(self) -> StaffNotes:
        return StaffNotes(self.session_factory, self.clock)

    def holds(self) -> LegalHolds:
        return LegalHolds(self._uow(), self.clock)

    def held_by_evidence(self, user_id: uuid.UUID) -> str | None:
        assert self.evidence_about is not None
        return self.evidence_about([user_id]).get(user_id)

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

    def staff_roles(self, user_id: uuid.UUID) -> frozenset[str]:
        """Staff roles that count right now; none while staff have suspended the account."""
        from sqlalchemy import text

        with self.session_factory() as s:
            roles = frozenset(
                s.execute(
                    text(
                        "SELECT r.role FROM identity.user_roles r "
                        "JOIN identity.users u ON u.id = r.user_id "
                        "WHERE r.user_id = :u AND r.role = ANY(:staff) AND u.status <> 'deleted'"
                    ),
                    {"u": user_id, "staff": sorted(STAFF_ROLES)},
                ).scalars()
            )
        assert self.suspended_by_staff is not None, "wire suspended_by_staff (composition root)"
        return frozenset() if roles and self.suspended_by_staff(user_id) else roles

    def joined_at(self, user_id: uuid.UUID) -> datetime | None:
        """When the account was made (F5.5: referral codes only in the first days)."""
        from sqlalchemy import text

        with self.session_factory() as s:
            row = s.execute(
                text("SELECT created_at FROM identity.users WHERE id = :u"), {"u": user_id}
            ).first()
            return row[0] if row else None

    def id_approved(self, user_id: uuid.UUID) -> bool:
        """Is this person's ID verified? (Payments: referrals count on a checked ID.)"""
        with self.session_factory() as s:
            return self.gateway(s).get_badges(user_id).kyc_verified

    def phone_for_payment(self, user_id: uuid.UUID) -> str:
        """The payer's own number, for a payment gateway that requires one. Never logged."""
        with self.session_factory() as s:
            phone_enc = SqlUsers(s).get(user_id).phone_enc
        if not phone_enc:
            raise PhoneNeeded("add your mobile number first (Settings)")
        return self.cipher.decrypt(phone_enc)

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


def _build_email_sender(settings: Settings) -> EmailCodeSender:
    if settings.email_provider == "console":
        return ConsoleEmailCodeSender(echo=settings.app_env != "test")
    if settings.email_provider == "msg91":
        return Msg91EmailCodeSender(
            settings.msg91_auth_key,
            settings.msg91_email_domain,
            settings.msg91_email_from,
            settings.msg91_email_template_id,
            settings.msg91_email_from_name,
            notice_template_id=settings.msg91_email_notice_template_id,
        )
    raise RuntimeError(f"unknown EMAIL_PROVIDER={settings.email_provider!r}")


def build_identity(settings: Settings, session_factory: sessionmaker[Session]) -> IdentityServices:
    clock = SystemClock()
    return IdentityServices(
        session_factory=session_factory,
        pepper=settings.phone_pepper.encode("utf-8"),
        cipher=AesGcmPhoneCipher(settings.pii_key_b64),
        tokens=JwtAccessTokens(settings.jwt_secret, clock),
        sender=_build_sender(settings),
        email_cipher=AesGcmEmailCipher(settings.pii_key_b64),
        address_cipher=AesGcmAddressCipher(settings.pii_key_b64),
        second_step_cipher=AesGcmSecondStepCipher(settings.pii_key_b64),
        second_step_required=settings.staff_second_step,
        second_step_issuer=(
            "Gigssy staff"
            if settings.app_env == "production"
            else f"Gigssy staff ({settings.app_env})"
        ),
        # Tests create thousands of accounts: cheap settings there, real cost everywhere else.
        hasher=LimitedPasswords(
            Argon2Passwords(1, 1024, 1) if settings.app_env == "test" else Argon2Passwords(),
            settings.password_hash_parallel,
        ),
        clock=clock,
        otp_channel=OtpChannel(settings.otp_channel),
        email_sender=_build_email_sender(settings),
        widget_verifier=(
            Msg91WidgetVerifier(settings.msg91_auth_key) if settings.msg91_widget else None
        ),
    )
