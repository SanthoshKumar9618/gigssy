"""Identity use cases and ports."""

from __future__ import annotations

import hashlib
import hmac
import json
import secrets
import uuid
from collections.abc import Callable
from dataclasses import asdict, dataclass
from datetime import datetime, timedelta
from typing import Any, Protocol

from gigssy.modules.identity import PublicProfileDTO, UserBadgeStatusDTO
from gigssy.modules.identity.domain.models import (
    OTP_IP_WINDOW,
    OTP_LIMIT_PER_IP,
    OTP_LIMIT_PER_PHONE,
    OTP_PHONE_WINDOW,
    AccountStatus,
    InvalidOtp,
    OtpChallenge,
    OtpChannel,
    OtpRateLimited,
    PhoneTaken,
    ProfileAddress,
    RefreshTokenReused,
    SmsCodesOff,
    UserAccount,
    UserRole,
)
from gigssy.shared.kernel import Clock, Conflict, DomainError, DomainEvent, NotFound, new_id
from gigssy.shared.outbox import EventOutbox

OTP_TTL = timedelta(minutes=5)


# ---------------------------------------------------------------- ports
class UserRepository(Protocol):
    def get(self, user_id: uuid.UUID) -> UserAccount: ...
    def get_by_phone_hash(self, phone_hash: bytes) -> UserAccount | None: ...
    def save(self, user: UserAccount) -> None: ...


class OtpChallengeRepository(Protocol):
    def latest_for_phone(self, phone_hash: bytes) -> OtpChallenge: ...
    def save(self, challenge: OtpChallenge) -> None: ...
    def count_for_phone_since(self, phone_hash: bytes, since: datetime) -> int: ...
    def count_for_ip_since(self, request_ip: str, since: datetime) -> int: ...


class OtpSender(Protocol):
    def send(self, phone_e164: str, code: str) -> None: ...


class PhoneTokenVerifier(Protocol):
    def verified_number(self, access_token: str) -> str:
        """The number the vendor verified, digits with country code ("919876543210").
        Raises InvalidOtp for a bad or used token."""
        ...


class PhoneCipher(Protocol):
    """Reversible encryption for phone numbers at rest (doc 4: phone_enc, AES-GCM)."""

    def encrypt(self, plaintext: str) -> bytes: ...
    def decrypt(self, ciphertext: bytes) -> str: ...


class AccessTokenIssuer(Protocol):
    """Short-lived bearer tokens (doc 3: JWT, 15 min)."""

    @property
    def ttl_seconds(self) -> int: ...

    def issue(
        self, user_id: uuid.UUID, roles: frozenset[str], session_id: uuid.UUID | None = None
    ) -> str: ...


class SessionStore(Protocol):
    def create_session(
        self, user_id: uuid.UUID, family_id: uuid.UUID, token_hash: bytes
    ) -> uuid.UUID: ...
    def rotate_session(self, old_hash: bytes, new_hash: bytes) -> tuple[uuid.UUID, uuid.UUID]: ...
    def revoke_family(self, family_id: uuid.UUID) -> None: ...
    def revoke_by_token(self, token_hash: bytes) -> None: ...
    def revoke_all_for_user(self, user_id: uuid.UUID) -> None: ...


class IdentityUnitOfWork(Protocol):
    # Read-only properties (not plain attributes) so implementations may expose narrower
    # types, e.g. SqlUsers: Protocol attributes are invariant, properties are covariant.
    @property
    def users(self) -> UserRepository: ...
    @property
    def challenges(self) -> OtpChallengeRepository: ...
    @property
    def outbox(self) -> EventOutbox: ...

    def __enter__(self) -> IdentityUnitOfWork: ...
    def __exit__(self, *exc: object) -> None: ...
    def commit(self) -> None: ...


# ---------------------------------------------------------------- helpers
def hash_phone(phone_e164: str, pepper: bytes) -> bytes:
    """Deterministic HMAC for lookups (``users.phone_hash``). Not reversible."""
    return hmac.new(pepper, phone_e164.strip().encode("utf-8"), hashlib.sha256).digest()


def hash_refresh_token(raw: str) -> bytes:
    """Only the SHA-256 of a refresh token is stored; the raw token lives on the device."""
    return hashlib.sha256(raw.encode("utf-8")).digest()


# ---------------------------------------------------------------- commands / DTOs
@dataclass(frozen=True)
class RequestOtpCmd:
    phone_e164: str
    request_ip: str | None = None


@dataclass(frozen=True)
class VerifyOtpCmd:
    phone_e164: str
    code: str
    display_name: str = "Gigssy User"
    city_code: str | None = None  # None = not asked yet; the app's profile step asks


@dataclass(frozen=True)
class TokenPairDTO:
    user_id: uuid.UUID
    access_token: str
    refresh_token: str
    expires_in: int = 900


def _issue_pair(
    tokens: AccessTokenIssuer,
    user_id: uuid.UUID,
    roles: frozenset[str],
    refresh_raw: str,
    session_id: uuid.UUID,
) -> TokenPairDTO:
    return TokenPairDTO(
        user_id=user_id,
        access_token=tokens.issue(user_id, roles, session_id),
        refresh_token=refresh_raw,
        expires_in=tokens.ttl_seconds,
    )


# ---------------------------------------------------------------- one-time codes
def issue_code(
    uow: IdentityUnitOfWork,
    clock: Clock,
    pepper: bytes,
    target_hash: bytes,
    request_ip: str | None,
    channel: OtpChannel,
) -> tuple[OtpChallenge, str]:
    """Create and store a 6-digit code for one target (a phone or an email hash) and return
    it for sending. Doc 3 abuse limits are checked in the same transaction as the insert:
    3 codes per target per 10 minutes, 10 per IP per hour (both channels count)."""
    now = clock.now()
    code = f"{secrets.randbelow(900000) + 100000}"
    challenge = OtpChallenge(
        id=new_id(),
        phone_hash=target_hash,
        code_hash=hmac.new(pepper, code.encode("utf-8"), hashlib.sha256).digest(),
        expires_at=now + OTP_TTL,
        requested_at=now,
        request_ip=request_ip,
        channel=channel,
    )
    with uow:
        if (
            uow.challenges.count_for_phone_since(target_hash, now - OTP_PHONE_WINDOW)
            >= OTP_LIMIT_PER_PHONE
        ):
            raise OtpRateLimited("too many codes asked for; try again in 10 minutes")
        if (
            request_ip is not None
            and uow.challenges.count_for_ip_since(request_ip, now - OTP_IP_WINDOW)
            >= OTP_LIMIT_PER_IP
        ):
            raise OtpRateLimited("too many codes asked for from this network; try later")
        uow.challenges.save(challenge)
        uow.commit()
    return challenge, code


def consume_code(
    uow: IdentityUnitOfWork, clock: Clock, pepper: bytes, target_hash: bytes, code: str
) -> None:
    """Check the latest code for this target and use it up, in its own transaction. The
    attempt counter is saved even when the code is wrong (5 tries, then a new code). No code
    ever sent = the same 401 as a wrong code, so nothing is revealed."""
    with uow:
        try:
            challenge = uow.challenges.latest_for_phone(target_hash)
        except NotFound:
            raise InvalidOtp("wrong or expired code") from None
        try:
            challenge.verify(code, clock.now(), pepper)
        finally:
            uow.challenges.save(challenge)
            uow.commit()


# ---------------------------------------------------------------- use cases
@dataclass
class RequestOtp:
    """Text a code to a phone. ``sms_on`` is False while OTP_CHANNEL=email (DLT not
    approved yet): then it refuses with 503 SMS_CODES_OFF instead of pretending to send."""

    uow: IdentityUnitOfWork
    sender: OtpSender
    clock: Clock
    pepper: bytes
    sms_on: bool = True

    def __call__(self, cmd: RequestOtpCmd) -> uuid.UUID:
        if not self.sms_on:
            raise SmsCodesOff("codes by text message are switched off for now; use your email")
        challenge, code = issue_code(
            self.uow,
            self.clock,
            self.pepper,
            hash_phone(cmd.phone_e164, self.pepper),
            cmd.request_ip,
            OtpChannel.SMS,
        )
        # Sent after commit: never call a vendor inside a DB transaction (doc 4).
        self.sender.send(cmd.phone_e164, code)
        return challenge.id


@dataclass
class SwapWidgetToken:
    """MSG91 widget: the app sent and checked the code with MSG91 and holds a token. Ask MSG91
    which number that token proves, then give the app one of our own one-time codes for it.

    Sign-in and sign-up then take that code exactly like a texted one (5 minutes, one use, same
    limits), so nothing after this step trusts the app or knows about the widget."""

    uow: IdentityUnitOfWork
    verifier: PhoneTokenVerifier | None  # None = MSG91_WIDGET is off
    clock: Clock
    pepper: bytes

    def __call__(self, phone_e164: str, access_token: str, request_ip: str | None) -> str:
        if self.verifier is None:
            raise SmsCodesOff("codes by text message are switched off for now; use your email")
        # Before any DB work: never call a vendor inside a transaction (doc 4).
        proved = self.verifier.verified_number(access_token)
        # Without this check, a token for your own phone would open anyone's account.
        if proved != phone_e164.removeprefix("+"):
            raise InvalidOtp("wrong or expired code")
        _, code = issue_code(
            self.uow,
            self.clock,
            self.pepper,
            hash_phone(phone_e164, self.pepper),
            request_ip,
            OtpChannel.SMS,
        )
        return code


@dataclass
class VerifyOtp:
    uow: IdentityUnitOfWork
    sessions: SessionStore
    clock: Clock
    pepper: bytes
    cipher: PhoneCipher
    tokens: AccessTokenIssuer

    def __call__(self, cmd: VerifyOtpCmd) -> TokenPairDTO:
        phone_h = hash_phone(cmd.phone_e164, self.pepper)
        with self.uow:
            challenge = self.uow.challenges.latest_for_phone(phone_h)
            try:
                challenge.verify(cmd.code, self.clock.now(), self.pepper)
            finally:
                # Persist the attempt counter even when the code is wrong (brute-force guard).
                self.uow.challenges.save(challenge)
                self.uow.commit()

        with self.uow:
            user = self.uow.users.get_by_phone_hash(phone_h)
            if user is not None and not user.phone_verified:
                # Made by email sign-up with this number typed, never proved. A texted code
                # must not open someone else's account; who keeps the number is decided when
                # phone checks are switched on (see docs: "phone verification later").
                raise PhoneTaken("this mobile number is used by an account that uses email")
            if user is None:
                user = UserAccount(
                    id=new_id(),
                    phone_hash=phone_h,
                    phone_enc=self.cipher.encrypt(cmd.phone_e164),
                    display_name=cmd.display_name,
                    home_city_code=cmd.city_code,
                )
                self.uow.outbox.add(
                    [
                        DomainEvent(
                            "UserRegistered",
                            user.id,
                            {"user_id": str(user.id), "city": cmd.city_code},
                        )
                    ]
                )
            self.uow.users.save(user)
            self.uow.commit()

        refresh_raw = secrets.token_urlsafe(32)
        session_id = new_id()
        self.sessions.create_session(user.id, session_id, hash_refresh_token(refresh_raw))
        return _issue_pair(
            self.tokens, user.id, frozenset(r.value for r in user.roles), refresh_raw, session_id
        )


@dataclass
class RotateRefreshToken:
    """Doc 3: refresh tokens rotate on every use; reusing an old one revokes the family."""

    sessions: SessionStore
    uow: IdentityUnitOfWork
    tokens: AccessTokenIssuer

    def __call__(self, refresh_token: str) -> TokenPairDTO:
        new_raw = secrets.token_urlsafe(32)
        user_id, session_id = self.sessions.rotate_session(
            hash_refresh_token(refresh_token), hash_refresh_token(new_raw)
        )
        with self.uow:
            user = self.uow.users.get(user_id)
        # A pending deletion may still refresh: the user must be able to open the app and
        # press "cancel deletion" during the 7-day undo window.
        if user.status not in {AccountStatus.ACTIVE, AccountStatus.DELETION_PENDING}:
            raise RefreshTokenReused("account is not active")
        return _issue_pair(
            self.tokens, user_id, frozenset(r.value for r in user.roles), new_raw, session_id
        )


@dataclass
class Logout:
    sessions: SessionStore

    def __call__(self, refresh_token: str) -> None:
        self.sessions.revoke_by_token(hash_refresh_token(refresh_token))


@dataclass
class LogoutEverywhere:
    """Sign out on every phone: all refresh tokens of the account are revoked, so each
    device is signed out when its short-lived access token runs out."""

    sessions: SessionStore

    def __call__(self, user_id: uuid.UUID) -> None:
        self.sessions.revoke_all_for_user(user_id)


@dataclass
class RequestDeletionWithOtp:
    """Google Play: people must be able to ask for deletion WITHOUT the app. The public web
    page sends the phone or email + the code we sent there; the code proves it is theirs, then
    it is the same 7-day request as in the app (signing in inside 7 days undoes it)."""

    uow: IdentityUnitOfWork
    clock: Clock
    pepper: bytes
    request_deletion: Callable[[uuid.UUID], Any]  # AccountDeletion.request
    # email -> account id (identity.credentials); wired with the email lookup
    user_for_email: Callable[[str], uuid.UUID | None] | None = None
    email_hash: Callable[[str], bytes] | None = None

    def __call__(self, target: str, code: str) -> Any:
        """``target`` is a phone in E.164 or an email (has '@')."""
        if "@" in target:
            assert self.email_hash is not None and self.user_for_email is not None
            consume_code(self.uow, self.clock, self.pepper, self.email_hash(target), code)
            user_id = self.user_for_email(target)
            with self.uow:
                user = None if user_id is None else self.uow.users.get(user_id)
        else:
            phone_h = hash_phone(target, self.pepper)
            consume_code(self.uow, self.clock, self.pepper, phone_h, code)
            with self.uow:
                user = self.uow.users.get_by_phone_hash(phone_h)
        if user is None or user.status is AccountStatus.DELETED:
            raise NotFound("account")
        return self.request_deletion(user.id)


@dataclass
class GetMe:
    uow: IdentityUnitOfWork

    def __call__(self, user_id: uuid.UUID) -> UserAccount:
        with self.uow:
            return self.uow.users.get(user_id)


@dataclass
class ToggleRoles:
    uow: IdentityUnitOfWork

    def __call__(self, user_id: uuid.UUID, roles: set[UserRole]) -> UserAccount:
        with self.uow:
            user = self.uow.users.get(user_id)
            user.set_roles(roles)
            self.uow.users.save(user)
            self.uow.commit()
            return user


@dataclass
class RequestAccountDeletion:
    uow: IdentityUnitOfWork
    clock: Clock

    def __call__(self, user_id: uuid.UUID) -> None:
        with self.uow:
            user = self.uow.users.get(user_id)
            user.request_deletion(self.clock.now())
            self.uow.users.save(user)
            self.uow.outbox.add(user.pull_events())
            self.uow.commit()


@dataclass
class OnKycDecidedUpdateBadge:
    """Outbox event handler: updates UserAccount.kyc_status on Trust KycDecided."""

    uow: IdentityUnitOfWork

    def __call__(self, event: DomainEvent) -> None:
        user_id = uuid.UUID(str(event.payload["user_id"]))
        outcome = str(event.payload["outcome"])
        with self.uow:
            user = self.uow.users.get(user_id)
            user.apply_kyc_decision(outcome)
            self.uow.users.save(user)
            self.uow.outbox.add(user.pull_events())
            self.uow.commit()


@dataclass
class OnKycSubmittedMarkInReview:
    """Outbox event handler: badge shows 'in review' once KYC is submitted."""

    uow: IdentityUnitOfWork

    def __call__(self, event: DomainEvent) -> None:
        with self.uow:
            user = self.uow.users.get(uuid.UUID(str(event.payload["user_id"])))
            user.mark_kyc_in_review()
            self.uow.users.save(user)
            self.uow.commit()


@dataclass
class OnPoliceCheckDecidedUpdateBadge:
    """Outbox event handler: police badge follows Trust's decision."""

    uow: IdentityUnitOfWork

    def __call__(self, event: DomainEvent) -> None:
        with self.uow:
            user = self.uow.users.get(uuid.UUID(str(event.payload["user_id"])))
            user.apply_police_decision(str(event.payload["outcome"]))
            self.uow.users.save(user)
            self.uow.commit()


@dataclass
class OnSafetyDecisionUpdateStatus:
    """Outbox handler: Safety decides suspensions, Identity owns the account status."""

    uow: IdentityUnitOfWork

    def __call__(self, event: DomainEvent) -> None:
        with self.uow:
            user = self.uow.users.get(uuid.UUID(str(event.payload["user_id"])))
            if event.type == "UserSuspended":
                user.apply_suspension()
            else:
                user.apply_reinstatement()
            self.uow.users.save(user)
            self.uow.commit()


@dataclass
class InProcessIdentityGateway:
    """Identity's answers for other modules inside the modular monolith."""

    users: UserRepository
    cipher: PhoneCipher

    def get_badges(self, user_id: uuid.UUID) -> UserBadgeStatusDTO:
        user = self.users.get(user_id)
        return UserBadgeStatusDTO(
            user_id=user.id,
            kyc_verified=user.kyc_status.value == "verified",
            police_cleared=user.police_status.value == "cleared",
            suspended=user.status is AccountStatus.SUSPENDED,
        )

    def public_profile(self, user_id: uuid.UUID) -> PublicProfileDTO:
        user = self.users.get(user_id)
        if user.status is not AccountStatus.ACTIVE:
            raise NotFound("user")
        return PublicProfileDTO(
            user_id=user.id,
            display_name=user.display_name,
            avatar_media_id=user.avatar_media_id,
            home_city_code=user.home_city_code,
            id_verified=user.kyc_status.value == "verified",
            police_cleared=user.police_status.value == "cleared",
            rating_avg=user.rating_avg,
            rating_count=user.rating_count,
            jobs_done=user.jobs_done,
        )


# ---------------------------------------------------------------- skills
@dataclass
class SetSkills:
    """PUT /me/skills. ``known_categories`` reads kernel.categories (active ones)."""

    uow: IdentityUnitOfWork
    known_categories: Callable[[], set[str]]

    def __call__(self, user_id: uuid.UUID, codes: set[str]) -> UserAccount:
        known = self.known_categories()
        with self.uow:
            user = self.uow.users.get(user_id)
            user.set_skills(codes, known)
            self.uow.users.save(user)
            self.uow.commit()
            return user


# ---------------------------------------------------------------- profile (F1 onboarding)
@dataclass(frozen=True)
class UpdateProfileCmd:
    display_name: str | None = None
    home_city_code: str | None = None
    bio: str | None = None
    address: ProfileAddress | None = None  # None keeps it; all parts empty clears it


def encrypt_address(cipher: PhoneCipher, address: ProfileAddress) -> bytes | None:
    return None if address.is_empty else cipher.encrypt(json.dumps(asdict(address)))


def decrypt_address(cipher: PhoneCipher, address_enc: bytes | None) -> ProfileAddress | None:
    return (
        None if address_enc is None else ProfileAddress(**json.loads(cipher.decrypt(address_enc)))
    )


@dataclass
class UpdateProfile:
    """PATCH /me: name, home city, bio, address. ``live_cities`` reads kernel.cities (is_live)."""

    uow: IdentityUnitOfWork
    live_cities: Callable[[], set[str]]
    address_cipher: PhoneCipher

    def __call__(self, user_id: uuid.UUID, cmd: UpdateProfileCmd) -> UserAccount:
        live = self.live_cities() if cmd.home_city_code is not None else set()
        with self.uow:
            user = self.uow.users.get(user_id)
            user.update_profile(live, cmd.display_name, cmd.home_city_code, cmd.bio)
            if cmd.address is not None:
                user.address_enc = encrypt_address(self.address_cipher, cmd.address.cleaned())
            self.uow.users.save(user)
            self.uow.commit()
            return user


# ---------------------------------------------------------------- avatar (F1)
AVATAR_PURPOSE = "avatar"
AVATAR_URL_TTL_SECONDS = 3600  # an hour: the app shows it on several screens per session


class AvatarFiles(Protocol):
    """Customer-supplier (doc 6): what Identity needs from Media's public gateway for the
    profile photo. Wired in gigssy/composition.py; Identity never imports Media."""

    def describe(self, media_id: uuid.UUID) -> Any: ...  # owner_id, purpose, status
    def signed_read_url(self, media_id: uuid.UUID, ttl_seconds: int = 60) -> str: ...
    def discard(self, media_id: uuid.UUID) -> None: ...


@dataclass
class SetAvatar:
    """PUT /me/avatar (``media_id``) and DELETE /me/avatar (``None``).

    The file must be the caller's own ``avatar`` upload and **ready**: ``complete`` has
    checked its bytes and stripped EXIF/GPS, which matters because other people see this
    photo. A replaced or removed photo is handed back to Media for deletion.
    """

    uow: IdentityUnitOfWork
    files: AvatarFiles

    def __call__(self, user_id: uuid.UUID, media_id: uuid.UUID | None) -> UserAccount:
        if media_id is not None:
            facts = self.files.describe(media_id)
            if facts is None or facts.owner_id != user_id:
                raise NotFound("media")  # not yours = doesn't exist, for you
            if facts.purpose != AVATAR_PURPOSE:
                raise DomainError(f"upload this photo with purpose {AVATAR_PURPOSE}")
            if facts.status != "ready":
                raise Conflict(f"this upload is {facts.status}; finish the upload first")
        with self.uow:
            user = self.uow.users.get(user_id)
            replaced = user.set_avatar(media_id)
            self.uow.users.save(user)
            self.uow.commit()
        if replaced is not None:
            self.files.discard(replaced)  # after commit: never delete the photo still in use
        return user


# ---------------------------------------------------------------- consents (DPDP)
CONSENT_PURPOSES = frozenset({"terms", "privacy", "kyc_processing", "location", "marketing"})
# Google Play (user-generated content) + DPDP: everyone accepts the Terms of use and the
# Privacy policy before posting or applying. Change the version when either text changes:
# everyone is then asked again (their old acceptance stays as history).
LEGAL_VERSION = "2026-12-24"  # payments by Cashfree, which gets the payer's mobile number
LEGAL_PURPOSES = ("terms", "privacy")


class TermsOutdated(DomainError):
    http_status = 409
    code = "TERMS_OUTDATED"


@dataclass(frozen=True)
class ConsentDTO:
    purpose: str
    version: str
    granted_at: datetime
    withdrawn_at: datetime | None


class ConsentStore(Protocol):
    def active(self, user_id: uuid.UUID) -> list[ConsentDTO]: ...

    def grant(self, user_id: uuid.UUID, purpose: str, version: str) -> ConsentDTO: ...

    def withdraw(self, user_id: uuid.UUID, purpose: str) -> bool: ...


@dataclass
class ManageConsents:
    """DPDP Act: consent is per purpose, tied to the notice version the user saw, and can be
    withdrawn as easily as it was given. History is kept: withdrawing sets ``withdrawn_at``,
    granting again (e.g. a new notice version) adds a new row."""

    store: ConsentStore

    def list(self, user_id: uuid.UUID) -> list[ConsentDTO]:
        return self.store.active(user_id)

    def grant(self, user_id: uuid.UUID, purpose: str, version: str) -> ConsentDTO:
        if purpose not in CONSENT_PURPOSES:
            raise DomainError(f"unknown consent purpose {purpose!r}")
        return self.store.grant(user_id, purpose, version)

    def accept_legal(self, user_id: uuid.UUID, version: str) -> None:
        """Terms of use + Privacy policy together, for the version the person was shown."""
        if version != LEGAL_VERSION:
            raise TermsOutdated(f"the terms changed; read version {LEGAL_VERSION} and accept it")
        for purpose in LEGAL_PURPOSES:
            self.store.grant(user_id, purpose, version)  # same version again = no new row

    def has_accepted_legal(self, user_id: uuid.UUID) -> bool:
        current = {c.purpose for c in self.store.active(user_id) if c.version == LEGAL_VERSION}
        return all(p in current for p in LEGAL_PURPOSES)

    def withdraw(self, user_id: uuid.UUID, purpose: str) -> None:
        if purpose in LEGAL_PURPOSES:
            raise DomainError("terms and privacy can't be withdrawn; delete the account instead")
        if not self.store.withdraw(user_id, purpose):
            raise NotFound("consent")
