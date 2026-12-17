"""F5.5 referral codes and free-unlock credits (owner's rules, 10 Dec 2026).

* Everyone has a personal code (8 letters/digits, no look-alikes such as 0/O or 1/I).
* A new person may enter ONE code within ``ENTER_CODE_DAYS`` of joining and before their first
  finished gig, so an old account can't be "referred" just for the reward.
* The referral counts when the new person finishes their first gig, as worker OR client
  (``GigCompleted``). Then the referrer AND the new person each get one free unlock credit.
  Rewarding on a finished gig, not on signup, stops fake signups being farmed for credits.
* A credit pays for one contact unlock instead of the gateway: an order with gateway
  ``'credit'`` that is paid at once. No money moves, so there is no payment row and no ledger
  line. If the gig is then cancelled (BR-12), the credit comes back instead of a refund.
* Worker plan (owner, 12 Dec 2026): while the admin has the ``plan`` model on, the reward is
  ``referral_days`` (30) of plan access for BOTH people instead of a credit. Same trigger
  (the friend's first finished gig), same one-time rule (unique per person and friend).
  Credits already earned stay usable.
"""

from __future__ import annotations

import secrets
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Protocol

from gigssy.modules.payments.application.plan import AccessBook
from gigssy.modules.payments.application.unlocks import (
    JOB_LIVE,
    AlreadyUnlocked,
    ApplicationFactsLookup,
    JobClosed,
    NotAccepted,
    PriceBook,
    PriceNotSet,
    UnlockOrderResult,
    _result,
)
from gigssy.shared.kernel import Clock, Conflict, DomainEvent, Forbidden, NotFound, new_id

ENTER_CODE_DAYS = 7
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


class NoUnlockCredit(Conflict):
    code = "NO_UNLOCK_CREDIT"


class PaymentPending(Conflict):
    code = "PAYMENT_PENDING"


# ---------------------------------------------------------------- ports
JoinedAtLookup = Callable[[uuid.UUID], "datetime | None"]  # Identity: when the account was made
FinishedGigsLookup = Callable[[uuid.UUID], int]  # Jobs: finished gigs as worker or client


class ReferralStore(Protocol):
    def code_of(self, user_id: uuid.UUID) -> str | None: ...
    def insert_code(self, user_id: uuid.UUID, code: str) -> bool: ...
    def owner_of(self, code: str) -> uuid.UUID | None: ...
    def referral_of(self, referee_id: uuid.UUID) -> Any: ...
    def insert_referral(self, referee_id: uuid.UUID, referrer_id: uuid.UUID, code: str) -> bool: ...
    def qualify(self, referee_id: uuid.UUID, at: datetime) -> uuid.UUID | None: ...
    def grant_credit(self, user_id: uuid.UUID, referee_id: uuid.UUID, at: datetime) -> bool: ...
    def counts(self, user_id: uuid.UUID) -> dict[str, int]: ...
    def unused_credit_for_update(self, user_id: uuid.UUID) -> uuid.UUID | None: ...
    def use_credit(self, credit_id: uuid.UUID, order_id: uuid.UUID, at: datetime) -> None: ...
    def insert_credit_order(
        self,
        order_id: uuid.UUID,
        user_id: uuid.UUID,
        application_id: uuid.UUID,
        amount_paise: int,
        credit_id: uuid.UUID,
        idempotency_key: str,
        at: datetime,
    ) -> bool: ...
    def give_back_credit(self, application_id: uuid.UUID) -> bool: ...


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
    qualified: int  # ... of whom finished a first gig (each earned me a credit)
    credits_available: int
    credits_used: int
    referred_by_code: str | None  # the code I entered, if any
    can_enter_code: bool
    enter_code_until: datetime | None
    reward: str = "unlock_credit"  # what a referral gives now: unlock_credit | plan_days
    reward_days: int = 0  # plan days per referral, for each person (when reward = plan_days)
    plan_days_earned: int = 0  # plan days I got from referrals so far


@dataclass
class Referrals:
    uow_factory: UowFactory
    joined_at: JoinedAtLookup
    finished_gigs: FinishedGigsLookup
    clock: Clock
    make_code: Callable[[], str] = new_code
    plan: AccessBook | None = None  # worker plan: rewards are plan days while it is on

    def _plan_reward_days(self, uow: ReferralUnitOfWork) -> int:
        """Plan days per referral now, or 0 when the reward is an unlock credit."""
        if self.plan is None:
            return 0
        settings = uow.plan.settings()
        return settings.referral_days if settings.plan_on else 0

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
        reward_days = self._plan_reward_days(uow)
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
            credits_available=c["available"],
            credits_used=c["used"],
            referred_by_code=mine.code if mine is not None else None,
            can_enter_code=can,
            enter_code_until=until if mine is None else None,
            reward="plan_days" if reward_days else "unlock_credit",
            reward_days=reward_days,
            plan_days_earned=uow.plan.referral_days_earned(user_id) if self.plan else 0,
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
            out = self._summary(uow, user_id)
            uow.commit()
            return out

    # -- GigCompleted -> reward both sides, once
    def on_gig_completed(self, event: DomainEvent) -> int:
        p = event.payload
        people = [str(p.get("client_id") or "")]
        people += str(p.get("freelancer_ids") or "").split(",")
        granted = 0
        now = self.clock.now()
        with self.uow_factory() as uow:
            days = self._plan_reward_days(uow)
            for raw in people:
                if not raw:
                    continue
                referee = uuid.UUID(raw)
                referrer = uow.referrals.qualify(referee, now)
                if referrer is None:
                    continue  # not referred, or already counted (a redelivered event)
                for person in (referrer, referee):
                    if days and self.plan is not None:
                        granted += self.plan.extend(
                            uow,
                            uow.plan.settings(),
                            person,
                            days,
                            "referral",
                            now,
                            referee_id=referee,
                        )
                    else:
                        granted += uow.referrals.grant_credit(person, referee, now)
            uow.commit()
        return granted


# ---------------------------------------------------------------- pay an unlock with a credit
@dataclass
class UnlockWithCredit:
    uow_factory: UowFactory
    prices: PriceBook
    facts: ApplicationFactsLookup
    clock: Clock

    def __call__(
        self, user_id: uuid.UUID, application_id: uuid.UUID, idempotency_key: str
    ) -> UnlockOrderResult:
        facts = self.facts(application_id)
        if facts is None:
            raise NotFound("application")
        if facts.freelancer_id != user_id:
            raise Forbidden("only the accepted freelancer can unlock this contact")
        if facts.status == "unlocked":
            raise AlreadyUnlocked("contact already unlocked")
        if facts.status != "accepted":
            raise NotAccepted("the client must accept you before you can unlock (BR-06)")
        if facts.job_status not in JOB_LIVE:
            raise JobClosed("this gig is already finished or cancelled")
        now = self.clock.now()
        # The order records what the unlock was worth (amount_paise > 0 in the schema).
        price = self.prices.current("unlock", facts.category, now)
        if price is None:
            raise PriceNotSet(f"no unlock price for {facts.category!r} yet")

        with self.uow_factory() as uow:
            same_key = uow.payments.order_by_key(user_id, idempotency_key)
            if same_key is not None:  # a double tap: the same answer
                return _result(same_key, uow.payments.is_unlocked(application_id))
            live = uow.payments.live_unlock_order(application_id)
            if live is not None and live.status == "created":
                # A gateway payment may still land; unlocking now could charge them for nothing.
                raise PaymentPending("a payment for this unlock is still in progress")
            if live is not None:
                raise AlreadyUnlocked("contact already unlocked")
            credit_id = uow.referrals.unused_credit_for_update(user_id)
            if credit_id is None:
                raise NoUnlockCredit("you have no free unlocks")
            order_id = new_id()
            if not uow.referrals.insert_credit_order(
                order_id, user_id, application_id, price.paise, credit_id, idempotency_key, now
            ):
                raise Conflict("could not unlock right now, try again")
            uow.referrals.use_credit(credit_id, order_id, now)
            if uow.payments.insert_unlock(
                new_id(), application_id, order_id, user_id, facts.job_id
            ):
                uow.outbox.add(
                    [
                        DomainEvent(
                            "ContactUnlocked",
                            application_id,
                            {
                                "application_id": str(application_id),
                                "job_id": str(facts.job_id),
                                "freelancer_id": str(user_id),
                                "order_id": str(order_id),
                            },
                        )
                    ]
                )
            uow.commit()
        with self.uow_factory() as uow:
            order = uow.payments.order(order_id)
            return _result(order, True)
