"""Identity use cases and ports."""

from __future__ import annotations

import hashlib
import hmac
import secrets
import uuid
from dataclasses import dataclass
from datetime import timedelta
from typing import Protocol

from gigssy.modules.identity import PublicProfileDTO, UserBadgeStatusDTO
from gigssy.modules.identity.domain.models import (
    AccountStatus,
    OtpChallenge,
    RefreshTokenReused,
    UserAccount,
    UserRole,
)
from gigssy.shared.kernel import Clock, DomainEvent, NotFound, new_id
from gigssy.shared.outbox import EventOutbox


class UserRepository(Protocol):
    def get(self, user_id: uuid.UUID) -> UserAccount: ...
    def get_by_phone_hash(self, phone_hash: bytes) -> UserAccount | None: ...
    def save(self, user: UserAccount) -> None: ...


class OtpChallengeRepository(Protocol):
    def latest_for_phone(self, phone_hash: bytes) -> OtpChallenge: ...
    def save(self, challenge: OtpChallenge) -> None: ...


class OtpSender(Protocol):
    def send(self, phone_e164: str, code: str) -> None: ...


class SessionStore(Protocol):
    def create_session(
        self, user_id: uuid.UUID, family_id: uuid.UUID, token_hash: bytes
    ) -> uuid.UUID: ...
    def rotate_session(self, old_hash: bytes, new_hash: bytes) -> tuple[uuid.UUID, uuid.UUID]: ...
    def revoke_family(self, family_id: uuid.UUID) -> None: ...


class IdentityUnitOfWork(Protocol):
    users: UserRepository
    challenges: OtpChallengeRepository
    outbox: EventOutbox

    def __enter__(self) -> IdentityUnitOfWork: ...
    def __exit__(self, *exc: object) -> None: ...
    def commit(self) -> None: ...


def hash_phone(phone_e164: str, pepper: bytes) -> bytes:
    return hmac.new(pepper, phone_e164.strip().encode("utf-8"), hashlib.sha256).digest()


@dataclass(frozen=True)
class RequestOtpCmd:
    phone_e164: str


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


@dataclass
class RequestOtp:
    uow: IdentityUnitOfWork
    sender: OtpSender
    clock: Clock
    pepper: bytes

    def __call__(self, cmd: RequestOtpCmd) -> uuid.UUID:
        code = f"{secrets.randbelow(900000) + 100000}"
        phone_h = hash_phone(cmd.phone_e164, self.pepper)
        code_h = hmac.new(self.pepper, code.encode("utf-8"), hashlib.sha256).digest()
        challenge = OtpChallenge(
            id=new_id(),
            phone_hash=phone_h,
            code_hash=code_h,
            expires_at=self.clock.now() + timedelta(minutes=5),
        )
        with self.uow:
            self.uow.challenges.save(challenge)
            self.uow.commit()
        self.sender.send(cmd.phone_e164, code)
        return challenge.id


@dataclass
class VerifyOtp:
    uow: IdentityUnitOfWork
    sessions: SessionStore
    clock: Clock
    pepper: bytes

    def __call__(self, cmd: VerifyOtpCmd) -> TokenPairDTO:
        phone_h = hash_phone(cmd.phone_e164, self.pepper)
        with self.uow:
            challenge = self.uow.challenges.latest_for_phone(phone_h)
            challenge.verify(cmd.code, self.clock.now(), self.pepper)
            self.uow.challenges.save(challenge)

            user = self.uow.users.get_by_phone_hash(phone_h)
            if user is None:
                user = UserAccount(
                    id=new_id(),
                    phone_hash=phone_h,
                    phone_enc=cmd.phone_e164.encode("utf-8"),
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
        refresh_h = hashlib.sha256(refresh_raw.encode("utf-8")).digest()
        self.sessions.create_session(user.id, new_id(), refresh_h)
        return TokenPairDTO(
            user_id=user.id, access_token=f"jwt:{user.id}", refresh_token=refresh_raw
        )


@dataclass
class RotateRefreshToken:
    sessions: SessionStore

    def __call__(self, refresh_token: str) -> TokenPairDTO:
        old_h = hashlib.sha256(refresh_token.encode("utf-8")).digest()
        new_raw = secrets.token_urlsafe(32)
        new_h = hashlib.sha256(new_raw.encode("utf-8")).digest()
        try:
            user_id, _ = self.sessions.rotate_session(old_h, new_h)
        except RefreshTokenReused:
            raise
        return TokenPairDTO(user_id=user_id, access_token=f"jwt:{user_id}", refresh_token=new_raw)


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
class InProcessIdentityGateway:
    """Implements IdentityGateway for other modules inside the modular monolith."""

    users: UserRepository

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
        user = self.users.get(user_id)
        return user.phone_enc.decode("utf-8")
