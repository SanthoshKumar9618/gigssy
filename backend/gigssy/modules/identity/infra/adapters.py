"""In-memory and console adapters for Identity (local dev & unit tests)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field

from gigssy.modules.identity.domain.models import (
    OtpChallenge,
    RefreshTokenReused,
    UserAccount,
)
from gigssy.shared.kernel import NotFound, new_id
from gigssy.shared.observability import get_logger
from gigssy.shared.outbox import InMemoryOutbox

logger = get_logger(__name__)


class ConsoleOtpSender:
    """Dev adapter: prints OTP request without exposing PII in structured logs."""

    def __init__(self) -> None:
        self.sent: list[tuple[str, str]] = []

    def send(self, phone_e164: str, code: str) -> None:
        self.sent.append((phone_e164, code))
        logger.info("otp_dispatched_console_mode", last4=phone_e164[-4:])


class InMemoryUsers:
    def __init__(self) -> None:
        self.rows: dict[uuid.UUID, UserAccount] = {}

    def get(self, user_id: uuid.UUID) -> UserAccount:
        if user_id not in self.rows:
            raise NotFound("user")
        return self.rows[user_id]

    def get_by_phone_hash(self, phone_hash: bytes) -> UserAccount | None:
        for user in self.rows.values():
            if user.phone_hash == phone_hash:
                return user
        return None

    def save(self, user: UserAccount) -> None:
        user.version += 1
        self.rows[user.id] = user


class InMemoryOtpChallenges:
    def __init__(self) -> None:
        self.by_phone: dict[bytes, OtpChallenge] = {}

    def latest_for_phone(self, phone_hash: bytes) -> OtpChallenge:
        if phone_hash not in self.by_phone:
            raise NotFound("otp_challenge")
        return self.by_phone[phone_hash]

    def save(self, challenge: OtpChallenge) -> None:
        self.by_phone[challenge.phone_hash] = challenge


@dataclass
class InMemorySessionStore:
    active: dict[bytes, tuple[uuid.UUID, uuid.UUID]] = field(default_factory=dict)
    retired: dict[bytes, uuid.UUID] = field(default_factory=dict)
    revoked_families: set[uuid.UUID] = field(default_factory=set)

    def create_session(
        self, user_id: uuid.UUID, family_id: uuid.UUID, token_hash: bytes
    ) -> uuid.UUID:
        self.active[token_hash] = (user_id, family_id)
        return new_id()

    def rotate_session(self, old_hash: bytes, new_hash: bytes) -> tuple[uuid.UUID, uuid.UUID]:
        if old_hash in self.retired:
            family_id = self.retired[old_hash]
            self.revoke_family(family_id)
            raise RefreshTokenReused("refresh token reuse detected")
        if old_hash not in self.active:
            raise NotFound("session")
        user_id, family_id = self.active.pop(old_hash)
        if family_id in self.revoked_families:
            raise RefreshTokenReused("session family revoked")
        self.retired[old_hash] = family_id
        self.active[new_hash] = (user_id, family_id)
        return user_id, family_id

    def revoke_family(self, family_id: uuid.UUID) -> None:
        self.revoked_families.add(family_id)
        for token_h in [k for k, (_, fam) in self.active.items() if fam == family_id]:
            self.active.pop(token_h, None)


class InMemoryIdentityUoW:
    def __init__(self) -> None:
        self.users = InMemoryUsers()
        self.challenges = InMemoryOtpChallenges()
        self.outbox = InMemoryOutbox()
        self.committed = False

    def __enter__(self) -> InMemoryIdentityUoW:
        self.committed = False
        return self

    def __exit__(self, *exc: object) -> None:
        if not self.committed:
            self.outbox.discard()

    def commit(self) -> None:
        self.outbox.flush()
        self.committed = True
