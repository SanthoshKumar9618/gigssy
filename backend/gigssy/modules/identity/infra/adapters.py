"""Identity adapters: console OTP, AES-GCM phone cipher, JWT issuer, in-memory stores.

The in-memory stores back fast unit tests; ``infra/postgres.py`` holds the production ones.
"""

from __future__ import annotations

import base64
import os
import sys
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from gigssy.modules.identity.domain.models import (
    OtpChallenge,
    RefreshTokenReused,
    SessionInvalid,
    UserAccount,
)
from gigssy.shared.kernel import Clock, NotFound, SystemClock, Unauthorized, new_id
from gigssy.shared.observability import get_logger
from gigssy.shared.outbox import InMemoryOutbox

logger = get_logger(__name__)

ACCESS_TOKEN_TTL = timedelta(minutes=15)  # doc 3
REFRESH_TOKEN_TTL = timedelta(days=30)  # doc 3
APP_AUDIENCE = "gigssy-app"


# ---------------------------------------------------------------- OTP delivery
class ConsoleOtpSender:
    """Dev-only adapter (SMS_PROVIDER=console): prints the code so you can log in locally.

    Refused outside local/test by ``Settings.assert_safe_for_environment``. It writes to stderr
    instead of the structured log, so OTPs never reach log storage, and it shows only the last 4
    digits of the phone.
    """

    def __init__(self, echo: bool = True) -> None:
        self.sent: list[tuple[str, str]] = []
        self._echo = echo

    def send(self, phone_e164: str, code: str) -> None:
        self.sent.append((phone_e164, code))
        if self._echo:
            print(f"[DEV OTP] phone ...{phone_e164[-4:]} -> code {code}", file=sys.stderr)


# ---------------------------------------------------------------- PII encryption
class AesGcmPhoneCipher:
    """AES-256-GCM for ``users.phone_enc`` (doc 4). Layout: 12-byte nonce || ciphertext+tag."""

    _NONCE_BYTES = 12

    def __init__(self, key_b64: str) -> None:
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM

        key = base64.b64decode(key_b64)
        if len(key) != 32:
            raise ValueError("PII_KEY must be base64 of exactly 32 bytes (AES-256)")
        self._aead = AESGCM(key)

    def encrypt(self, plaintext: str) -> bytes:
        nonce = os.urandom(self._NONCE_BYTES)
        return nonce + self._aead.encrypt(nonce, plaintext.encode("utf-8"), b"phone")

    def decrypt(self, ciphertext: bytes) -> str:
        nonce, body = ciphertext[: self._NONCE_BYTES], ciphertext[self._NONCE_BYTES :]
        return self._aead.decrypt(nonce, body, b"phone").decode("utf-8")


# ---------------------------------------------------------------- access tokens
@dataclass
class JwtAccessTokens:
    """HS256 JWT access tokens: 15 min, audience ``gigssy-app`` (doc 3)."""

    secret: str
    clock: Clock = field(default_factory=SystemClock)
    audience: str = APP_AUDIENCE
    ttl: timedelta = ACCESS_TOKEN_TTL

    def __post_init__(self) -> None:
        # RFC 7518 §3.2: an HS256 key must be at least 256 bits.
        if len(self.secret.encode("utf-8")) < 32:
            raise ValueError("JWT_SECRET must be at least 32 bytes for HS256")

    @property
    def ttl_seconds(self) -> int:
        return int(self.ttl.total_seconds())

    def issue(self, user_id: uuid.UUID, roles: frozenset[str]) -> str:
        import jwt

        now = self.clock.now()
        claims = {
            "sub": str(user_id),
            "aud": self.audience,
            "roles": sorted(roles),
            "iat": int(now.timestamp()),
            "exp": int((now + self.ttl).timestamp()),
            "jti": str(new_id()),
        }
        return jwt.encode(claims, self.secret, algorithm="HS256")

    def verify(self, token: str) -> tuple[uuid.UUID, frozenset[str]]:
        """Return (user_id, roles) or raise Unauthorized."""
        import jwt

        try:
            claims = jwt.decode(
                token,
                self.secret,
                algorithms=["HS256"],  # pin the algorithm: never trust the token's header
                audience=self.audience,
                options={"require": ["sub", "exp", "aud"]},
            )
            return uuid.UUID(claims["sub"]), frozenset(claims.get("roles", []))
        except (jwt.PyJWTError, ValueError, KeyError) as exc:
            raise Unauthorized("invalid or expired access token") from exc


# ---------------------------------------------------------------- in-memory stores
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
        self.history: list[OtpChallenge] = []

    def latest_for_phone(self, phone_hash: bytes) -> OtpChallenge:
        for challenge in reversed(self.history):
            if challenge.phone_hash == phone_hash:
                return challenge
        raise NotFound("otp_challenge")

    def save(self, challenge: OtpChallenge) -> None:
        if all(c is not challenge for c in self.history):
            self.history.append(challenge)

    def count_for_phone_since(self, phone_hash: bytes, since: datetime) -> int:
        return sum(
            1
            for c in self.history
            if c.phone_hash == phone_hash and c.requested_at and c.requested_at >= since
        )

    def count_for_ip_since(self, request_ip: str, since: datetime) -> int:
        return sum(
            1
            for c in self.history
            if c.request_ip == request_ip and c.requested_at and c.requested_at >= since
        )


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
            raise SessionInvalid("unknown refresh token")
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

    def revoke_by_token(self, token_hash: bytes) -> None:
        if token_hash in self.active:
            self.revoke_family(self.active[token_hash][1])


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
