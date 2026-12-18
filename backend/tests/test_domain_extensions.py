"""Extended domain & cross-module contract tests covering audit items & new modules."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest

from gigssy.modules.chat.domain.models import Conversation
from gigssy.modules.identity.application.use_cases import (
    OnKycDecidedUpdateBadge,
    RequestOtp,
    RequestOtpCmd,
    VerifyOtp,
    VerifyOtpCmd,
)
from gigssy.modules.identity.domain.models import KycBadgeStatus
from gigssy.modules.identity.infra.adapters import (
    AesGcmPhoneCipher,
    ConsoleOtpSender,
    InMemoryIdentityUoW,
    InMemorySessionStore,
    JwtAccessTokens,
)
from gigssy.modules.jobs.domain.models import ApplicationStatus, Job, JobStatus
from gigssy.modules.media.application.use_cases import InProcessMediaGateway
from gigssy.modules.media.infra.adapters import InMemoryMediaRepository, LocalObjectStore
from gigssy.modules.notifications.application.dispatch import EventBus
from gigssy.modules.payments.domain.models import (
    RefundRequest,
    build_unlock_ledger,
    is_ledger_balanced,
)
from gigssy.modules.reviews.domain.models import Rating, assert_rating_window_open
from gigssy.modules.safety.application.use_cases import ReportUser
from gigssy.modules.safety.domain.models import ReportReason
from gigssy.modules.safety.infra.adapters import InMemorySafetyRepository
from gigssy.modules.trust.application.use_cases import (
    DecideKyc,
    DecideKycCmd,
    SubmitKyc,
    SubmitKycCmd,
)
from gigssy.modules.trust.domain.models import IdType
from gigssy.modules.trust.infra.adapters import InMemoryTrustUoW
from gigssy.shared.kernel import DomainError, DomainEvent, Money, new_id
from gigssy.shared.outbox import InMemoryOutbox
from gigssy.shared.resilience import TransientError

T0 = datetime(2026, 12, 6, 3, 30, tzinfo=UTC)
TEST_PII_KEY = "dGVzdC1vbmx5LXBpaS1rZXktMzItYnl0ZXMtbG9uZyE="  # 32 bytes, tests only


class FixedClock:
    def __init__(self, now: datetime = T0) -> None:
        self._now = now

    def now(self) -> datetime:
        return self._now


def test_money_currency_mismatch_raises_value_error() -> None:
    with pytest.raises(ValueError, match="currency mismatch"):
        _ = Money(100, "INR") + Money(100, "USD")


def test_job_cancel_cascades_and_mark_unlocked_is_idempotent() -> None:
    client = uuid.uuid4()
    job = Job(new_id(), client, "delivery", Money.rupees(500), 2, T0, T0 + timedelta(hours=3))
    a1 = job.add_application(new_id(), uuid.uuid4())
    a2 = job.add_application(new_id(), uuid.uuid4())
    job.accept(a1.id, client, T0)
    job.mark_unlocked(a1.id, T0)
    job.mark_unlocked(a1.id, T0)  # idempotent second call
    assert a1.status is ApplicationStatus.UNLOCKED

    job.cancel(client)
    assert job.status is JobStatus.CANCELLED
    assert a1.status is ApplicationStatus.CANCELLED
    assert a2.status is ApplicationStatus.CANCELLED


def test_event_bus_reports_a_short_failure_as_transient() -> None:
    """S4: the bus no longer retries on the spot (5 tries in a row, then silence). It says
    which handler failed and how; the relay retries later or parks it as a dead letter."""
    bus = EventBus()
    bus.subscribe("JobPosted", "failing", lambda e: (_ for _ in ()).throw(TransientError("down")))
    ev = DomainEvent("JobPosted", new_id(), {})
    (failure,) = bus.deliver(ev)
    assert (failure.handler, failure.transient) == ("failing", True)


def test_ledger_balance_and_two_person_refund_rule() -> None:
    lines = build_unlock_ledger(new_id(), new_id(), 2900)
    assert is_ledger_balanced(lines)
    staff_a, staff_b = uuid.uuid4(), uuid.uuid4()
    refund = RefundRequest(new_id(), new_id(), Money(2900), "client_cancelled", staff_a)
    with pytest.raises(DomainError, match="two-person rule"):
        refund.approve(staff_a)
    refund.approve(staff_b)
    assert refund.status == "approved"


def test_chat_masks_phone_and_urls_until_unlocked() -> None:
    client, freelancer = uuid.uuid4(), uuid.uuid4()
    conv = Conversation(new_id(), new_id(), new_id(), {client, freelancer})
    m1 = conv.post_message(
        new_id(), freelancer, "Call me at +91 9876543210 or https://wa.me/1", T0, is_unlocked=False
    )
    assert m1 is not None
    assert "9876543210" not in m1.body and "wa.me" not in m1.body

    cid = new_id()
    m2 = conv.post_message(
        new_id(), freelancer, "See you at 9876543210", T0, is_unlocked=True, client_msg_id=cid
    )
    m2_dup = conv.post_message(
        new_id(), freelancer, "See you at 9876543210", T0, is_unlocked=True, client_msg_id=cid
    )
    assert m2 is not None and "9876543210" in m2.body
    assert m2_dup is None


def test_otp_kyc_decision_propagates_badge_to_identity() -> None:
    pepper = b"test-pepper"
    clock = FixedClock()
    id_uow = InMemoryIdentityUoW()
    sender = ConsoleOtpSender()
    sessions = InMemorySessionStore()

    RequestOtp(id_uow, sender, clock, pepper)(RequestOtpCmd("+919876543210"))
    _, code = sender.sent[-1]
    tokens = VerifyOtp(
        id_uow,
        sessions,
        clock,
        pepper,
        AesGcmPhoneCipher(TEST_PII_KEY),
        JwtAccessTokens("t" * 32, clock),
    )(VerifyOtpCmd("+919876543210", code, "Arjun"))

    media = InProcessMediaGateway(InMemoryMediaRepository(), LocalObjectStore())
    front = media.signed_upload_url(tokens.user_id, "kyc_id_front", "image/jpeg", 1000).media_id
    selfie = media.signed_upload_url(tokens.user_id, "kyc_selfie", "image/jpeg", 1000).media_id

    trust_uow = InMemoryTrustUoW()
    sub = SubmitKyc(trust_uow, clock, media, lambda _u, _p: True)(
        SubmitKycCmd(tokens.user_id, IdType.PAN, "AB12", front, selfie)
    )
    DecideKyc(trust_uow, clock)(DecideKycCmd(sub.id, uuid.uuid4(), approve=True))
    kyc_decided = [e for e in trust_uow.outbox.events if e.type == "KycDecided"][0]

    OnKycDecidedUpdateBadge(id_uow)(kyc_decided)
    assert id_uow.users.get(tokens.user_id).kyc_status is KycBadgeStatus.VERIFIED


def test_rating_window_and_safety_report() -> None:
    assert_rating_window_open(T0, T0 + timedelta(hours=71))
    with pytest.raises(DomainError, match="72 hours"):
        assert_rating_window_open(T0, T0 + timedelta(hours=73))
    Rating(new_id(), new_id(), uuid.uuid4(), uuid.uuid4(), 5, "Prompt!", T0)

    outbox = InMemoryOutbox()
    repo = InMemorySafetyRepository()
    report = ReportUser(repo, outbox)(uuid.uuid4(), uuid.uuid4(), ReportReason.NO_SHOW)
    outbox.flush()
    assert report.reason is ReportReason.NO_SHOW
    assert outbox.events[-1].type == "UserReported"
