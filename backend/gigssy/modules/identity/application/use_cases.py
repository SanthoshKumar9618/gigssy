"""Identity use cases and ports."""

from __future__ import annotations

import hashlib
import hmac
import secrets
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Protocol

from gigssy.modules.identity import PublicProfileDTO, UserBadgeStatusDTO
from gigssy.modules.identity.domain.models import (
    OTP_IP_WINDOW,
    OTP_LIMIT_PER_IP,
    OTP_LIMIT_PER_PHONE,
    OTP_PHONE_WINDOW,
    AccountStatus,
    OtpChallenge,
    OtpRateLimited,
    RefreshTokenReused,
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


class PhoneCipher(Protocol):
    """Reversible encryption for phone numbers at rest (doc 4: phone_enc, AES-GCM)."""

    def encrypt(self, plaintext: str) -> bytes: ...
    def decrypt(self, ciphertext: bytes) -> str: ...


class AccessTokenIssuer(Protocol):
    """Short-lived bearer tokens (doc 3: JWT, 15 min)."""

    @property
    def ttl_seconds(self) -> int: ...

    def issue(self, user_id: uuid.UUID, roles: frozenset[str]) -> str: ...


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
    city_code: str = "BLR"


@dataclass(frozen=True)
class TokenPairDTO:
    user_id: uuid.UUID
    access_token: str
    refresh_token: str
    expires_in: int = 900


def _issue_pair(
    tokens: AccessTokenIssuer, user_id: uuid.UUID, roles: frozenset[str], refresh_raw: str
) -> TokenPairDTO:
    return TokenPairDTO(
        user_id=user_id,
        access_token=tokens.issue(user_id, roles),
        refresh_token=refresh_raw,
        expires_in=tokens.ttl_seconds,
    )


# ---------------------------------------------------------------- use cases
@dataclass
class RequestOtp:
    uow: IdentityUnitOfWork
    sender: OtpSender
    clock: Clock
    pepper: bytes

    def __call__(self, cmd: RequestOtpCmd) -> uuid.UUID:
        now = self.clock.now()
        code = f"{secrets.randbelow(900000) + 100000}"
        phone_h = hash_phone(cmd.phone_e164, self.pepper)
        code_h = hmac.new(self.pepper, code.encode("utf-8"), hashlib.sha256).digest()
        challenge = OtpChallenge(
            id=new_id(),
            phone_hash=phone_h,
            code_hash=code_h,
            expires_at=now + OTP_TTL,
            requested_at=now,
            request_ip=cmd.request_ip,
        )
        with self.uow:
            # Doc 3 abuse limits, checked inside the same transaction as the insert.
            if (
                self.uow.challenges.count_for_phone_since(phone_h, now - OTP_PHONE_WINDOW)
                >= OTP_LIMIT_PER_PHONE
            ):
                raise OtpRateLimited("too many OTP requests for this phone; try in 10 minutes")
            if (
                cmd.request_ip is not None
                and self.uow.challenges.count_for_ip_since(cmd.request_ip, now - OTP_IP_WINDOW)
                >= OTP_LIMIT_PER_IP
            ):
                raise OtpRateLimited("too many OTP requests from this network; try later")
            self.uow.challenges.save(challenge)
            self.uow.commit()
        # Sent after commit: never call a vendor inside a DB transaction (doc 4).
        self.sender.send(cmd.phone_e164, code)
        return challenge.id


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
        self.sessions.create_session(user.id, new_id(), hash_refresh_token(refresh_raw))
        return _issue_pair(
            self.tokens, user.id, frozenset(r.value for r in user.roles), refresh_raw
        )


@dataclass
class RotateRefreshToken:
    """Doc 3: refresh tokens rotate on every use; reusing an old one revokes the family."""

    sessions: SessionStore
    uow: IdentityUnitOfWork
    tokens: AccessTokenIssuer

    def __call__(self, refresh_token: str) -> TokenPairDTO:
        new_raw = secrets.token_urlsafe(32)
        user_id, _ = self.sessions.rotate_session(
            hash_refresh_token(refresh_token), hash_refresh_token(new_raw)
        )
        with self.uow:
            user = self.uow.users.get(user_id)
        # A pending deletion may still refresh: the user must be able to open the app and
        # press "cancel deletion" during the 7-day undo window.
        if user.status not in {AccountStatus.ACTIVE, AccountStatus.DELETION_PENDING}:
            raise RefreshTokenReused("account is not active")
        return _issue_pair(self.tokens, user_id, frozenset(r.value for r in user.roles), new_raw)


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
    page sends the phone + the OTP we texted; the OTP proves the number is theirs, then it is
    the same 7-day request as in the app (signing in to the app inside 7 days undoes it)."""

    uow: IdentityUnitOfWork
    clock: Clock
    pepper: bytes
    request_deletion: Callable[[uuid.UUID], Any]  # AccountDeletion.request

    def __call__(self, phone_e164: str, code: str) -> Any:
        phone_h = hash_phone(phone_e164, self.pepper)
        with self.uow:
            challenge = self.uow.challenges.latest_for_phone(phone_h)
            try:
                challenge.verify(code, self.clock.now(), self.pepper)
            finally:
                self.uow.challenges.save(challenge)  # attempt counter kept even on a wrong code
                self.uow.commit()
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
    """Implements IdentityGateway for other modules inside the modular monolith."""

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

    def phone_for_unlocked_party(self, user_id: uuid.UUID) -> str:
        """Only Payments' unlock path may call this (BR-06)."""
        user = self.users.get(user_id)
        return self.cipher.decrypt(user.phone_enc)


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


@dataclass
class UpdateProfile:
    """PATCH /me: name, home city, bio. ``live_cities`` reads kernel.cities (is_live)."""

    uow: IdentityUnitOfWork
    live_cities: Callable[[], set[str]]

    def __call__(self, user_id: uuid.UUID, cmd: UpdateProfileCmd) -> UserAccount:
        live = self.live_cities() if cmd.home_city_code is not None else set()
        with self.uow:
            user = self.uow.users.get(user_id)
            user.update_profile(live, cmd.display_name, cmd.home_city_code, cmd.bio)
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
LEGAL_VERSION = "2026-12"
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
