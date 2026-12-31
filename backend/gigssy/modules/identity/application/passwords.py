"""Email / phone + password login, sign-up, "forgot password" and email codes.

One-time codes go where ``OTP_CHANNEL`` says (owner, 12 Dec 2026):

* ``sms``: the phone is the account's anchor. Sign-up proves it with a texted code, and
  "forgot password" texts a code to that phone.
* ``email`` (until the SMS DLT registration is approved): sign-up proves the EMAIL with a
  code sent by MSG91 Email; the mobile number is stored but not checked
  (``phone_verified = False``) and can't be taken by a second account. "Forgot password"
  and code sign-in use the account's email.

A reset code is an ordinary code for the account's phone or email. That is safe because such
a code already lets you sign in: a reset code grants nothing extra.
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
    consume_code,
    hash_phone,
    hash_refresh_token,
    issue_code,
)
from gigssy.modules.identity.domain.models import (
    AccountExists,
    AccountStatus,
    Credentials,
    EmailTaken,
    InvalidCredentials,
    InvalidEmail,
    InvalidOtp,
    OtpChannel,
    PhoneTaken,
    UserAccount,
    check_password_policy,
    mask_email,
    normalise_email,
)
from gigssy.shared.kernel import Clock, DomainEvent, new_id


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


class EmailCodeSender(Protocol):
    def send(self, email: str, code: str) -> None: ...
    def send_notice(self, email: str, changed: str) -> bool:
        """ "Your ``changed`` was changed" (A4). False = no template for it yet."""
        ...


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
    session_id = new_id()
    sessions.create_session(user.id, session_id, hash_refresh_token(refresh_raw))
    roles = frozenset(r.value for r in user.roles)
    return _issue_pair(tokens, user.id, roles, refresh_raw, session_id)


# ---------------------------------------------------------------- sign up
@dataclass(frozen=True)
class SignUpCmd:
    phone_e164: str
    code: str
    password: str
    display_name: str
    # None = not asked yet: ``profile_complete`` stays False, so the app opens the profile step
    # (photo, city, what they want to do) after sign-up. Never guess a city here.
    city_code: str | None = None
    email: str | None = None


@dataclass
class SignUp:
    """New account = name + phone + email + password, with a code that proves one of them.

    ``channel`` SMS: the code was texted to the phone. If that phone already has an account
    made by OTP login but no password yet, the password and email are added to it: the person
    just proved they own that phone.

    ``channel`` EMAIL: the code was emailed. The phone is only typed, so it may NOT reach an
    existing account (that would let anyone take one over by typing its number): a phone that
    is already on Gigssy -> 409 ACCOUNT_EXISTS (it has a password: sign in) or PHONE_TAKEN.
    """

    uow: PasswordUnitOfWork
    sessions: SessionStore
    clock: Clock
    pepper: bytes
    cipher: PhoneCipher
    tokens: AccessTokenIssuer
    hasher: PasswordHasher
    email_cipher: PhoneCipher
    channel: OtpChannel = OtpChannel.SMS

    def __call__(self, cmd: SignUpCmd) -> TokenPairDTO:
        if self.channel is OtpChannel.EMAIL:
            return self._by_email(cmd)
        if not cmd.email:  # owner's rule (4 Dec 2026): sign-up needs an email
            raise InvalidEmail("an email address is required")
        email = normalise_email(cmd.email)
        # Check the password before using up the code, so a weak one doesn't cost an SMS.
        check_password_policy(cmd.password, cmd.phone_e164, email)
        password_hash = self.hasher.hash(cmd.password)
        phone_h = hash_phone(cmd.phone_e164, self.pepper)
        email_h = hash_email(email, self.pepper) if email else None
        now = self.clock.now()

        consume_code(self.uow, self.clock, self.pepper, phone_h, cmd.code)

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

    def _by_email(self, cmd: SignUpCmd) -> TokenPairDTO:
        if not cmd.email:
            raise InvalidEmail("an email address is required")
        email = normalise_email(cmd.email)
        check_password_policy(cmd.password, cmd.phone_e164, email)
        phone_h = hash_phone(cmd.phone_e164, self.pepper)
        email_h = hash_email(email, self.pepper)
        # Say "already used" BEFORE the code is used up, so fixing the phone or email doesn't
        # need a new code. Checked again below, inside the write, for a race.
        with self.uow:
            self._ensure_free(phone_h, email_h)
        password_hash = self.hasher.hash(cmd.password)
        consume_code(self.uow, self.clock, self.pepper, email_h, cmd.code)
        now = self.clock.now()

        with self.uow:
            self._ensure_free(phone_h, email_h)
            user = UserAccount(
                id=new_id(),
                phone_hash=phone_h,
                phone_enc=self.cipher.encrypt(cmd.phone_e164),
                display_name=cmd.display_name,
                home_city_code=cmd.city_code,
                phone_verified=False,
            )
            self.uow.users.save(user)
            self.uow.outbox.add(
                [
                    DomainEvent(
                        "UserRegistered", user.id, {"user_id": str(user.id), "city": cmd.city_code}
                    )
                ]
            )
            creds = Credentials(
                user_id=user.id,
                email_hash=email_h,
                email_enc=self.email_cipher.encrypt(email),
                email_verified_at=now,
            )
            creds.set_password(password_hash, now)
            self.uow.credentials.save(creds)
            self.uow.commit()
        return _start_session(self.sessions, self.tokens, user)

    def _ensure_free(self, phone_h: bytes, email_h: bytes) -> None:
        user = self.uow.users.get_by_phone_hash(phone_h)
        if user is not None:
            creds = self.uow.credentials.get(user.id)
            if creds is not None and creds.password_hash is not None:
                raise AccountExists("this number already has an account; sign in instead")
            raise PhoneTaken("this mobile number is already used by another account")
        if self.uow.credentials.user_for_email(email_h) is not None:
            raise EmailTaken("this email is already used by another account")


# ---------------------------------------------------------------- email codes
@dataclass
class RequestEmailCode:
    """Email a 6-digit code (MSG91 Email). For sign-up, code sign-in, "forgot password" and
    the web deletion page. Same limits as SMS codes; the email is sent after the commit."""

    uow: PasswordUnitOfWork
    sender: EmailCodeSender
    clock: Clock
    pepper: bytes

    def __call__(self, raw_email: str, request_ip: str | None) -> str:
        """Returns the masked address the code went to ('a***@example.com')."""
        email = normalise_email(raw_email)
        _, code = issue_code(
            self.uow,
            self.clock,
            self.pepper,
            hash_email(email, self.pepper),
            request_ip,
            OtpChannel.EMAIL,
        )
        self.sender.send(email, code)
        return mask_email(email)


@dataclass
class SignInWithEmailCode:
    """Email + emailed code -> signed in. Only for existing accounts (sign-up needs a
    password and a phone): no account = the same 401 as a wrong code, so the endpoint can't
    be used to find out who is on Gigssy."""

    uow: PasswordUnitOfWork
    sessions: SessionStore
    clock: Clock
    pepper: bytes
    tokens: AccessTokenIssuer

    def __call__(self, raw_email: str, code: str) -> TokenPairDTO:
        try:
            email = normalise_email(raw_email)
        except InvalidEmail:
            raise InvalidOtp("wrong or expired code") from None
        email_h = hash_email(email, self.pepper)
        consume_code(self.uow, self.clock, self.pepper, email_h, code)
        with self.uow:
            user_id = self.uow.credentials.user_for_email(email_h)
            user = None if user_id is None else self.uow.users.get(user_id)
            if user is None or user.status is AccountStatus.DELETED:
                raise InvalidOtp("wrong or expired code")
            creds = self.uow.credentials.get(user.id)
            if creds is not None and creds.email_verified_at is None:
                creds.email_verified_at = self.clock.now()
                self.uow.credentials.save(creds)
            self.uow.commit()
        return _start_session(self.sessions, self.tokens, user)


# ---------------------------------------------------------------- password login
# Verifying against this when the account doesn't exist makes "no such user" take as long
# as "wrong password", so response times don't reveal who has an account.
_DUMMY_PASSWORD = "gigssy-timing-equaliser"


def make_dummy_hash(hasher: PasswordHasher) -> str:
    return hasher.hash(_DUMMY_PASSWORD)


@dataclass
class PasswordLogin:
    uow: PasswordUnitOfWork
    sessions: SessionStore
    clock: Clock
    pepper: bytes
    tokens: AccessTokenIssuer
    hasher: PasswordHasher
    # Made once by the caller and reused: this class is built for every request, and making
    # the hash here doubled the cost of each sign-in.
    dummy_hash: str = ""

    def __post_init__(self) -> None:
        self.dummy_hash = self.dummy_hash or make_dummy_hash(self.hasher)

    def __call__(self, identifier: str, password: str) -> TokenPairDTO:
        now = self.clock.now()
        with self.uow:
            user = _find_user(self.uow, identifier, self.pepper)
            creds = self.uow.credentials.get(user.id) if user else None
            if user is None or creds is None or creds.password_hash is None:
                self.hasher.verify(self.dummy_hash, password)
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
def _reset_by_email(user: UserAccount, channel: OtpChannel) -> bool:
    """An account whose number was taken off (A4) can only be reached by email."""
    return channel is OtpChannel.EMAIL or not user.phone_enc


@dataclass
class ForgotPassword:
    """Send a reset code to the account's phone (SMS) or email (EMAIL). Always "accepted",
    whether or not the account exists, so this can't be used to find out who is on Gigssy."""

    uow: PasswordUnitOfWork
    pepper: bytes
    cipher: PhoneCipher
    request_otp: RequestOtp
    channel: OtpChannel = OtpChannel.SMS
    request_email_code: RequestEmailCode | None = None
    email_cipher: PhoneCipher | None = None

    def __call__(self, identifier: str, request_ip: str | None) -> None:
        with self.uow:
            user = _find_user(self.uow, identifier, self.pepper)
            if user is None or user.status is AccountStatus.DELETED:
                return
            by_email = _reset_by_email(user, self.channel)
            if by_email:
                creds = self.uow.credentials.get(user.id)
                if creds is None or creds.email_enc is None:
                    return  # an old OTP-only account with no email: nothing to send to
                assert self.email_cipher is not None
                email = self.email_cipher.decrypt(creds.email_enc)
            else:
                phone = self.cipher.decrypt(user.phone_enc)
        if by_email:
            assert self.request_email_code is not None
            self.request_email_code(email, request_ip)
        else:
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
    channel: OtpChannel = OtpChannel.SMS

    def __call__(self, identifier: str, code: str, new_password: str) -> TokenPairDTO:
        now = self.clock.now()
        with self.uow:
            user = _find_user(self.uow, identifier, self.pepper)
            if user is None or user.status is AccountStatus.DELETED:
                raise InvalidOtp("wrong or expired code")
            by_email = _reset_by_email(user, self.channel)
            phone = self.cipher.decrypt(user.phone_enc) if user.phone_enc else None
            creds = self.uow.credentials.get(user.id) or Credentials(user_id=user.id)
            email = self.email_cipher.decrypt(creds.email_enc) if creds.email_enc else None
            target = creds.email_hash if by_email else user.phone_hash
        if target is None:  # email codes, but the account has no email
            raise InvalidOtp("wrong or expired code")
        check_password_policy(new_password, phone, email)
        password_hash = self.hasher.hash(new_password)
        consume_code(self.uow, self.clock, self.pepper, target, code)

        with self.uow:
            creds = self.uow.credentials.get(user.id) or Credentials(user_id=user.id)
            if by_email and creds.email_verified_at is None:
                creds.email_verified_at = now  # the code reached that inbox
            creds.set_password(password_hash, now)
            self.uow.credentials.save(creds)
            self.uow.commit()

        self.sessions.revoke_all_for_user(user.id)
        return _start_session(self.sessions, self.tokens, user)
