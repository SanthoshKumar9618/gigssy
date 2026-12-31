"""Identity bounded context: UserAccount aggregate, OTP challenge, sessions, consents."""

from __future__ import annotations

import hashlib
import hmac
import re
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


class InvalidCredentials(DomainError):
    """Wrong identifier or password. One message for both, so nobody can probe which
    phones or emails have accounts."""

    code = "INVALID_CREDENTIALS"
    http_status = 401

    # Why it failed, for the API terminal in local dev only. Never sent to the client:
    # the response is identical for every reason.
    NO_ACCOUNT = "no account with this phone/email in this database"
    NO_PASSWORD = "the account has no password yet (made by OTP login): sign up or reset"
    WRONG_PASSWORD = "wrong password"
    DELETED = "the account is deleted"

    def __init__(self, message: str = "", reason: str = "") -> None:
        super().__init__(message)
        self.reason = reason


class LoginLocked(DomainError):
    code = "LOGIN_LOCKED"
    http_status = 429


class WeakPassword(DomainError):
    code = "WEAK_PASSWORD"
    http_status = 422


class InvalidEmail(DomainError):
    code = "INVALID_EMAIL"
    http_status = 422


class InvalidPhone(DomainError):
    code = "INVALID_PHONE"
    http_status = 422


class AccountExists(Conflict):
    """Sign-up for a phone that already has a password: sign in (or reset) instead."""

    code = "ACCOUNT_EXISTS"


class EmailTaken(Conflict):
    code = "EMAIL_TAKEN"


class NameLocked(Conflict):
    """The badge says "this name was checked against an ID", so the name can't move away
    from it. To change it, staff remove the verification and the person verifies again."""

    code = "NAME_LOCKED"


class PhoneTaken(Conflict):
    """Email sign-up with a mobile number another account already has. While phones are
    not checked by SMS, the first account keeps the number; checking it later decides."""

    code = "PHONE_TAKEN"


class PhoneNeeded(Conflict):
    """The account lost its number (it is someone else's now) and the bank asks for one."""

    code = "PHONE_NEEDED"


class SmsCodesOff(DomainError):
    """OTP_CHANNEL=email: codes go by email until SMS (DLT) is ready, so the phone-code
    endpoints refuse honestly instead of pretending to send a text."""

    code = "SMS_CODES_OFF"
    http_status = 503


class OtpChannel(StrEnum):
    """Where one-time codes go. Owner, 12 Dec 2026: email (MSG91) until DLT is approved."""

    SMS = "sms"
    EMAIL = "email"


# Password rules (owner's decision, 4 Dec 2026; replaces the earlier NIST length-only rule):
# 8-64 characters, no spaces, at least one A-Z, a-z, 0-9 and special character, not a common
# password, not the phone number or the email's username. Passwords are case-sensitive
# (Argon2 compares exact bytes). Old passwords keep working: rules apply when one is SET.
PASSWORD_MIN = 8
PASSWORD_MAX = 64
LOGIN_MAX_FAILURES = 5
LOGIN_LOCK = timedelta(minutes=15)
_COMMON_PASSWORDS = frozenset(
    {
        "password", "password1", "password123", "12345678", "123456789", "1234567890",
        "qwerty123", "qwertyuiop", "iloveyou", "11111111", "00000000", "abcd1234",
        "gigssy123", "gigssy@123", "welcome123", "india123", "admin123",
        # common ones that pass the character rules (compared lower-cased)
        "password@123", "password@1", "p@ssw0rd", "p@ssword1", "admin@123", "welcome@123",
        "qwerty@123", "india@123", "abc@1234", "abcd@1234", "test@123", "test@1234",
        "user@123", "pass@123", "pass@1234", "gigssy@1234", "changeme@1", "letmein@1",
    }
)  # fmt: skip
PASSWORD_RULES_TEXT = (
    "8-64 characters, no spaces, with an uppercase letter, a lowercase letter, a number and "
    "a special character (like @ # $ % & !), not a common password, and not your phone "
    "number or email name"
)
# Email rules (owner, 4 Dec 2026): required at sign-up, exactly one @, a real-looking domain
# (labels of letters/digits/hyphens, a 2+ letter ending like .com or .in), no spaces, at most
# 254 characters, one account per email. Stored and compared lower-cased (whole address):
# providers treat Asha@ and asha@ as the same inbox, so they must be the same account.
_EMAIL_RE = re.compile(
    r"^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]{1,64}"
    r"@(?=.{1,253}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$"
)
# Phone rules (owner, 4 Dec 2026): an Indian mobile, 10 digits starting 6-9; "+91" may be
# typed in front or left out. Nothing else (no letters, spaces or dashes) reaches the server:
# the app strips formatting first. Stored as E.164 (+91XXXXXXXXXX), hashed + encrypted.
_PHONE_RE = re.compile(r"^(?:\+91)?([6-9]\d{9})$")


def normalise_indian_phone(raw: str) -> str:
    """'9876543210' or '+919876543210' -> '+919876543210'; anything else is refused."""
    match = _PHONE_RE.match(raw.strip())
    if match is None:
        raise InvalidPhone("enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9")
    return "+91" + match.group(1)


def normalise_email(raw: str) -> str:
    email = raw.strip().lower()
    local = email.split("@")[0]
    if (
        len(email) > 254
        or not _EMAIL_RE.match(email)
        or local.startswith(".")
        or local.endswith(".")
        or ".." in local
    ):
        raise InvalidEmail("that doesn't look like an email address (like name@gmail.com)")
    return email


def password_problems(password: str) -> list[str]:
    """The character rules this password breaks, in plain words ([] = all met)."""
    problems = []
    if not PASSWORD_MIN <= len(password) <= PASSWORD_MAX:
        problems.append(f"{PASSWORD_MIN} to {PASSWORD_MAX} characters")
    if any(ch.isspace() for ch in password):
        problems.append("no spaces")
    if not any("A" <= ch <= "Z" for ch in password):
        problems.append("an uppercase letter (A-Z)")
    if not any("a" <= ch <= "z" for ch in password):
        problems.append("a lowercase letter (a-z)")
    if not any("0" <= ch <= "9" for ch in password):
        problems.append("a number (0-9)")
    if not any(not ch.isalnum() and not ch.isspace() for ch in password):
        problems.append("a special character (like @ # $ % & !)")
    return problems


def mask_email(email: str) -> str:
    """'asha.rao@example.com' -> 'a***@example.com': enough to recognise, safe to show/log."""
    name, _, domain = email.partition("@")
    return f"{name[:1]}***@{domain}"


def check_password_policy(password: str, phone_e164: str | None, email: str | None) -> None:
    problems = password_problems(password)
    if problems:
        raise WeakPassword("the password needs " + ", ".join(problems))
    lowered = password.lower()
    if lowered in _COMMON_PASSWORDS:
        raise WeakPassword("this is one of the most common passwords; pick something else")
    digits = phone_e164.removeprefix("+91") if phone_e164 else None
    name = email.split("@")[0].lower() if email else ""
    if (digits and digits in password) or (len(name) >= 3 and name in lowered):
        raise WeakPassword("don't use your phone number or email name in the password")


@dataclass
class Credentials:
    """Email + password login for one account (identity.credentials). The phone, proved by
    OTP at sign-up, stays the account's anchor; this row is optional."""

    user_id: uuid.UUID
    email_hash: bytes | None = None
    email_enc: bytes | None = None
    password_hash: str | None = None
    failed_attempts: int = 0
    locked_until: datetime | None = None
    password_changed_at: datetime | None = None
    # Set when a code sent to this email was entered (email sign-up / reset by email).
    email_verified_at: datetime | None = None

    def ensure_not_locked(self, now: datetime) -> None:
        if self.locked_until is not None and now < self.locked_until:
            raise LoginLocked("too many wrong passwords; try again in 15 minutes or reset it")

    def record_failure(self, now: datetime) -> None:
        self.failed_attempts += 1
        if self.failed_attempts >= LOGIN_MAX_FAILURES:
            self.locked_until = now + LOGIN_LOCK
            self.failed_attempts = 0

    def record_success(self) -> None:
        self.failed_attempts = 0
        self.locked_until = None

    def set_email(self, email_hash: bytes, email_enc: bytes, proved_at: datetime | None) -> None:
        self.email_hash, self.email_enc = email_hash, email_enc
        self.email_verified_at = proved_at

    def set_password(self, password_hash: str, now: datetime) -> None:
        self.password_hash = password_hash
        self.password_changed_at = now
        self.record_success()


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
    # ``phone_hash`` is the target's lookup hash: hash_phone() for SMS, hash_email() for
    # email (prefixed, so the two can never be equal).
    channel: OtpChannel = OtpChannel.SMS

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
BIO_MAX = 500
# The name an account gets when it was created by phone OTP without one. While an account
# still has it (or has no city), the app shows the "name + city" onboarding step first.
PLACEHOLDER_NAME = "Gigssy User"
PROFILE_PARTS = frozenset({"photo", "name", "bio"})


ADDRESS_LIMITS = {"line": 200, "city": 80, "state": 60}
_PINCODE = re.compile(r"[1-9][0-9]{5}")


@dataclass(frozen=True)
class ProfileAddress:
    """Optional home address, anywhere in India. Every part may be empty; private to its owner."""

    line: str = ""
    city: str = ""
    state: str = ""
    pincode: str = ""

    def cleaned(self) -> ProfileAddress:
        """Tidied copy, or DomainError. Indian PIN codes are 6 digits and never start with 0."""
        parts = {k: " ".join(getattr(self, k).split()) for k in ADDRESS_LIMITS}
        for name, limit in ADDRESS_LIMITS.items():
            if len(parts[name]) > limit:
                raise DomainError(f"address {name} must be at most {limit} characters")
        pin = "".join(self.pincode.split())
        if pin and not _PINCODE.fullmatch(pin):
            raise DomainError("PIN code must be 6 digits")
        return ProfileAddress(pincode=pin, **parts)

    @property
    def is_empty(self) -> bool:
        return not (self.line or self.city or self.state or self.pincode)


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
    # False for accounts made by email sign-up while SMS codes are off: the person typed the
    # number, nobody proved it. Phone-code sign-in sets it True.
    phone_verified: bool = True
    # Encrypted ``ProfileAddress`` JSON; None = not given. Never in the public profile.
    address_enc: bytes | None = None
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

    @property
    def profile_complete(self) -> bool:
        """True once the person has given a real name, a home city (F1 onboarding) and a
        profile photo (29 Dec 2026; before, only the app asked for it)."""
        return (
            self.display_name.strip() != PLACEHOLDER_NAME
            and self.home_city_code is not None
            and self.avatar_media_id is not None
        )

    def update_profile(
        self,
        live_cities: set[str],
        display_name: str | None = None,
        home_city_code: str | None = None,
        bio: str | None = None,
    ) -> None:
        """PATCH /me. ``None`` leaves a field as it is; an empty bio clears it. The city must
        be one Gigssy is live in, and nobody can pick the placeholder name."""
        if display_name is not None:
            name = " ".join(display_name.split())
            if not 2 <= len(name) <= 80:
                raise DomainError("name must be 2 to 80 characters")
            if name.casefold() == PLACEHOLDER_NAME.casefold():
                raise DomainError("please enter your own name")
            if (
                self.kyc_status is KycBadgeStatus.VERIFIED
                and name.casefold() != " ".join(self.display_name.split()).casefold()
            ):
                raise NameLocked("your ID is verified under this name")
            self.display_name = name
        if home_city_code is not None:
            if home_city_code not in live_cities:
                raise DomainError(f"Gigssy is not live in {home_city_code} yet")
            self.home_city_code = home_city_code
        if bio is not None:
            text = bio.strip()
            if len(text) > BIO_MAX:
                raise DomainError(f"bio must be at most {BIO_MAX} characters")
            self.bio = text or None

    def set_phone(self, phone_hash: bytes, phone_enc: bytes) -> None:
        """A new number, just proved with a code."""
        self.phone_hash, self.phone_enc, self.phone_verified = phone_hash, phone_enc, True

    def remove_phone(self, random_hash: bytes) -> None:
        """The number is someone else's. The account goes on with its email sign-in."""
        self.phone_hash, self.phone_enc, self.phone_verified = random_hash, b"", False

    def clear_profile(self, parts: set[str]) -> uuid.UUID | None:
        """Staff remove an offensive photo, name or bio (A7). The account goes on; without a name
        or a photo the profile is unfinished, so the app asks for a new one at its next start.
        Returns the photo whose file can be deleted."""
        if not parts or not parts <= PROFILE_PARTS:
            raise DomainError("say what to remove: photo, name or bio")
        if self.status is AccountStatus.DELETED:
            raise Conflict("this account is already erased")
        present = {
            "photo": self.avatar_media_id is not None,
            "name": self.display_name != PLACEHOLDER_NAME,
            "bio": self.bio is not None,
        }
        if gone := sorted(p for p in parts if not present[p]):
            raise Conflict(f"already empty: {', '.join(gone)}")
        if "name" in parts and self.kyc_status is KycBadgeStatus.VERIFIED:
            raise Conflict("this name was checked with an ID, so it can't be removed")
        if "name" in parts:
            self.display_name = PLACEHOLDER_NAME
        if "bio" in parts:
            self.bio = None
        self._events.append(
            DomainEvent(
                "ProfilePartsRemoved",
                self.id,
                {"user_id": str(self.id), "parts": ",".join(sorted(parts))},
            )
        )
        return self.set_avatar(None) if "photo" in parts else None

    def set_avatar(self, media_id: uuid.UUID | None) -> uuid.UUID | None:
        """Profile photo (an ``avatar`` upload the caller owns; checked by the use case).
        ``None`` removes it. Returns the photo it replaced, so that file can be deleted."""
        old = self.avatar_media_id
        self.avatar_media_id = media_id
        return old if old != media_id else None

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

    def cancel_deletion(self, suspended: bool) -> None:
        """The user changed their mind inside the 7-day undo window. ``suspended`` is Safety's
        answer now: a pending deletion replaced that status, so it can't be read from here."""
        if self.status is not AccountStatus.DELETION_PENDING:
            raise Conflict("no deletion is pending")
        self.status = AccountStatus.SUSPENDED if suspended else AccountStatus.ACTIVE

    def anonymise(self, random_hash: bytes) -> None:
        """DPDP right to erasure after 7-day undo window (doc 4)."""
        self.display_name = "Deleted user"
        self.phone_hash = random_hash
        self.phone_enc = b""
        self.address_enc = None
        self.bio = None
        self.avatar_media_id = None
        self.skills.clear()
        self.status = AccountStatus.DELETED
