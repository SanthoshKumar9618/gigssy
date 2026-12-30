"""Composition root for Trust (doc 5, DIP). A fresh unit of work per request (thread safety)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Protocol

from gigssy.modules.trust.application.use_cases import (
    ConsentLookup,
    DecideKyc,
    DecidePoliceCheck,
    DropAbandonedHostedKyc,
    ExpirePoliceClearances,
    FindSameIdentity,
    GetMyKyc,
    GetMyKycEnding,
    GetMyPoliceCheck,
    HandleKycWebhook,
    KycDecided,
    KycFiles,
    KycProvider,
    KycReviewQueue,
    PoliceChecksOff,
    PoliceDecided,
    PoliceReviewQueue,
    RefreshHostedKyc,
    RequestPoliceCheck,
    RevokeKyc,
    StartHostedKyc,
    SubmitKyc,
    ViewKycSubmission,
    ViewPoliceCheck,
)
from gigssy.modules.trust.infra.postgres import SqlTrustUoW, display_names
from gigssy.shared.kernel import Clock, SystemClock

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker


class SignedReader(KycFiles, Protocol):
    """Trust also needs 60-second signed read URLs for reviewers (doc 3, KYC step 5)."""

    def signed_read_url(self, media_id: uuid.UUID, ttl_seconds: int = 60) -> str: ...


@dataclass
class TrustServices:
    session_factory: sessionmaker[Session]
    media: SignedReader
    has_consent: ConsentLookup
    clock: Clock = field(default_factory=SystemClock)
    kyc_provider: KycProvider | None = None  # None: hosted KYC off (photo KYC only)
    kyc_return_url: str = ""  # what the provider gets: our https page /v1/kyc/return
    kyc_app_link: str = "gigssy://kyc/done"  # what that page opens
    police_checks: bool = True  # POLICE_CHECKS_ENABLED

    def _uow(self) -> SqlTrustUoW:
        return SqlTrustUoW(self.session_factory)

    def submit_kyc(self) -> SubmitKyc:
        return SubmitKyc(self._uow(), self.clock, self.media, self.has_consent)

    def start_hosted_kyc(self) -> StartHostedKyc:
        return StartHostedKyc(
            self._uow(),
            self.clock,
            self.kyc_provider,
            self.has_consent,
            self.kyc_return_url,
            self.media,
        )

    def refresh_hosted_kyc(self) -> RefreshHostedKyc:
        return RefreshHostedKyc(self._uow(), self.clock, self.kyc_provider, self.media)

    def kyc_webhook(self) -> HandleKycWebhook:
        return HandleKycWebhook(self._uow(), self.clock, self.kyc_provider, self.media)

    def my_kyc(self) -> GetMyKyc:
        return GetMyKyc(self._uow())

    def my_kyc_ending(self) -> GetMyKycEnding:
        return GetMyKycEnding(self._uow())

    def review_queue(self) -> KycReviewQueue:
        return KycReviewQueue(self._uow())

    def kyc_decided(self) -> KycDecided:
        return KycDecided(self._uow())

    def names_of(self, user_ids: list[uuid.UUID]) -> dict[uuid.UUID, str]:
        return display_names(self.session_factory, user_ids)

    def view_submission(self) -> ViewKycSubmission:
        return ViewKycSubmission(self._uow())

    def decide_kyc(self) -> DecideKyc:
        return DecideKyc(self._uow(), self.clock)

    def revoke_kyc(self) -> RevokeKyc:
        return RevokeKyc(self._uow(), self.clock)

    def same_identity(self) -> FindSameIdentity:
        return FindSameIdentity(self._uow())

    def drop_abandoned_kyc(self) -> DropAbandonedHostedKyc:
        """Worker, hourly."""
        return DropAbandonedHostedKyc(self._uow(), self.clock, self.media)

    def request_police_check(self) -> RequestPoliceCheck:
        if not self.police_checks:
            raise PoliceChecksOff("police verification is not used at the moment")
        return RequestPoliceCheck(self._uow(), self.clock, self.media)

    def decide_police_check(self) -> DecidePoliceCheck:
        return DecidePoliceCheck(self._uow(), self.clock)

    def my_police_check(self) -> GetMyPoliceCheck:
        return GetMyPoliceCheck(self._uow())

    def police_queue(self) -> PoliceReviewQueue:
        return PoliceReviewQueue(self._uow())

    def police_decided(self) -> PoliceDecided:
        return PoliceDecided(self._uow())

    def view_police_check(self) -> ViewPoliceCheck:
        return ViewPoliceCheck(self._uow())

    def expire_police_clearances(self) -> ExpirePoliceClearances:
        """Worker, daily."""
        return ExpirePoliceClearances(self._uow(), self.clock)

    # -- DPDP (Phase 4d): the ID images themselves are erased by Media.
    def erase_user(self, user_id: uuid.UUID) -> None:
        """What a document said about them goes; the decision itself stays as history."""
        from sqlalchemy import text

        with self.session_factory.begin() as s:
            s.execute(
                text(
                    "UPDATE trust.kyc_submissions SET verified_name = NULL, adult = NULL, "
                    "identity_hash = NULL, id_last4 = NULL "
                    "WHERE user_id = :u AND method = 'hosted'"
                ),
                {"u": user_id},
            )

    def verified_name(self, user_id: uuid.UUID) -> str | None:
        """The name on the document that verified this person; None for photo checks."""
        from sqlalchemy import text

        with self.session_factory() as s:
            name = s.execute(
                text(
                    "SELECT verified_name FROM trust.kyc_submissions "
                    "WHERE user_id = :u AND status = 'approved' ORDER BY decided_at DESC LIMIT 1"
                ),
                {"u": user_id},
            ).scalar_one_or_none()
        return None if name is None else str(name)

    def export_for(self, user_id: uuid.UUID) -> dict[str, object]:
        from sqlalchemy import text

        with self.session_factory() as s:

            def q(sql: str) -> list[dict[str, object]]:
                return [dict(r) for r in s.execute(text(sql), {"u": user_id}).mappings()]

            return {
                "kyc_submissions": q(
                    "SELECT method, id_type, id_last4, verified_name, adult, status, "
                    "reject_reason, decided_by, end_reason, "
                    "submitted_at, decided_at "
                    "FROM trust.kyc_submissions WHERE user_id = :u ORDER BY submitted_at"
                ),
                "verification_checks": q(
                    "SELECT c.check_type, c.status, c.score, c.created_at "
                    "FROM trust.verification_checks c "
                    "JOIN trust.kyc_submissions k ON k.id = c.submission_id "
                    "WHERE k.user_id = :u ORDER BY c.created_at"
                ),
                "police_checks": q(
                    "SELECT status, valid_until, requested_at, decided_at "
                    "FROM trust.police_checks WHERE user_id = :u ORDER BY requested_at"
                ),
            }


def build_trust(
    session_factory: sessionmaker[Session],
    media: SignedReader,
    has_consent: ConsentLookup,
    kyc_provider: KycProvider | None = None,
    kyc_return_url: str = "",
    kyc_app_link: str = "gigssy://kyc/done",
    police_checks: bool = True,
) -> TrustServices:
    """``media`` is Media's public gateway and ``has_consent`` Identity's consent check, both
    passed in by the app's composition root; ``kyc_provider`` comes from ``kyc_providers``."""
    return TrustServices(
        session_factory=session_factory,
        media=media,
        has_consent=has_consent,
        kyc_provider=kyc_provider,
        kyc_return_url=kyc_return_url,
        kyc_app_link=kyc_app_link,
        police_checks=police_checks,
    )
