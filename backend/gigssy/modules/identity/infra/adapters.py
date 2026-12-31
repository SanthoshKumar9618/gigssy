"""Identity adapters: console OTP, AES-GCM phone cipher, JWT issuer, in-memory stores.

The in-memory stores back fast unit tests; ``infra/postgres.py`` holds the production ones.
"""

from __future__ import annotations

import re
import sys
import threading
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from argon2 import PasswordHasher as _Argon2
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

from gigssy.modules.identity.domain.models import (
    Credentials,
    InvalidOtp,
    OtpChallenge,
    RefreshTokenReused,
    SessionInvalid,
    UserAccount,
    mask_email,
)
from gigssy.shared.crypto import AesGcmCipher
from gigssy.shared.kernel import Clock, DomainError, NotFound, SystemClock, Unauthorized, new_id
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


class SmsUnavailable(DomainError):
    """The SMS vendor did not take the OTP. The challenge exists; the user taps "resend"."""

    code = "SMS_UNAVAILABLE"
    http_status = 503


MSG91_FLOW_URL = "https://control.msg91.com/api/v5/flow"


@dataclass
class Msg91OtpSender:
    """MSG91 (SMS_PROVIDER=msg91): India needs a DLT-registered template, so we send the
    template id plus the code as its ``otp`` variable, never free text.

    ``http`` is an ``httpx.Client`` (tests pass one with a mock transport). Short timeouts
    and ONE quick retry on 5xx/timeouts: the user is staring at the screen, and a slow OTP
    is better answered by a "resend" than by a 30-second spinner. The phone number and the
    code are never logged.
    """

    auth_key: str
    template_id: str
    http: object | None = None
    url: str = MSG91_FLOW_URL

    def __post_init__(self) -> None:
        if not self.auth_key or not self.template_id:
            raise ValueError("SMS_PROVIDER=msg91 needs MSG91_AUTH_KEY and MSG91_TEMPLATE_ID")
        if self.http is None:
            import httpx

            self.http = httpx.Client(timeout=httpx.Timeout(5.0, connect=3.0))

    def send(self, phone_e164: str, code: str) -> None:
        import httpx

        from gigssy.shared.resilience import TransientError, retry

        client = self.http
        assert isinstance(client, httpx.Client)
        payload = {
            "template_id": self.template_id,
            "short_url": "0",
            "recipients": [{"mobiles": phone_e164.lstrip("+"), "otp": code}],
        }

        def once() -> None:
            try:
                resp = client.post(
                    self.url,
                    json=payload,
                    headers={"authkey": self.auth_key, "accept": "application/json"},
                )
            except httpx.TransportError as exc:
                raise TransientError("msg91 network error") from exc
            if resp.status_code == 429 or resp.status_code >= 500:
                raise TransientError(f"msg91 {resp.status_code}")
            body = resp.json() if resp.content else {}
            if resp.status_code >= 400 or body.get("type") == "error":
                # 4xx = our bug or account problem (bad key, template not approved): don't retry
                logger.error(
                    "sms_rejected", extra={"status": resp.status_code, "last4": phone_e164[-4:]}
                )
                raise SmsUnavailable("could not send the code; try again shortly")

        try:
            retry(once, attempts=2, base=0.3)
        except TransientError as exc:
            logger.warning("sms_unavailable", extra={"last4": phone_e164[-4:]})
            raise SmsUnavailable("could not send the code; try again shortly") from exc


MSG91_WIDGET_VERIFY_URL = "https://control.msg91.com/api/v5/widget/verifyAccessToken"


@dataclass
class Msg91WidgetVerifier:
    """MSG91 OTP widget (MSG91_WIDGET=true), API checked 29 Dec 2026 on docs.msg91.com: POST
    ``{"access-token": ...}`` with the ``authkey`` header. Success is
    ``{"type": "success", "message": "919999999999"}``: the number that was verified.

    MSG91 accepts each token once, so there is no retry here: after a lost answer a second call
    could only say "already verified". The token and the number are never logged.
    """

    auth_key: str
    http: object | None = None
    url: str = MSG91_WIDGET_VERIFY_URL

    def __post_init__(self) -> None:
        if not self.auth_key:
            raise ValueError("MSG91_WIDGET=true needs MSG91_AUTH_KEY")
        if self.http is None:
            import httpx

            # IPv4 only, for MSG91's IP whitelist (see Msg91EmailCodeSender).
            self.http = httpx.Client(
                timeout=httpx.Timeout(5.0, connect=3.0),
                transport=httpx.HTTPTransport(local_address="0.0.0.0"),
            )

    def verified_number(self, access_token: str) -> str:
        import httpx

        client = self.http
        assert isinstance(client, httpx.Client)
        try:
            resp = client.post(
                self.url,
                json={"access-token": access_token},
                headers={"authkey": self.auth_key, "accept": "application/json"},
            )
        except httpx.TransportError as exc:
            logger.warning("widget_check_unavailable")
            raise SmsUnavailable("could not check the code; try again shortly") from exc
        try:
            body = resp.json()
        except ValueError:
            body = None
        if not isinstance(body, dict):
            body = {}
        number = str(body.get("message") or "")
        if resp.status_code < 400 and body.get("type") == "success":
            if re.fullmatch(r"[0-9]{8,15}", number):
                return number
            # The widget also verifies emails; those prove no phone.
            raise InvalidOtp("wrong or expired code")
        why = _msg91_reason({"apiError": body.get("apiError") or body.get("code")})
        logger.warning("widget_check_refused", extra={"status": resp.status_code, **why})
        # Our key, our IP or MSG91 itself: not the person's fault, so not "wrong code".
        if resp.status_code >= 400 or "reason" in why or not body:
            raise SmsUnavailable("could not check the code; try again shortly")
        raise InvalidOtp("wrong or expired code")


# ---------------------------------------------------------------- email codes
class ConsoleEmailCodeSender:
    """Dev-only (EMAIL_PROVIDER=console): prints the code with a masked address to stderr,
    never to the structured log. Refused outside local/test when OTP_CHANNEL=email."""

    def __init__(self, echo: bool = True) -> None:
        self.sent: list[tuple[str, str]] = []
        self.notices: list[tuple[str, str]] = []
        self._echo = echo

    def send_notice(self, email: str, changed: str) -> bool:
        self.notices.append((email, changed))
        if self._echo:
            print(f"[DEV EMAIL] {mask_email(email)}: your {changed} was changed", file=sys.stderr)
        return True

    def send(self, email: str, code: str) -> None:
        self.sent.append((email, code))
        if self._echo:
            print(f"[DEV OTP] email {mask_email(email)} -> code {code}", file=sys.stderr)


class EmailUnavailable(DomainError):
    """MSG91 did not take the email. The code exists; the user taps "resend"."""

    code = "EMAIL_UNAVAILABLE"
    http_status = 503


MSG91_EMAIL_URL = "https://control.msg91.com/api/v5/email/send"
# MSG91 answers 401 "Unauthorized" for several different problems; only ``apiError`` tells them
# apart. The ones seen or documented, in words for whoever reads the log.
_MSG91_REASONS = {
    "201": "auth key not recognised",
    "207": "auth key not recognised",
    "418": "this server's IP is not whitelisted for the auth key in MSG91",
}


def _msg91_reason(body: dict[str, object]) -> dict[str, str]:
    """Log fields for a refusal. Only the numeric code is taken from the answer: MSG91's
    free text could repeat the address we sent."""
    number = str(body.get("apiError") or "")
    if not re.fullmatch(r"[0-9]{1,6}", number):
        return {}
    fields = {"msg91_error": number}
    if number in _MSG91_REASONS:
        fields["reason"] = _MSG91_REASONS[number]
    return fields


@dataclass
class Msg91EmailCodeSender:
    """MSG91 Email (EMAIL_PROVIDER=msg91), API checked 12 Dec 2026: POST /api/v5/email/send
    with the ``authkey`` header; the template (made in the MSG91 panel) holds the text and an
    ``{{otp}}`` variable, we send only the template id and the code. Success is
    ``{"status": "success", "hasError": false}``.

    Same retry policy as the SMS sender: short timeouts, one quick retry on 5xx/timeouts.
    The address and the code are never logged (only the domain part, for support).
    """

    auth_key: str
    domain: str
    from_email: str
    template_id: str
    from_name: str = "Gigssy"
    http: object | None = None
    url: str = MSG91_EMAIL_URL
    notice_template_id: str = ""  # "your {{changed}} was changed"; "" = not made in MSG91 yet

    def __post_init__(self) -> None:
        missing = [
            name
            for name, value in (
                ("MSG91_AUTH_KEY", self.auth_key),
                ("MSG91_EMAIL_DOMAIN", self.domain),
                ("MSG91_EMAIL_FROM", self.from_email),
                ("MSG91_EMAIL_TEMPLATE_ID", self.template_id),
            )
            if not value
        ]
        if missing:
            raise ValueError(f"EMAIL_PROVIDER=msg91 needs {', '.join(missing)}")
        if self.http is None:
            import httpx

            # IPv4 only: MSG91 allows calls by whitelisted IP. A PC's IPv6 address changes about
            # daily, so a whitelisted one soon stops working (error 418, 23 Dec 2026).
            self.http = httpx.Client(
                timeout=httpx.Timeout(5.0, connect=3.0),
                transport=httpx.HTTPTransport(local_address="0.0.0.0"),
            )

    def send(self, email: str, code: str) -> None:
        self._send(email, self.template_id, {"otp": code})

    def send_notice(self, email: str, changed: str) -> bool:
        """Tell an address that the account's ``changed`` ("mobile number") is a new one now."""
        if not self.notice_template_id:
            return False
        self._send(email, self.notice_template_id, {"changed": changed})
        return True

    def _send(self, email: str, template_id: str, variables: dict[str, str]) -> None:
        import httpx

        from gigssy.shared.resilience import TransientError, retry

        client = self.http
        assert isinstance(client, httpx.Client)
        payload = {
            "recipients": [{"to": [{"email": email}], "variables": variables}],
            "from": {"email": self.from_email, "name": self.from_name},
            "domain": self.domain,
            "template_id": template_id,
        }
        domain = email.partition("@")[2]

        def once() -> None:
            try:
                resp = client.post(
                    self.url,
                    json=payload,
                    headers={
                        "authkey": self.auth_key,
                        "accept": "application/json",
                        "content-type": "application/json",
                    },
                )
            except httpx.TransportError as exc:
                raise TransientError("msg91 email network error") from exc
            if resp.status_code == 429 or resp.status_code >= 500:
                raise TransientError(f"msg91 email {resp.status_code}")
            try:
                body = resp.json() if resp.content else {}
            except ValueError:
                body = {}
            failed = (
                resp.status_code >= 400
                or body.get("hasError") is True
                or body.get("status") not in (None, "success")
            )
            if failed:
                # Bad key, IP not allowed, unverified domain, unknown template: retrying won't help.
                logger.error(
                    "email_rejected",
                    extra={
                        "status": resp.status_code,
                        "to_domain": domain,
                        **_msg91_reason(body),
                    },
                )
                raise EmailUnavailable("could not send the code by email; try again shortly")

        try:
            retry(once, attempts=2, base=0.3)
        except TransientError as exc:
            logger.warning("email_unavailable", extra={"to_domain": domain})
            raise EmailUnavailable("could not send the code by email; try again shortly") from exc


# ---------------------------------------------------------------- PII encryption
class AesGcmPhoneCipher(AesGcmCipher):
    """AES-256-GCM for ``users.phone_enc`` (doc 4), bound to the purpose ``phone``."""

    def __init__(self, key_b64: str) -> None:
        super().__init__(key_b64, purpose="phone")


class AesGcmEmailCipher(AesGcmCipher):
    """AES-256-GCM for ``credentials.email_enc``, bound to the purpose ``email`` (a phone
    ciphertext can't be passed off as an email, and the other way round)."""

    def __init__(self, key_b64: str) -> None:
        super().__init__(key_b64, purpose="email")


class AesGcmSecondStepCipher(AesGcmCipher):
    """AES-256-GCM for the authenticator keys of staff (``staff_second_step``)."""

    def __init__(self, key_b64: str) -> None:
        super().__init__(key_b64, purpose="staff_second_step")


class AesGcmAddressCipher(AesGcmCipher):
    """AES-256-GCM for ``users.address_enc`` (the optional home address)."""

    def __init__(self, key_b64: str) -> None:
        super().__init__(key_b64, purpose="profile_address")


# ---------------------------------------------------------------- passwords
class Argon2Passwords:
    """Argon2id (the OWASP first choice). Library defaults = RFC 9106's low-memory profile:
    64 MiB, 3 passes, 4 lanes, about 50 ms per hash. The salt and settings live inside the
    stored string, so they can be raised later; ``needs_rehash`` upgrades old hashes at the
    next successful login. Tests pass cheaper settings."""

    def __init__(self, time_cost: int = 3, memory_kib: int = 65536, parallelism: int = 4):
        self._h = _Argon2(time_cost=time_cost, memory_cost=memory_kib, parallelism=parallelism)

    def hash(self, password: str) -> str:
        return self._h.hash(password)

    def verify(self, password_hash: str, password: str) -> bool:
        try:
            return self._h.verify(password_hash, password)
        except (VerifyMismatchError, VerificationError, InvalidHashError):
            return False

    def needs_rehash(self, password_hash: str) -> bool:
        return self._h.check_needs_rehash(password_hash)


class ServerBusy(DomainError):
    """Too many password checks at once. Nothing was checked or counted; try again."""

    code = "SERVER_BUSY"
    http_status = 503


class LimitedPasswords:
    """At most ``parallel`` password hashes at a time in this process: each needs 64 MB, so a
    sign-in rush could otherwise use up the container's memory and stop it. The others wait.
    The wait is shorter than Postgres' 10 s limit on an idle transaction, because signing in
    keeps its transaction open meanwhile."""

    def __init__(self, inner: Argon2Passwords, parallel: int, wait_seconds: float = 5.0) -> None:
        self._inner = inner
        self._slots = threading.BoundedSemaphore(parallel)
        self._wait = wait_seconds

    @contextmanager
    def _slot(self) -> Iterator[None]:
        if not self._slots.acquire(timeout=self._wait):
            raise ServerBusy("the server is busy; please try again")
        try:
            yield
        finally:
            self._slots.release()

    def hash(self, password: str) -> str:
        with self._slot():
            return self._inner.hash(password)

    def verify(self, password_hash: str, password: str) -> bool:
        with self._slot():
            return self._inner.verify(password_hash, password)

    def needs_rehash(self, password_hash: str) -> bool:
        return self._inner.needs_rehash(password_hash)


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

    def issue(
        self, user_id: uuid.UUID, roles: frozenset[str], session_id: uuid.UUID | None = None
    ) -> str:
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
        if session_id is not None:
            claims["sid"] = str(session_id)
        return jwt.encode(claims, self.secret, algorithm="HS256")

    def verify(self, token: str) -> tuple[uuid.UUID, frozenset[str]]:
        """Return (user_id, roles) or raise Unauthorized."""
        user_id, roles, _ = self._read(token)
        return user_id, roles

    def session_id(self, token: str) -> uuid.UUID | None:
        """The sign-in this token belongs to; it stays the same over refreshes."""
        return self._read(token)[2]

    def _read(self, token: str) -> tuple[uuid.UUID, frozenset[str], uuid.UUID | None]:
        import jwt

        try:
            claims = jwt.decode(
                token,
                self.secret,
                algorithms=["HS256"],  # pin the algorithm: never trust the token's header
                audience=self.audience,
                options={"require": ["sub", "exp", "aud"]},
            )
            sid = claims.get("sid")
            return (
                uuid.UUID(claims["sub"]),
                frozenset(claims.get("roles", [])),
                uuid.UUID(sid) if sid else None,
            )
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

    def revoke_all_for_user(self, user_id: uuid.UUID) -> None:
        for family in {fam for uid, fam in self.active.values() if uid == user_id}:
            self.revoke_family(family)


class InMemoryCredentials:
    def __init__(self) -> None:
        self.rows: dict[uuid.UUID, Credentials] = {}

    def get(self, user_id: uuid.UUID) -> Credentials | None:
        return self.rows.get(user_id)

    def user_for_email(self, email_hash: bytes) -> uuid.UUID | None:
        for creds in self.rows.values():
            if creds.email_hash == email_hash:
                return creds.user_id
        return None

    def save(self, creds: Credentials) -> None:
        self.rows[creds.user_id] = creds


class InMemoryIdentityUoW:
    def __init__(self) -> None:
        self.users = InMemoryUsers()
        self.challenges = InMemoryOtpChallenges()
        self.credentials = InMemoryCredentials()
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
