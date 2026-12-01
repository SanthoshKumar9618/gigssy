"""Identity bounded context: UserAccount aggregate, OTP challenge, sessions, consents."""

from __future__ import annotations

import hashlib
import hmac
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from enum import StrEnum

from gigssy.shared.kernel import Conflict, DomainError, DomainEvent, Forbidden


class UserRole(StrEnum):
    FREELANCER = "freelancer"
    CLIENT = "client"
    REVIEWER = "reviewer"
    ADMIN = "admin"


class AccountStatus(StrEnum):
    ACTIVE = "active"
    SUSPENDED = "suspended"
    DELETION_PENDING = "deletion_pending"
    DELETED = "deleted"


class KycBadgeStatus(StrEnum):
    NONE = "none"
    IN_REVIEW = "in_review"
    VERIFIED = "verified"
    REJECTED = "rejected"


class PoliceBadgeStatus(StrEnum):
    NONE = "none"
    IN_REVIEW = "in_review"
    CLEARED = "cleared"
    REJECTED = "rejected"
    EXPIRED = "expired"


class ConsentPurpose(StrEnum):
    TERMS = "terms"
    PRIVACY = "privacy"
    KYC_PROCESSING = "kyc_processing"
    LOCATION = "location"
    MARKETING = "marketing"


class InvalidOtp(DomainError):
    code = "INVALID_OTP"
    http_status = 401


class OtpRateLimited(DomainError):
    code = "OTP_RATE_LIMITED"
    http_status = 429


class RefreshTokenReused(Forbidden):
    code = "SESSION_REVOKED"


class SessionInvalid(DomainError):
    """Refresh token unknown or expired: the app must log in again with OTP."""

    code = "SESSION_INVALID"
    http_status = 401


# Doc 3: OTP request limits (3 per phone per 10 min, 10 per IP per hour).
OTP_LIMIT_PER_PHONE = 3
OTP_PHONE_WINDOW = timedelta(minutes=10)
OTP_LIMIT_PER_IP = 10
OTP_IP_WINDOW = timedelta(hours=1)


@dataclass
class OtpChallenge:
    id: uuid.UUID
    phone_hash: bytes
    code_hash: bytes
    expires_at: datetime
    attempts: int = 0
    consumed_at: datetime | None = None
    requested_at: datetime | None = None
    request_ip: str | None = None

    def verify(self, code: str, now: datetime, pepper: bytes) -> None:
        if self.consumed_at is not None:
            raise InvalidOtp("otp already used")
        if now > self.expires_at:
            raise InvalidOtp("otp expired")
        if self.attempts >= 5:
            raise OtpRateLimited("too many otp attempts")
        self.attempts += 1
        candidate = hmac.new(pepper, code.encode("utf-8"), hashlib.sha256).digest()
        if not hmac.compare_digest(candidate, self.code_hash):
            raise InvalidOtp("otp mismatch")
        self.consumed_at = now


MAX_SKILLS = 10


@dataclass
class UserAccount:
    """Aggregate root for Identity (doc 6). Badges change only via Trust events (BR-10)."""

    id: uuid.UUID
    phone_hash: bytes
    phone_enc: bytes
    display_name: str
    home_city_code: str | None = None
    avatar_media_id: uuid.UUID | None = None
    bio: str | None = None
    status: AccountStatus = AccountStatus.ACTIVE
    kyc_status: KycBadgeStatus = KycBadgeStatus.NONE
    police_status: PoliceBadgeStatus = PoliceBadgeStatus.NONE
    roles: set[UserRole] = field(default_factory=lambda: {UserRole.FREELANCER, UserRole.CLIENT})
    skills: set[str] = field(default_factory=set)
    rating_avg: float | None = None
    rating_count: int = 0
    jobs_done: int = 0
    version: int = 1
    _events: list[DomainEvent] = field(default_factory=list, repr=False)

    def __post_init__(self) -> None:
        if not 2 <= len(self.display_name.strip()) <= 80:
            raise DomainError("display_name must be 2..80 chars")

    def pull_events(self) -> list[DomainEvent]:
        events, self._events = self._events, []
        return events

    def apply_kyc_decision(self, outcome: str) -> None:
        """React to Trust KycDecided event (BR-10)."""
        target = KycBadgeStatus.VERIFIED if outcome == "approved" else KycBadgeStatus.REJECTED
        if self.kyc_status == target:
            return
        self.kyc_status = target
        self._events.append(
            DomainEvent(
                "BadgeChanged", self.id, {"user_id": str(self.id), "kyc_status": target.value}
            )
        )

    def mark_kyc_in_review(self) -> None:
        """React to Trust KycSubmitted: show 'in review' while a reviewer looks at it."""
        if self.kyc_status is not KycBadgeStatus.VERIFIED:
            self.kyc_status = KycBadgeStatus.IN_REVIEW

    def apply_police_decision(self, outcome: str) -> None:
        """React to Trust PoliceCheckDecided ('cleared' | 'rejected' | 'expired')."""
        self.police_status = PoliceBadgeStatus(outcome)

    def set_roles(self, roles: set[UserRole]) -> None:
        """Toggle "Find work" / "Need help". Staff roles are granted by admins, never here,
        and are kept as they are (toggling must never remove 'reviewer' or 'admin')."""
        app_roles = {UserRole.FREELANCER, UserRole.CLIENT}
        if not roles or not roles.issubset(app_roles):
            raise DomainError("user may only toggle freelancer/client roles")
        self.roles = set(roles) | (self.roles - app_roles)

    def set_skills(self, codes: set[str], known: set[str]) -> None:
        """Categories the freelancer works in. Drives job alerts (no skills = all categories)."""
        if len(codes) > MAX_SKILLS:
            raise DomainError(f"at most {MAX_SKILLS} skills")
        unknown = sorted(codes - known)
        if unknown:
            raise DomainError(f"unknown categories: {', '.join(unknown)}")
        self.skills = set(codes)

    def set_public_stats(
        self, rating_avg: float | None, rating_count: int, jobs_done: int | None = None
    ) -> None:
        """Denormalised read fields (doc 4), recomputed from Reviews / Jobs, never +1."""
        self.rating_avg = rating_avg
        self.rating_count = rating_count
        if jobs_done is not None:
            self.jobs_done = jobs_done

    def apply_suspension(self) -> None:
        """React to Safety's UserSuspended. A deleted / deleting account stays as it is."""
        if self.status is AccountStatus.ACTIVE:
            self.status = AccountStatus.SUSPENDED

    def apply_reinstatement(self) -> None:
        """React to Safety's UserReinstated (last active suspension ended)."""
        if self.status is AccountStatus.SUSPENDED:
            self.status = AccountStatus.ACTIVE

    def request_deletion(self, now: datetime) -> None:
        if self.status is AccountStatus.DELETION_PENDING:
            raise Conflict("deletion already requested")
        self.status = AccountStatus.DELETION_PENDING
        self._events.append(
            DomainEvent(
                "AccountDeletionRequested",
                self.id,
                {"user_id": str(self.id), "requested_at": now.isoformat()},
            )
        )

    def cancel_deletion(self) -> None:
        """The user changed their mind inside the 7-day undo window."""
        if self.status is not AccountStatus.DELETION_PENDING:
            raise Conflict("no deletion is pending")
        self.status = AccountStatus.ACTIVE

    def anonymise(self, random_hash: bytes) -> None:
        """DPDP right to erasure after 7-day undo window (doc 4)."""
        self.display_name = "Deleted user"
        self.phone_hash = random_hash
        self.phone_enc = b""
        self.bio = None
        self.avatar_media_id = None
        self.skills.clear()
        self.status = AccountStatus.DELETED
