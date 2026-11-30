"""Composition root for Trust (doc 5, DIP). A fresh unit of work per request (thread safety)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Protocol

from gigssy.modules.trust.application.use_cases import (
    DecideKyc,
    DecidePoliceCheck,
    GetMyKyc,
    GetMyPoliceCheck,
    KycReviewQueue,
    MediaLookup,
    RequestPoliceCheck,
    SubmitKyc,
    ViewKycSubmission,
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
    clock: Clock = field(default_factory=SystemClock)

    def _uow(self) -> SqlTrustUoW:
        return SqlTrustUoW(self.session_factory)

    def submit_kyc(self) -> SubmitKyc:
        return SubmitKyc(self._uow(), self.clock, self.media)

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


def build_trust(session_factory: sessionmaker[Session], media: SignedReader) -> TrustServices:
    """``media`` is Media's public gateway, passed in by the app's composition root."""
    return TrustServices(session_factory=session_factory, media=media)
