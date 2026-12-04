"""Composition root for Trust (doc 5, DIP). A fresh unit of work per request (thread safety)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Protocol

from gigssy.modules.trust.application.use_cases import (
    ConsentLookup,
    DecideKyc,
    DecidePoliceCheck,
    ExpirePoliceClearances,
    GetMyKyc,
    GetMyPoliceCheck,
    KycReviewQueue,
    MediaLookup,
    PoliceReviewQueue,
    RequestPoliceCheck,
    SubmitKyc,
    ViewKycSubmission,
    ViewPoliceCheck,
)
from gigssy.modules.trust.infra.postgres import SqlTrustUoW
from gigssy.shared.kernel import Clock, SystemClock

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker


class SignedReader(MediaLookup, Protocol):
    """Trust also needs 60-second signed read URLs for reviewers (doc 3, KYC step 5)."""

    def signed_read_url(self, media_id: uuid.UUID, ttl_seconds: int = 60) -> str: ...


@dataclass
class TrustServices:
    session_factory: sessionmaker[Session]
    media: SignedReader
    has_consent: ConsentLookup
    clock: Clock = field(default_factory=SystemClock)

    def _uow(self) -> SqlTrustUoW:
        return SqlTrustUoW(self.session_factory)

    def submit_kyc(self) -> SubmitKyc:
        return SubmitKyc(self._uow(), self.clock, self.media, self.has_consent)

    def my_kyc(self) -> GetMyKyc:
        return GetMyKyc(self._uow())

    def review_queue(self) -> KycReviewQueue:
        return KycReviewQueue(self._uow())

    def view_submission(self) -> ViewKycSubmission:
        return ViewKycSubmission(self._uow())

    def decide_kyc(self) -> DecideKyc:
        return DecideKyc(self._uow(), self.clock)

    def request_police_check(self) -> RequestPoliceCheck:
        return RequestPoliceCheck(self._uow(), self.clock, self.media)

    def decide_police_check(self) -> DecidePoliceCheck:
        return DecidePoliceCheck(self._uow(), self.clock)

    def my_police_check(self) -> GetMyPoliceCheck:
        return GetMyPoliceCheck(self._uow())

    def police_queue(self) -> PoliceReviewQueue:
        return PoliceReviewQueue(self._uow())

    def view_police_check(self) -> ViewPoliceCheck:
        return ViewPoliceCheck(self._uow())

    def expire_police_clearances(self) -> ExpirePoliceClearances:
        """Worker, daily."""
        return ExpirePoliceClearances(self._uow(), self.clock)

    # -- DPDP (Phase 4d): export only; the ID images themselves are erased by Media.
    def export_for(self, user_id: uuid.UUID) -> dict[str, object]:
        from sqlalchemy import text

        with self.session_factory() as s:

            def q(sql: str) -> list[dict[str, object]]:
                return [dict(r) for r in s.execute(text(sql), {"u": user_id}).mappings()]

            return {
                "kyc_submissions": q(
                    "SELECT id_type, id_last4, status, reject_reason, submitted_at, decided_at "
                    "FROM trust.kyc_submissions WHERE user_id = :u ORDER BY submitted_at"
                ),
                "police_checks": q(
                    "SELECT status, valid_until, requested_at, decided_at "
                    "FROM trust.police_checks WHERE user_id = :u ORDER BY requested_at"
                ),
            }


def build_trust(
    session_factory: sessionmaker[Session], media: SignedReader, has_consent: ConsentLookup
) -> TrustServices:
    """``media`` is Media's public gateway and ``has_consent`` Identity's consent check, both
    passed in by the app's composition root."""
    return TrustServices(session_factory=session_factory, media=media, has_consent=has_consent)
