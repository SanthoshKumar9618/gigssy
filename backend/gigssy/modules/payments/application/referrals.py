"""F5.5 referral codes (owner's rules, 10 and 24 Dec 2026).

* Everyone has a code. A new person may enter one code, once, within ``ENTER_CODE_DAYS`` of
  joining and before their first finished gig.
* The referral counts when the new person's ID is approved (``KycDecided``), or at once when it
  already was. Rewarding on a checked ID, not on signup, stops fake signups being farmed.
* Both people get ``referral_days`` (30) of plan access, once per friend, and at most
  ``MAX_REWARDS`` rewards per person in ``REWARD_WINDOW``.
* A finished gig is a second look at the same rule: it covers people whose ID was approved
  after they entered a code but before this rule was live.

The free-unlock credits of the first version are gone: opening a contact is free. Their rows
stay in ``payments.unlock_credits`` for the data export.
"""

from __future__ import annotations

import secrets
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Protocol

from gigssy.modules.payments.application.plan import AccessBook
from gigssy.shared.kernel import Clock, Conflict, DomainEvent, NotFound

ENTER_CODE_DAYS = 7
MAX_REWARDS, REWARD_WINDOW = 12, timedelta(days=365)  # plan days, per person
CODE_LENGTH = 8
CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # no 0/O, 1/I: read out over the phone


# ---------------------------------------------------------------- errors
class ReferralCodeUnknown(NotFound):
    code = "REFERRAL_CODE_UNKNOWN"


class ReferralOwnCode(Conflict):
    code = "REFERRAL_OWN_CODE"


class ReferralAlreadySet(Conflict):
    code = "REFERRAL_ALREADY_SET"


class ReferralTooLate(Conflict):
    code = "REFERRAL_TOO_LATE"


# ---------------------------------------------------------------- ports
JoinedAtLookup = Callable[[uuid.UUID], "datetime | None"]  # Identity: when the account was made
FinishedGigsLookup = Callable[[uuid.UUID], int]  # Jobs: finished gigs as worker or client
IdApprovedLookup = Callable[[uuid.UUID], bool]  # Identity: is this person's ID verified?


class ReferralStore(Protocol):
    def code_of(self, user_id: uuid.UUID) -> str | None: ...
    def insert_code(self, user_id: uuid.UUID, code: str) -> bool: ...
    def owner_of(self, code: str) -> uuid.UUID | None: ...
    def referral_of(self, referee_id: uuid.UUID) -> Any: ...
    def insert_referral(self, referee_id: uuid.UUID, referrer_id: uuid.UUID, code: str) -> bool: ...
    def qualify(self, referee_id: uuid.UUID, at: datetime) -> uuid.UUID | None: ...
    def counts(self, user_id: uuid.UUID) -> dict[str, int]: ...


class ReferralUnitOfWork(Protocol):
    @property
    def referrals(self) -> ReferralStore: ...
    @property
    def payments(self) -> Any: ...
    @property
    def outbox(self) -> Any: ...
    @property
    def plan(self) -> Any: ...
    @property
    def refunds(self) -> Any: ...
    @property
    def audit(self) -> Any: ...
    def __enter__(self) -> ReferralUnitOfWork: ...
    def __exit__(self, *exc: object) -> None: ...
    def commit(self) -> None: ...


UowFactory = Callable[[], ReferralUnitOfWork]


# ---------------------------------------------------------------- pure rules
def new_code(choice: Callable[[str], str] = secrets.choice) -> str:
    return "".join(choice(CODE_ALPHABET) for _ in range(CODE_LENGTH))


def normalise_code(raw: str) -> str:
    """People type codes with spaces, dashes or lower case."""
    return "".join(ch for ch in raw.upper() if ch.isalnum())


def enter_code_until(joined_at: datetime | None) -> datetime | None:
    return joined_at + timedelta(days=ENTER_CODE_DAYS) if joined_at else None


# ---------------------------------------------------------------- summary
@dataclass(frozen=True)
class ReferralSummary:
    code: str
    invited: int  # people who entered my code
    qualified: int  # ... whose ID was approved
    referred_by_code: str | None  # the code I entered, if any
    can_enter_code: bool
    enter_code_until: datetime | None
    reward_days: int  # plan days per referral, for each person; 0 = switched off
    plan_days_earned: int  # plan days I got from referrals so far


@dataclass
class Referrals:
    uow_factory: UowFactory
    joined_at: JoinedAtLookup
    finished_gigs: FinishedGigsLookup
    id_approved: IdApprovedLookup
    plan: AccessBook
    clock: Clock
    make_code: Callable[[], str] = new_code

    def _ensure_code(self, uow: ReferralUnitOfWork, user_id: uuid.UUID) -> str:
        code = uow.referrals.code_of(user_id)
        while code is None:  # a clash on the 31^8 space is rare; just draw again
            candidate = self.make_code()
            if uow.referrals.insert_code(user_id, candidate):
                code = candidate
            else:
                code = uow.referrals.code_of(user_id)  # a parallel request made it first
        return code

    def _summary(self, uow: ReferralUnitOfWork, user_id: uuid.UUID) -> ReferralSummary:
        code = self._ensure_code(uow, user_id)
        c = uow.referrals.counts(user_id)
        mine = uow.referrals.referral_of(user_id)
        joined = self.joined_at(user_id)
        until = enter_code_until(joined)
        can = (
            mine is None
            and until is not None
            and self.clock.now() < until
            and self.finished_gigs(user_id) == 0
        )
        return ReferralSummary(
            code=code,
            invited=c["invited"],
            qualified=c["qualified"],
            referred_by_code=mine.code if mine is not None else None,
            can_enter_code=can,
            enter_code_until=until if mine is None else None,
            reward_days=uow.plan.settings().referral_days,
            plan_days_earned=uow.plan.referral_days_earned(user_id),
        )

    def summary(self, user_id: uuid.UUID) -> ReferralSummary:
        with self.uow_factory() as uow:
            out = self._summary(uow, user_id)
            uow.commit()  # keeps a newly made code
            return out

    def enter_code(self, user_id: uuid.UUID, raw_code: str) -> ReferralSummary:
        code = normalise_code(raw_code)
        with self.uow_factory() as uow:
            if uow.referrals.referral_of(user_id) is not None:
                raise ReferralAlreadySet("you have already used a referral code")
            owner = uow.referrals.owner_of(code) if len(code) == CODE_LENGTH else None
            if owner is None:
                raise ReferralCodeUnknown("no such referral code")
            if owner == user_id:
                raise ReferralOwnCode("you can't use your own code")
            until = enter_code_until(self.joined_at(user_id))
            if until is None or self.clock.now() >= until or self.finished_gigs(user_id) > 0:
                raise ReferralTooLate(
                    f"codes can be entered within {ENTER_CODE_DAYS} days of joining, "
                    "before your first finished gig"
                )
            if not uow.referrals.insert_referral(user_id, owner, code):
                raise ReferralAlreadySet("you have already used a referral code")
            # Their ID may have been approved before they typed the code: no event comes again.
            if self.id_approved(user_id):
                self._reward_days(uow, user_id, self.clock.now())
            out = self._summary(uow, user_id)
            uow.commit()
            return out

    # -- the reward, once per referred person
    def _reward_days(self, uow: ReferralUnitOfWork, referee: uuid.UUID, now: datetime) -> int:
        """Plan days for both. Someone at the yearly limit gets none; the other still does.
        Returns how many people got days: 0 when not referred, or already counted."""
        referrer = uow.referrals.qualify(referee, now)
        if referrer is None:
            return 0
        settings = uow.plan.settings()
        days = settings.referral_days
        given = 0
        # A fixed order, so two referrals between the same people can't lock each other out.
        for person in sorted((referrer, referee)):
            self.plan.ensure(uow, settings, person, now)  # locks: two rewards can't both be 12th
            if uow.plan.referral_rewards_since(person, now - REWARD_WINDOW) >= MAX_REWARDS:
                continue
            if self.plan.extend(uow, settings, person, days, "referral", now, referee_id=referee):
                given += 1
                uow.outbox.add(
                    [
                        DomainEvent(
                            "ReferralRewarded",
                            person,
                            {"user_id": str(person), "days": str(days)},
                        )
                    ]
                )
        return given

    def on_kyc_decided(self, event: DomainEvent) -> int:
        """ID approved -> plan days for both. A redelivered event finds it already counted."""
        if event.payload.get("outcome") != "approved":
            return 0
        with self.uow_factory() as uow:
            given = self._reward_days(
                uow, uuid.UUID(str(event.payload["user_id"])), self.clock.now()
            )
            uow.commit()
        return given

    def on_gig_completed(self, event: DomainEvent) -> int:
        """People in the gig whose ID is approved but whose referral was never counted."""
        p = event.payload
        people = [str(p.get("client_id") or ""), *str(p.get("freelancer_ids") or "").split(",")]
        approved = [uuid.UUID(x) for x in people if x and self.id_approved(uuid.UUID(x))]
        now = self.clock.now()
        granted = 0
        with self.uow_factory() as uow:
            for referee in approved:
                granted += self._reward_days(uow, referee, now)
            uow.commit()
        return granted
