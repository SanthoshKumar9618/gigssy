"""The second sign-in step for staff (A5): after the password or the one-time code, a code from an
authenticator app. Without it a stolen staff password opens people's ID photos.

* The first sign-in without one leads to setting it up; the staff pages stay closed until then.
* A session that passed is marked in the database (``sessions.second_step_at``) and stays open for
  ``SECOND_STEP_TTL``. ``shared.auth.current_staff`` asks for the mark on every staff request.
* Ten recovery codes for a lost phone; each works once.
* Another admin can reset it: everything is signed out and the person sets it up again. For the
  only admin there is ``python -m gigssy.staff_role --reset-second-step`` on the server.

Five wrong codes stop the step for 15 minutes, counted in the database for all API processes.
"""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Protocol

from gigssy.modules.identity.application.contact import ContactChangesStore
from gigssy.modules.identity.application.use_cases import (
    IdentityUnitOfWork,
    PhoneCipher,
)
from gigssy.modules.identity.domain import totp
from gigssy.shared.audit import AuditEntry, AuditWriter
from gigssy.shared.kernel import Clock, Conflict, DomainError, DomainEvent, Forbidden

SECOND_STEP_TTL = timedelta(hours=12)  # a working day, then a new code
MAX_FAILURES = 5
LOCK = timedelta(minutes=15)
RECOVERY_CODES = 10
# No 0/O, 1/I/L: they are read from paper.
_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"


class WrongSecondCode(DomainError):
    """422, not 401: the caller is signed in, and a 401 would make the console refresh and send
    the same code again, counting it twice."""

    code = "SECOND_STEP_WRONG_CODE"
    http_status = 422


class SecondStepLocked(DomainError):
    code = "SECOND_STEP_LOCKED"
    http_status = 429


@dataclass
class SecondStep:
    user_id: uuid.UUID
    key_enc: bytes | None = None
    set_up_at: datetime | None = None
    pending_enc: bytes | None = None
    last_step: int = 0
    failed_attempts: int = 0
    locked_until: datetime | None = None


class SecondStepStore(Protocol):
    def get_for_update(self, user_id: uuid.UUID) -> SecondStep: ...
    def save(self, row: SecondStep) -> None: ...
    def delete(self, user_id: uuid.UUID) -> None: ...
    def replace_codes(self, user_id: uuid.UUID, hashes: list[bytes]) -> None: ...
    def use_code(self, user_id: uuid.UUID, code_hash: bytes, at: datetime) -> bool: ...
    def codes_left(self, user_id: uuid.UUID) -> int: ...
    def mark_passed(self, user_id: uuid.UUID, session_id: uuid.UUID, at: datetime) -> bool: ...
    def forget_passed(self, user_id: uuid.UUID, but: uuid.UUID) -> None: ...


class SecondStepUnitOfWork(IdentityUnitOfWork, Protocol):
    @property
    def second_step(self) -> SecondStepStore: ...
    @property
    def contacts(self) -> ContactChangesStore: ...
    @property
    def audit(self) -> AuditWriter: ...
    def __enter__(self) -> SecondStepUnitOfWork: ...


@dataclass(frozen=True)
class SetupKey:
    key: str
    link: str


@dataclass(frozen=True)
class Who:
    """The member of staff who is signing in, and the session they do it with."""

    user_id: uuid.UUID
    session_id: uuid.UUID
    ip: str | None


def _clean(code: str) -> str:
    return re.sub(r"[\s-]", "", code).upper()


def new_recovery_codes() -> list[str]:
    raw = ["".join(secrets.choice(_ALPHABET) for _ in range(10)) for _ in range(RECOVERY_CODES)]
    return [f"{c[:5]}-{c[5:]}" for c in raw]


@dataclass
class StaffSecondStep:
    uow: SecondStepUnitOfWork
    clock: Clock
    pepper: bytes
    cipher: PhoneCipher
    issuer: str

    def codes_left(self, user_id: uuid.UUID) -> tuple[bool, int]:
        """(is it set up, unused recovery codes)"""
        with self.uow as uow:
            row = uow.second_step.get_for_update(user_id)
            return row.key_enc is not None, uow.second_step.codes_left(user_id)

    # -------------------------------------------------------- setting it up
    def start(self, who: Who, code: str | None) -> SetupKey:
        """A new key. Moving to another phone needs a code of the old one (or a recovery code):
        an open console alone must not be enough to take the account over."""
        key = totp.new_key()
        with self.uow as uow:
            row = uow.second_step.get_for_update(who.user_id)
            if row.key_enc is not None:
                self._prove(uow, row, who, code or "")
            row.pending_enc = self.cipher.encrypt(totp.key_text(key))
            uow.second_step.save(row)
            name = uow.users.get(who.user_id).display_name
            uow.commit()
        return SetupKey(totp.key_text(key), totp.setup_link(key, self.issuer, name))

    def confirm(self, who: Who, code: str) -> list[str]:
        """The first code of the new key switches it on. Returns the recovery codes: shown once,
        only their hashes are kept."""
        now = self.clock.now()
        with self.uow as uow:
            row = uow.second_step.get_for_update(who.user_id)
            if row.pending_enc is None:
                raise Conflict("start the set-up again")
            step = totp.matching_step(self._key(row.pending_enc), _clean(code), now)
            if step is None:
                raise WrongSecondCode("that code doesn't match the new key")
            moved = row.key_enc is not None
            uow.second_step.save(
                SecondStep(who.user_id, row.pending_enc, set_up_at=now, last_step=step)
            )
            codes = self._new_codes(uow, who.user_id)
            uow.second_step.forget_passed(who.user_id, but=who.session_id)
            self._pass(uow, who, now)
            self._log(uow, who, "staff.second_step_set_up", {"new_phone": moved})
            self._tell(uow, who.user_id, "set_up")
            uow.commit()
        return codes

    # -------------------------------------------------------- signing in
    def verify(self, who: Who, code: str) -> None:
        now = self.clock.now()
        with self.uow as uow:
            row = uow.second_step.get_for_update(who.user_id)
            if row.key_enc is None:
                raise Conflict("set up the authenticator app first")
            self._prove(uow, row, who, code)
            self._pass(uow, who, now)
            uow.commit()

    def new_codes(self, who: Who, code: str) -> list[str]:
        """The old recovery codes stop working."""
        with self.uow as uow:
            row = uow.second_step.get_for_update(who.user_id)
            if row.key_enc is None:
                raise Conflict("set up the authenticator app first")
            self._prove(uow, row, who, code)
            codes = self._new_codes(uow, who.user_id)
            self._log(uow, who, "staff.recovery_codes_new", {})
            uow.commit()
        return codes

    # -------------------------------------------------------- another admin
    def reset(self, admin_id: uuid.UUID, user_id: uuid.UUID, reason: str, ip: str | None) -> None:
        if admin_id == user_id:
            raise Forbidden("another admin has to reset yours")
        with self.uow as uow:
            uow.users.get(user_id)  # 404 for nobody
            if not reset_second_step(uow, user_id, self.clock.now()):
                raise Conflict("this person has no second step set up")
            data: dict[str, object] = {"reason": reason, "via": "console"}
            uow.audit.append(
                AuditEntry(admin_id, "staff", "staff.second_step_reset", "user", user_id, data, ip)
            )
            uow.commit()

    # -------------------------------------------------------- parts
    def _key(self, enc: bytes) -> bytes:
        import base64

        text = self.cipher.decrypt(enc)
        return base64.b32decode(text + "=" * (-len(text) % 8))

    def _hash(self, code: str) -> bytes:
        return hmac.new(self.pepper, b"recovery:" + code.encode(), hashlib.sha256).digest()

    def _new_codes(self, uow: SecondStepUnitOfWork, user_id: uuid.UUID) -> list[str]:
        codes = new_recovery_codes()
        uow.second_step.replace_codes(user_id, [self._hash(_clean(c)) for c in codes])
        return codes

    def _prove(self, uow: SecondStepUnitOfWork, row: SecondStep, who: Who, code: str) -> None:
        """A code of the app or a recovery code. A wrong one is counted and COMMITTED before the
        error, or the rollback would forget it."""
        now = self.clock.now()
        if row.locked_until is not None and now < row.locked_until:
            raise SecondStepLocked("too many wrong codes; try again in 15 minutes")
        assert row.key_enc is not None
        clean = _clean(code)
        if re.fullmatch(r"[0-9]{6}", clean):
            step = totp.matching_step(self._key(row.key_enc), clean, now, after=row.last_step)
            ok = step is not None
            row.last_step = step or row.last_step
        else:
            ok = uow.second_step.use_code(who.user_id, self._hash(clean), now)
            if ok:
                left = uow.second_step.codes_left(who.user_id)
                self._log(uow, who, "staff.recovery_code_used", {"left": left})
                self._tell(uow, who.user_id, "recovery_code")
        if ok:
            row.failed_attempts, row.locked_until = 0, None
            uow.second_step.save(row)
            return
        row.failed_attempts += 1
        if row.failed_attempts >= MAX_FAILURES:
            row.failed_attempts, row.locked_until = 0, now + LOCK
            self._log(uow, who, "staff.second_step_locked", {})
        uow.second_step.save(row)
        uow.commit()
        raise WrongSecondCode("wrong or already used code")

    def _pass(self, uow: SecondStepUnitOfWork, who: Who, now: datetime) -> None:
        if not uow.second_step.mark_passed(who.user_id, who.session_id, now):
            raise Conflict("this session has ended; sign in again")

    def _log(
        self, uow: SecondStepUnitOfWork, who: Who, action: str, data: dict[str, object]
    ) -> None:
        uow.audit.append(
            AuditEntry(who.user_id, "staff", action, "user", who.user_id, data, who.ip)
        )

    @staticmethod
    def _tell(uow: SecondStepUnitOfWork, user_id: uuid.UUID, change: str) -> None:
        _tell(uow, user_id, change)


def _tell(uow: SecondStepUnitOfWork, user_id: uuid.UUID, change: str) -> None:
    payload = {"user_id": str(user_id), "change": change}
    uow.outbox.add([DomainEvent("StaffSecondStepChanged", user_id, payload)])


def reset_second_step(uow: SecondStepUnitOfWork, user_id: uuid.UUID, now: datetime) -> bool:
    """Also for the server tool. False = there was none. Signs the person out everywhere; the
    caller writes the audit entry and commits."""
    if uow.second_step.get_for_update(user_id).key_enc is None:
        return False
    uow.second_step.delete(user_id)
    uow.contacts.sign_out(user_id, now, forget_devices=False)
    _tell(uow, user_id, "reset")
    return True
