"""Change the phone or email of an account (A4).

* **The person** (``ChangeMyContact``): a code sent to the NEW phone or email, plus the password.
  The code shows the new contact is theirs; the password that it isn't just somebody holding their
  unlocked phone.
* **Staff** (``StaffContactChanges``), for people who lost both, or whose number belongs to someone
  else now: one admin asks, another decides, as with refunds. Staff only set a new EMAIL, which
  also takes the lost number and the password off the account. The person then sets a new password
  by email and adds the new phone themself, with a code: nobody at Gigssy ever types a phone
  number into an account.

After every change all devices are signed out, and the account is told: inbox, push, and an email
to the address the account had before.

A number somebody only typed at email sign-up (``phone_verified`` False) goes to the person who
proves it with a code. The other account keeps its email sign-in and is told.
"""

from __future__ import annotations

import secrets
import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Protocol

from gigssy.modules.identity.application.passwords import (
    CredentialRepository,
    PasswordHasher,
    PasswordUnitOfWork,
    _start_session,
    hash_email,
)
from gigssy.modules.identity.application.use_cases import (
    AccessTokenIssuer,
    PhoneCipher,
    SessionStore,
    TokenPairDTO,
    consume_code,
    hash_phone,
)
from gigssy.modules.identity.domain.models import (
    AccountStatus,
    Credentials,
    EmailTaken,
    InvalidOtp,
    KycBadgeStatus,
    PhoneTaken,
    UserAccount,
    UserRole,
    mask_email,
    normalise_email,
)
from gigssy.shared.audit import AuditEntry, AuditWriter
from gigssy.shared.kernel import (
    Clock,
    Conflict,
    DomainError,
    DomainEvent,
    Forbidden,
    NotFound,
    new_id,
)


# 422, not 401: the caller IS signed in, and the app answers a 401 by refreshing its session and
# sending the request again, which would count one wrong password twice.
class WrongPassword(DomainError):
    code = "WRONG_PASSWORD"
    http_status = 422


class WrongCode(InvalidOtp):
    http_status = 422


class PasswordMissing(Conflict):
    """Made with a phone code only, so there is nothing to check the person with."""

    code = "PASSWORD_MISSING"


class SecondAdminNeeded(Forbidden):
    code = "TWO_PERSON_RULE"


class ContactChangesStore(Protocol):
    def add(self, row: dict[str, Any]) -> None: ...
    def get_for_update(self, change_id: uuid.UUID) -> dict[str, Any] | None: ...
    def decide(
        self, change_id: uuid.UUID, status: str, by: uuid.UUID, at: datetime, note: str | None
    ) -> None: ...
    def sign_out(self, user_id: uuid.UUID, at: datetime, forget_devices: bool) -> None: ...


class ContactUnitOfWork(PasswordUnitOfWork, Protocol):
    @property
    def credentials(self) -> CredentialRepository: ...
    @property
    def contacts(self) -> ContactChangesStore: ...
    @property
    def audit(self) -> AuditWriter: ...
    def __enter__(self) -> ContactUnitOfWork: ...


def _announce(
    uow: ContactUnitOfWork, user_id: uuid.UUID, change_id: uuid.UUID, kind: str, source: str
) -> None:
    """Told to the person by Notifications (inbox) and Identity (email); no address in here."""
    payload = {
        "user_id": str(user_id), "change_id": str(change_id), "kind": kind, "source": source
    }  # fmt: skip
    uow.outbox.add([DomainEvent("ContactChanged", user_id, payload)])


def _row(user_id: uuid.UUID, kind: str, source: str, now: datetime, **more: Any) -> dict[str, Any]:
    empty = dict.fromkeys(
        ("old_enc", "new_enc", "reason", "requested_by", "decided_by", "decided_at")
    )
    row = {
        "id": new_id(), "user_id": user_id, "kind": kind, "source": source, "requested_at": now
    }  # fmt: skip
    return empty | row | more


@dataclass
class ChangeMyContact:
    uow: ContactUnitOfWork
    sessions: SessionStore
    clock: Clock
    pepper: bytes
    cipher: PhoneCipher
    email_cipher: PhoneCipher
    tokens: AccessTokenIssuer
    hasher: PasswordHasher

    def phone(
        self, user_id: uuid.UUID, phone_e164: str, code: str, password: str, ip: str | None
    ) -> TokenPairDTO:
        self._check_password(user_id, password)
        phone_h = hash_phone(phone_e164, self.pepper)
        self._use_code(phone_h, code)
        now = self.clock.now()
        with self.uow as uow:
            user = uow.users.get(user_id)
            holder = uow.users.get_by_phone_hash(phone_h)
            if holder is not None and holder.id != user_id:
                # Said only now, to somebody who proved the number is theirs.
                if holder.phone_verified:
                    raise PhoneTaken("this mobile number is already used by another account")
                self._take_from(uow, holder, now)
            if user.phone_verified and user.phone_hash == phone_h:
                raise Conflict("this is already your mobile number")
            row = _row(
                user_id, "phone", "self", now,
                old_enc=user.phone_enc or None,
                new_enc=self.cipher.encrypt(phone_e164),
            )  # fmt: skip
            user.set_phone(phone_h, row["new_enc"])
            uow.users.save(user)
            return self._finish(uow, user, row, now, ip)

    def email(
        self, user_id: uuid.UUID, raw_email: str, code: str, password: str, ip: str | None
    ) -> TokenPairDTO:
        email = normalise_email(raw_email)
        self._check_password(user_id, password)
        email_h = hash_email(email, self.pepper)
        self._use_code(email_h, code)
        now = self.clock.now()
        with self.uow as uow:
            user = uow.users.get(user_id)
            owner = uow.credentials.user_for_email(email_h)
            if owner is not None and owner != user_id:
                raise EmailTaken("this email is already used by another account")
            creds = uow.credentials.get(user_id)
            assert creds is not None  # the password was checked against it
            if owner == user_id and creds.email_verified_at is not None:
                raise Conflict("this is already your email address")
            row = _row(
                user_id, "email", "self", now,
                old_enc=creds.email_enc,
                new_enc=self.email_cipher.encrypt(email),
            )  # fmt: skip
            creds.set_email(email_h, row["new_enc"], now)
            uow.credentials.save(creds)
            return self._finish(uow, user, row, now, ip)

    def _check_password(self, user_id: uuid.UUID, password: str) -> None:
        """Wrong ones count towards the same lock as at sign-in (5, then 15 minutes)."""
        now = self.clock.now()
        with self.uow as uow:
            creds = uow.credentials.get(user_id)
            if creds is None or creds.password_hash is None:
                raise PasswordMissing("this account has no password yet")
            creds.ensure_not_locked(now)
            right = self.hasher.verify(creds.password_hash, password)
            if right:
                creds.record_success()
            else:
                creds.record_failure(now)
            uow.credentials.save(creds)
            uow.commit()
        if not right:
            raise WrongPassword("wrong password")

    def _use_code(self, target: bytes, code: str) -> None:
        try:
            consume_code(self.uow, self.clock, self.pepper, target, code)
        except InvalidOtp:
            raise WrongCode("wrong or expired code") from None

    def _take_from(self, uow: ContactUnitOfWork, holder: UserAccount, now: datetime) -> None:
        creds = uow.credentials.get(holder.id)
        if creds is None or creds.email_enc is None:  # they could never sign in again
            raise PhoneTaken("this mobile number is already used by another account")
        row = _row(
            holder.id, "phone_removed", "proved", now, old_enc=holder.phone_enc, decided_at=now
        )
        holder.remove_phone(secrets.token_bytes(32))
        uow.users.save(holder)
        uow.contacts.add(row | {"status": "applied"})
        uow.audit.append(
            AuditEntry(None, "system", "contact.phone_removed", "user", holder.id,
                       {"why": "another person proved it"}, None)
        )  # fmt: skip
        _announce(uow, holder.id, row["id"], "phone_removed", "proved")

    def _finish(
        self,
        uow: ContactUnitOfWork,
        user: UserAccount,
        row: dict[str, Any],
        now: datetime,
        ip: str | None,
    ) -> TokenPairDTO:
        uow.contacts.add(row | {"status": "applied", "decided_at": now})
        uow.contacts.sign_out(user.id, now, forget_devices=False)  # their phones hear about it
        uow.audit.append(
            AuditEntry(user.id, "user", f"contact.{row['kind']}", "user", user.id, {}, ip)
        )
        _announce(uow, user.id, row["id"], row["kind"], "self")
        uow.commit()
        return _start_session(self.sessions, self.tokens, user)


@dataclass
class StaffContactChanges:
    uow: ContactUnitOfWork
    clock: Clock
    pepper: bytes
    email_cipher: PhoneCipher

    def ask_email(
        self, staff_id: uuid.UUID, user_id: uuid.UUID, raw_email: str, reason: str, ip: str | None
    ) -> uuid.UUID:
        email = normalise_email(raw_email)
        with self.uow as uow:
            user = self._person(uow, staff_id, user_id)
            self._id_was_checked(user)
            self._email_is_free(uow, email)
            creds = uow.credentials.get(user_id)
            row = _row(
                user_id, "email", "staff", self.clock.now(),
                old_enc=creds.email_enc if creds else None,
                new_enc=self.email_cipher.encrypt(email),
                reason=reason, requested_by=staff_id,
            )  # fmt: skip
            return self._ask(uow, staff_id, row, {"new": mask_email(email)}, ip)

    def ask_phone_removal(
        self, staff_id: uuid.UUID, user_id: uuid.UUID, reason: str, ip: str | None
    ) -> uuid.UUID:
        with self.uow as uow:
            user = self._person(uow, staff_id, user_id)
            self._can_lose_phone(uow, user)
            row = _row(
                user_id, "phone_removed", "staff", self.clock.now(),
                old_enc=user.phone_enc, reason=reason, requested_by=staff_id,
            )  # fmt: skip
            return self._ask(uow, staff_id, row, {}, ip)

    def decide(
        self, staff_id: uuid.UUID, change_id: uuid.UUID, approve: bool, note: str, ip: str | None
    ) -> None:
        now = self.clock.now()
        with self.uow as uow:
            row = uow.contacts.get_for_update(change_id)
            if row is None or row["source"] != "staff":
                raise NotFound("contact change")
            if row["status"] != "requested":
                raise Conflict(f"already {row['status']}")
            user_id = row["user_id"]
            if staff_id == user_id:
                raise Forbidden("you can't decide about your own account")
            if approve:
                if staff_id == row["requested_by"]:
                    raise SecondAdminNeeded("a second admin must approve; you asked for this")
                self._apply(uow, staff_id, row, now)
            status = "applied" if approve else "rejected"
            uow.contacts.decide(change_id, status, staff_id, now, note)
            data = {"change_id": str(change_id), "kind": row["kind"], "note": note}
            uow.audit.append(
                AuditEntry(staff_id, "staff", f"contact.{status}", "user", user_id, data, ip)
            )
            if approve:
                _announce(uow, user_id, change_id, row["kind"], "staff")
            uow.commit()

    def _apply(
        self, uow: ContactUnitOfWork, staff_id: uuid.UUID, row: dict[str, Any], now: datetime
    ) -> None:
        """Every check again: days can pass between asking and approving."""
        user = self._person(uow, staff_id, row["user_id"])
        creds = uow.credentials.get(user.id) or Credentials(user_id=user.id)
        current = creds.email_enc if row["kind"] == "email" else user.phone_enc
        if bytes(current or b"") != bytes(row["old_enc"] or b""):
            raise Conflict("the account changed since this was asked; reject it and ask again")
        if row["kind"] == "email":
            self._id_was_checked(user)
            email = self.email_cipher.decrypt(bytes(row["new_enc"]))
            self._email_is_free(uow, email)
            # Not verified yet: the person proves it with the code that sets the new password.
            creds.set_email(hash_email(email, self.pepper), bytes(row["new_enc"]), None)
            creds.password_hash = None  # whoever knew the old one is out
            creds.record_success()  # and an old lock with it
            uow.credentials.save(creds)
            # The lost number too: its next holder could sign in with a texted code, and signing
            # up with it would even set a password here. The person adds a new one with a code.
            user.remove_phone(secrets.token_bytes(32))
            uow.users.save(user)
        else:
            self._can_lose_phone(uow, user)
            user.remove_phone(secrets.token_bytes(32))
            uow.users.save(user)
        # A phone that may be in the wrong hands gets no more alerts either.
        uow.contacts.sign_out(user.id, now, forget_devices=True)

    def _ask(
        self,
        uow: ContactUnitOfWork,
        staff_id: uuid.UUID,
        row: dict[str, Any],
        data: dict[str, Any],
        ip: str | None,
    ) -> uuid.UUID:
        uow.contacts.add(row | {"status": "requested"})
        change_id: uuid.UUID = row["id"]
        data = data | {"change_id": str(change_id), "kind": row["kind"], "reason": row["reason"]}
        uow.audit.append(
            AuditEntry(staff_id, "staff", "contact.asked", "user", row["user_id"], data, ip)
        )
        uow.commit()
        return change_id

    @staticmethod
    def _person(uow: ContactUnitOfWork, staff_id: uuid.UUID, user_id: uuid.UUID) -> UserAccount:
        if staff_id == user_id:
            raise Forbidden("you can't decide about your own account")
        user = uow.users.get(user_id)
        if user.status is AccountStatus.DELETED:
            raise Conflict("this account is erased")
        if user.roles & {UserRole.ADMIN, UserRole.REVIEWER}:
            # As with the admin role: two stolen console sessions must not open a staff account.
            raise Conflict("a staff account is only changed on the server")
        return user

    @staticmethod
    def _id_was_checked(user: UserAccount) -> None:
        if user.kyc_status is not KycBadgeStatus.VERIFIED:
            raise Conflict("this account has no approved ID to compare the person with")

    def _email_is_free(self, uow: ContactUnitOfWork, email: str) -> None:
        if uow.credentials.user_for_email(hash_email(email, self.pepper)) is not None:
            raise EmailTaken("this email is already used by an account")

    @staticmethod
    def _can_lose_phone(uow: ContactUnitOfWork, user: UserAccount) -> None:
        if not user.phone_enc:
            raise Conflict("this account has no phone number")
        creds = uow.credentials.get(user.id)
        if creds is None or creds.email_enc is None:
            raise Conflict("this account has no email, so nobody could sign in to it any more")
