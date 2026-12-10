"""Email / phone + password login, sign-up and "forgot password".

The phone stays the account's anchor: sign-up proves it with a one-time code, exactly like
OTP login, and "forgot password" sends a code to that same phone. A password is just a
second, faster way in. So OTP login keeps working for everyone, with or without a password.

Reset codes are ordinary OTP challenges for the account's phone. That is safe because a code
for that phone already lets you sign in with OTP: a reset code grants nothing extra.
"""

from __future__ import annotations

import hashlib
import hmac
import secrets
import uuid
from dataclasses import dataclass
from typing import Protocol

from gigssy.modules.identity.application.use_cases import (
    AccessTokenIssuer,
    IdentityUnitOfWork,
    PhoneCipher,
    RequestOtp,
    RequestOtpCmd,
    SessionStore,
    TokenPairDTO,
    _issue_pair,
    hash_phone,
    hash_refresh_token,
)
from gigssy.modules.identity.domain.models import (
    AccountExists,
    AccountStatus,
    Credentials,
    EmailTaken,
    InvalidCredentials,
    InvalidEmail,
    InvalidOtp,
    UserAccount,
    check_password_policy,
    normalise_email,
)
from gigssy.shared.kernel import Clock, DomainEvent, NotFound, new_id


# ---------------------------------------------------------------- ports
class PasswordHasher(Protocol):
    def hash(self, password: str) -> str: ...
    def verify(self, password_hash: str, password: str) -> bool: ...
    def needs_rehash(self, password_hash: str) -> bool: ...


class CredentialRepository(Protocol):
    def get(self, user_id: uuid.UUID) -> Credentials | None: ...
    def user_for_email(self, email_hash: bytes) -> uuid.UUID | None: ...
    def save(self, creds: Credentials) -> None: ...


class PasswordUnitOfWork(IdentityUnitOfWork, Protocol):
    @property
    def credentials(self) -> CredentialRepository: ...

    def __enter__(self) -> PasswordUnitOfWork: ...


class SessionRevoker(SessionStore, Protocol):
    def revoke_all_for_user(self, user_id: uuid.UUID) -> None: ...


def hash_email(email: str, pepper: bytes) -> bytes:
    """Lookup key for ``credentials.email_hash``. Prefixed so it can never equal a phone hash."""
    return hmac.new(pepper, b"email:" + email.encode("utf-8"), hashlib.sha256).digest()


def _find_user(uow: PasswordUnitOfWork, identifier: str, pepper: bytes) -> UserAccount | None:
    """``identifier`` is an email (has '@') or a phone in E.164 (the app normalises it)."""
    if "@" in identifier:
        try:
            email = normalise_email(identifier)
        except InvalidEmail:
            return None
        user_id = uow.credentials.user_for_email(hash_email(email, pepper))
        return None if user_id is None else uow.users.get(user_id)
    return uow.users.get_by_phone_hash(hash_phone(identifier, pepper))


def _start_session(
    sessions: SessionStore, tokens: AccessTokenIssuer, user: UserAccount
) -> TokenPairDTO:
    refresh_raw = secrets.token_urlsafe(32)
    sessions.create_session(user.id, new_id(), hash_refresh_token(refresh_raw))
    return _issue_pair(tokens, user.id, frozenset(r.value for r in user.roles), refresh_raw)


# ---------------------------------------------------------------- sign up
@dataclass(frozen=True)
class SignUpCmd:
    phone_e164: str
    code: str
    password: str
    display_name: str
    city_code: str = "BLR"
    email: str | None = None


@dataclass
class SignUp:
    """New account = proved phone + password (+ optional email).

    If the phone already has an account made by OTP login but no password yet, the password
    (and email) are added to it: the person just proved they own that phone.
    """

    uow: PasswordUnitOfWork
    sessions: SessionStore
    clock: Clock
    pepper: bytes
    cipher: PhoneCipher
    tokens: AccessTokenIssuer
    hasher: PasswordHasher
    email_cipher: PhoneCipher

    def __call__(self, cmd: SignUpCmd) -> TokenPairDTO:
        if not cmd.email:  # owner's rule (4 Dec 2026): sign-up needs an email
            raise InvalidEmail("an email address is required")
        email = normalise_email(cmd.email)
        # Check the password before using up the code, so a weak one doesn't cost an SMS.
        check_password_policy(cmd.password, cmd.phone_e164, email)
        password_hash = self.hasher.hash(cmd.password)
        phone_h = hash_phone(cmd.phone_e164, self.pepper)
        email_h = hash_email(email, self.pepper) if email else None
        now = self.clock.now()

        with self.uow:
            try:
                challenge = self.uow.challenges.latest_for_phone(phone_h)
            except NotFound:  # no code was ever sent: same answer as a wrong code, not 404
                raise InvalidOtp("wrong or expired code") from None
            try:
                challenge.verify(cmd.code, now, self.pepper)
            finally:
                self.uow.challenges.save(challenge)  # count wrong attempts (brute force)
                self.uow.commit()

        with self.uow:
            user = self.uow.users.get_by_phone_hash(phone_h)
            creds = self.uow.credentials.get(user.id) if user else None
            if creds is not None and creds.password_hash is not None:
                raise AccountExists("this number already has an account; sign in instead")
            if email_h is not None:
                owner = self.uow.credentials.user_for_email(email_h)
                if owner is not None and (user is None or owner != user.id):
                    raise EmailTaken("this email is already used by another account")
            if user is None:
                user = UserAccount(
                    id=new_id(),
                    phone_hash=phone_h,
                    phone_enc=self.cipher.encrypt(cmd.phone_e164),
                    display_name=cmd.display_name,
                    home_city_code=cmd.city_code,
                )
                self.uow.users.save(user)
                self.uow.outbox.add(
                    [
                        DomainEvent(
                            "UserRegistered",
                            user.id,
                            {"user_id": str(user.id), "city": cmd.city_code},
                        )
                    ]
                )
            creds = creds or Credentials(user_id=user.id)
            if email is not None and email_h is not None:
                creds.email_hash, creds.email_enc = email_h, self.email_cipher.encrypt(email)
            creds.set_password(password_hash, now)
            self.uow.credentials.save(creds)
            self.uow.commit()

        return _start_session(self.sessions, self.tokens, user)


# ---------------------------------------------------------------- password login
# Verifying against this when the account doesn't exist makes "no such user" take as long
# as "wrong password", so response times don't reveal who has an account.
_DUMMY_PASSWORD = "gigssy-timing-equaliser"


@dataclass
class PasswordLogin:
    uow: PasswordUnitOfWork
    sessions: SessionStore
    clock: Clock
    pepper: bytes
    tokens: AccessTokenIssuer
    hasher: PasswordHasher

    def __post_init__(self) -> None:
        self._dummy_hash = self.hasher.hash(_DUMMY_PASSWORD)

    def __call__(self, identifier: str, password: str) -> TokenPairDTO:
        now = self.clock.now()
        with self.uow:
            user = _find_user(self.uow, identifier, self.pepper)
            creds = self.uow.credentials.get(user.id) if user else None
            if user is None or creds is None or creds.password_hash is None:
                self.hasher.verify(self._dummy_hash, password)
                why = (
                    InvalidCredentials.NO_ACCOUNT
                    if user is None
                    else InvalidCredentials.NO_PASSWORD
                )
                raise InvalidCredentials("wrong phone/email or password", why)
            creds.ensure_not_locked(now)
            if not self.hasher.verify(creds.password_hash, password):
                creds.record_failure(now)
                self.uow.credentials.save(creds)
                self.uow.commit()
                raise InvalidCredentials(
                    "wrong phone/email or password", InvalidCredentials.WRONG_PASSWORD
                )
            if user.status is AccountStatus.DELETED:
                raise InvalidCredentials(
                    "wrong phone/email or password", InvalidCredentials.DELETED
                )
            creds.record_success()
            if self.hasher.needs_rehash(creds.password_hash):  # cost settings were raised
                creds.password_hash = self.hasher.hash(password)
            self.uow.credentials.save(creds)
            self.uow.commit()
        return _start_session(self.sessions, self.tokens, user)


# ---------------------------------------------------------------- forgot / reset
@dataclass
class ForgotPassword:
    """Send a reset code to the account's phone. Always "accepted", whether or not the
    account exists, so this can't be used to find out who is on Gigssy."""

    uow: PasswordUnitOfWork
    pepper: bytes
    cipher: PhoneCipher
    request_otp: RequestOtp

    def __call__(self, identifier: str, request_ip: str | None) -> None:
        with self.uow:
            user = _find_user(self.uow, identifier, self.pepper)
            if user is None or user.status is AccountStatus.DELETED or not user.phone_enc:
                return
            phone = self.cipher.decrypt(user.phone_enc)
        self.request_otp(RequestOtpCmd(phone, request_ip=request_ip))


@dataclass
class ResetPassword:
    """Code from "forgot password" + new password -> password changed, every other
    session signed out (a thief who knew the old password is kicked out), and this
    device signed in."""

    uow: PasswordUnitOfWork
    sessions: SessionRevoker
    clock: Clock
    pepper: bytes
    tokens: AccessTokenIssuer
    hasher: PasswordHasher
    cipher: PhoneCipher
    email_cipher: PhoneCipher

    def __call__(self, identifier: str, code: str, new_password: str) -> TokenPairDTO:
        now = self.clock.now()
        with self.uow:
            user = _find_user(self.uow, identifier, self.pepper)
            if user is None or not user.phone_enc:
                raise InvalidOtp("wrong or expired code")
            phone = self.cipher.decrypt(user.phone_enc)
            creds = self.uow.credentials.get(user.id) or Credentials(user_id=user.id)
            email = self.email_cipher.decrypt(creds.email_enc) if creds.email_enc else None
        check_password_policy(new_password, phone, email)
        password_hash = self.hasher.hash(new_password)

        with self.uow:
            try:
                challenge = self.uow.challenges.latest_for_phone(user.phone_hash)
            except NotFound:
                raise InvalidOtp("wrong or expired code") from None
            try:
                challenge.verify(code, now, self.pepper)
            finally:
                self.uow.challenges.save(challenge)
                self.uow.commit()

        with self.uow:
            creds = self.uow.credentials.get(user.id) or Credentials(user_id=user.id)
            creds.set_password(password_hash, now)
            self.uow.credentials.save(creds)
            self.uow.commit()

        self.sessions.revoke_all_for_user(user.id)
        return _start_session(self.sessions, self.tokens, user)
