"""Use-case tests for Chat, Media, Payments, Reviews and Notifications.

Each test pins a business rule from docs 3, 4 and 6, using the module's own in-memory adapters,
the same ports the Postgres adapters will implement in later phases.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, time, timedelta

import pytest

from gigssy.modules.chat.application.use_cases import (
    OnApplicantAcceptedOpenChat,
    OpenConversationOnAccept,
    SendMessage,
)
from gigssy.modules.chat.infra.adapters import InMemoryChatRepository
from gigssy.modules.jobs import JobSummaryDTO
from gigssy.modules.media.application.use_cases import (
    CreateSignedUploadUrl,
    InProcessMediaGateway,
    MarkMediaReady,
)
from gigssy.modules.media.domain.models import MediaBucket, MediaPurpose, MediaStatus
from gigssy.modules.media.infra.adapters import InMemoryMediaRepository, LocalObjectStore
from gigssy.modules.notifications.domain.models import NotificationPreferences
from gigssy.modules.payments.application.use_cases import (
    CreateUnlockOrder,
    CreateUnlockOrderCmd,
    StoreUnlockChecker,
)
from gigssy.modules.payments.domain.models import (
    GatewayFactory,
    PaymentsStore,
    PriceBookRule,
    PricingEngine,
    ProSubscriberUnlockRule,
)
from gigssy.modules.payments.infra.adapters import FakePaymentGateway
from gigssy.modules.reviews.application.use_cases import (
    InProcessReviewsGateway,
    SubmitRating,
    SubmitRatingCmd,
)
from gigssy.modules.reviews.infra.adapters import InMemoryRatingRepository
from gigssy.shared.kernel import Conflict, DomainError, DomainEvent, Forbidden, Money, NotFound
from gigssy.shared.outbox import InMemoryOutbox

T0 = datetime(2026, 12, 6, 9, 0, tzinfo=UTC)


def published(outbox: InMemoryOutbox) -> list[DomainEvent]:
    """Events the use case committed to the outbox (public API, not internals)."""
    outbox.flush()
    return outbox.events


class FixedClock:
    def __init__(self, now: datetime = T0) -> None:
        self.t = now

    def now(self) -> datetime:
        return self.t


# ================================================================ Notifications (BR-19)
@pytest.mark.parametrize(
    ("quiet_from", "quiet_to", "at", "allowed"),
    [
        (time(22, 0), time(7, 0), time(23, 30), False),  # overnight window, late night
        (time(22, 0), time(7, 0), time(6, 59), False),  # overnight window, early morning
        (time(22, 0), time(7, 0), time(12, 0), True),  # outside the window
        (time(13, 0), time(15, 0), time(14, 0), False),  # same-day window
        (time(13, 0), time(15, 0), time(16, 0), True),
        (None, None, time(3, 0), True),  # no quiet hours set
    ],
)
def test_quiet_hours_block_job_pushes(
    quiet_from: time | None, quiet_to: time | None, at: time, allowed: bool
) -> None:
    prefs = NotificationPreferences(uuid.uuid4(), quiet_from=quiet_from, quiet_to=quiet_to)
    assert prefs.can_send_job_push(at, sent_today=0) is allowed


def test_daily_push_cap_and_push_disabled() -> None:
    prefs = NotificationPreferences(uuid.uuid4())
    assert prefs.can_send_job_push(time(12, 0), sent_today=19) is True
    assert prefs.can_send_job_push(time(12, 0), sent_today=20) is False  # cap of 20/day
    off = NotificationPreferences(uuid.uuid4(), push_enabled=False)
    assert off.can_send_job_push(time(12, 0), sent_today=0) is False


@pytest.mark.parametrize("radius", [0, 26])
def test_alert_radius_must_be_1_to_25_km(radius: int) -> None:
    with pytest.raises(DomainError):
        NotificationPreferences(uuid.uuid4(), job_alert_radius_km=radius)


# ================================================================ Payments: unlock orders
def _unlock_setup() -> tuple[CreateUnlockOrder, PaymentsStore]:
    store = PaymentsStore()
    pricing = PricingEngine(
        [
            ProSubscriberUnlockRule(),
            PriceBookRule(
                {("unlock", "tuition"): Money(4900), ("unlock", "delivery"): Money(2900)}
            ),
        ]
    )
    factory = GatewayFactory({"fake": FakePaymentGateway}, default="fake")
    return CreateUnlockOrder(store, pricing, factory), store


def _unlock_cmd(category: str = "tuition", pro: bool = False) -> CreateUnlockOrderCmd:
    return CreateUnlockOrderCmd(
        application_id=uuid.uuid4(),
        freelancer_id=uuid.uuid4(),
        job_id=uuid.uuid4(),
        category=category,
        city="BLR",
        is_pro_subscriber=pro,
    )


def test_unlock_order_price_comes_from_price_book_and_is_stored() -> None:
    create, store = _unlock_setup()
    dto = create(_unlock_cmd("tuition"))
    assert (dto.amount_paise, dto.currency, dto.gateway) == (4900, "INR", "fake")
    order = store.orders_by_gateway_id[dto.gateway_order_id]
    assert order.amount == Money(4900) and order.status == "created"
    assert create(_unlock_cmd("delivery")).amount_paise == 2900  # BR-09: price by category


def test_pro_subscriber_unlocks_for_free() -> None:
    create, _ = _unlock_setup()
    assert create(_unlock_cmd("tuition", pro=True)).amount_paise == 0


def test_unlock_checker_is_true_only_after_a_granted_unlock() -> None:
    _, store = _unlock_setup()
    checker = StoreUnlockChecker(store)
    app_id = uuid.uuid4()
    assert checker.is_unlocked(app_id) is False  # an order alone never reveals contact
    store.unlocks_by_application[app_id] = uuid.uuid4()
    assert checker.is_unlocked(app_id) is True


# ================================================================ Media: signed uploads
def test_kyc_upload_goes_to_private_bucket_with_owner_scoped_key() -> None:
    repo, store, owner = InMemoryMediaRepository(), LocalObjectStore(), uuid.uuid4()
    dto = CreateSignedUploadUrl(repo, store)(owner, MediaPurpose.KYC_SELFIE, "image/jpeg", 900_000)
    record = repo.get(dto.media_id)
    assert record.bucket is MediaBucket.KYC_PRIVATE
    assert record.object_key == f"{owner}/kyc_selfie/{dto.media_id}"
    assert record.status is MediaStatus.PENDING  # not readable until processed (EXIF strip)
    assert dto.expires_in_seconds == 600  # doc 3: signed PUT valid for 10 min


@pytest.mark.parametrize(
    ("purpose", "bucket"),
    [(MediaPurpose.JOB_360, MediaBucket.JOBS_MEDIA), (MediaPurpose.AVATAR, MediaBucket.AVATARS)],
)
def test_non_kyc_purposes_use_their_own_buckets(purpose: MediaPurpose, bucket: MediaBucket) -> None:
    repo = InMemoryMediaRepository()
    dto = CreateSignedUploadUrl(repo, LocalObjectStore())(uuid.uuid4(), purpose, "image/png", 10)
    assert repo.get(dto.media_id).bucket is bucket


def test_media_rejects_bad_type_and_oversize() -> None:
    upload = CreateSignedUploadUrl(InMemoryMediaRepository(), LocalObjectStore())
    with pytest.raises(DomainError):
        upload(uuid.uuid4(), MediaPurpose.AVATAR, "application/x-msdownload", 10)
    with pytest.raises(DomainError):
        upload(uuid.uuid4(), MediaPurpose.AVATAR, "image/png", 8 * 1024 * 1024 + 1)  # > 8 MB


def test_signed_read_url_and_deleted_media_is_gone() -> None:
    repo, store = InMemoryMediaRepository(), LocalObjectStore()
    gateway = InProcessMediaGateway(repo, store)
    dto = gateway.signed_upload_url(uuid.uuid4(), "kyc_id_front", "image/jpeg", 1000)
    assert MarkMediaReady(repo)(dto.media_id).status is MediaStatus.READY
    assert gateway.signed_read_url(dto.media_id, ttl_seconds=60)
    repo.get(dto.media_id).status = MediaStatus.DELETED  # retention worker ran (BR-11)
    with pytest.raises(NotFound):
        gateway.signed_read_url(dto.media_id)


# ================================================================ Reviews (BR-16)
def _rating_cmd(
    completed_at: datetime, rater: uuid.UUID, ratee: uuid.UUID, stars: int = 5
) -> SubmitRatingCmd:
    return SubmitRatingCmd(uuid.uuid4(), rater, ratee, stars, "On time", completed_at)


def test_rating_is_saved_and_emits_event() -> None:
    repo, outbox = InMemoryRatingRepository(), InMemoryOutbox()
    rater, ratee = uuid.uuid4(), uuid.uuid4()
    rating = SubmitRating(repo, outbox, FixedClock())(
        _rating_cmd(T0 - timedelta(hours=1), rater, ratee)
    )
    assert rating.stars == 5 and repo.exists(rating.job_id, rater, ratee)
    (event,) = published(outbox)
    assert event.type == "RatingSubmitted" and event.payload["stars"] == 5


def test_rating_window_closes_after_72_hours() -> None:
    submit = SubmitRating(InMemoryRatingRepository(), InMemoryOutbox(), FixedClock())
    with pytest.raises(Conflict, match="72 hours"):
        submit(_rating_cmd(T0 - timedelta(hours=72, minutes=1), uuid.uuid4(), uuid.uuid4()))


def test_one_rating_per_side_per_job() -> None:
    submit = SubmitRating(InMemoryRatingRepository(), InMemoryOutbox(), FixedClock())
    cmd = _rating_cmd(T0, uuid.uuid4(), uuid.uuid4())
    submit(cmd)
    with pytest.raises(Conflict, match="already"):
        submit(cmd)


def test_rating_summary_average_and_empty() -> None:
    repo = InMemoryRatingRepository()
    submit = SubmitRating(repo, InMemoryOutbox(), FixedClock())
    ratee = uuid.uuid4()
    for stars in (5, 4, 4):
        submit(_rating_cmd(T0, uuid.uuid4(), ratee, stars))
    gateway = InProcessReviewsGateway(repo)
    summary = gateway.rating_summary(ratee)
    assert (summary.average, summary.count) == (4.33, 3)
    empty = gateway.rating_summary(uuid.uuid4())
    assert (empty.average, empty.count) == (None, 0)


# ================================================================ Chat (BR-06, doc 3 D4)
class FakeUnlocks:
    def __init__(self) -> None:
        self.unlocked: set[uuid.UUID] = set()

    def is_unlocked(self, application_id: uuid.UUID) -> bool:
        return application_id in self.unlocked


def _chat_setup() -> tuple[
    InMemoryChatRepository, FakeUnlocks, InMemoryOutbox, uuid.UUID, uuid.UUID, uuid.UUID
]:
    repo = InMemoryChatRepository()
    client, freelancer, app_id = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    dto = OpenConversationOnAccept(repo)(uuid.uuid4(), app_id, client, freelancer)
    return repo, FakeUnlocks(), InMemoryOutbox(), dto.conversation_id, client, freelancer


def test_open_conversation_is_idempotent_per_application() -> None:
    repo = InMemoryChatRepository()
    job, app_id, client, freelancer = (uuid.uuid4() for _ in range(4))
    first = OpenConversationOnAccept(repo)(job, app_id, client, freelancer)
    again = OpenConversationOnAccept(repo)(job, app_id, client, freelancer)
    assert first.conversation_id == again.conversation_id  # duplicate event -> same chat


def test_phone_numbers_are_masked_until_unlock() -> None:
    repo, unlocks, outbox, conv_id, client, freelancer = _chat_setup()
    send = SendMessage(repo, unlocks, outbox, FixedClock())
    msg = send(conv_id, freelancer, "Call me on 9876543210 or https://wa.me/x")
    assert msg is not None
    assert "9876543210" not in msg.body and "wa.me" not in msg.body
    unlocks.unlocked.add(repo.get_conversation(conv_id).application_id)
    after = send(conv_id, client, "Sure, I'm on 9876543210")
    assert after is not None and "9876543210" in after.body
    assert [e.type for e in published(outbox)] == ["MessageSent", "MessageSent"]


def test_retried_message_with_same_client_id_is_not_duplicated() -> None:
    repo, unlocks, outbox, conv_id, _, freelancer = _chat_setup()
    send = SendMessage(repo, unlocks, outbox, FixedClock())
    client_msg_id = uuid.uuid4()
    assert send(conv_id, freelancer, "Reaching in 10 min", client_msg_id) is not None
    assert send(conv_id, freelancer, "Reaching in 10 min", client_msg_id) is None
    assert len(published(outbox)) == 1


def test_only_participants_can_post() -> None:
    repo, unlocks, outbox, conv_id, _, _ = _chat_setup()
    with pytest.raises(Forbidden):
        SendMessage(repo, unlocks, outbox, FixedClock())(conv_id, uuid.uuid4(), "hi")


def test_applicant_accepted_event_opens_chat_with_job_client() -> None:
    client, freelancer, job_id, app_id = (uuid.uuid4() for _ in range(4))

    class Jobs:
        def get_job(self, jid: uuid.UUID) -> JobSummaryDTO:
            return JobSummaryDTO(
                jid,
                client,
                "event_staff",
                "BLR",
                "Desk staff",
                "Indiranagar",
                60000,
                1,
                1,
                "filled",
                "normal",
                T0,
                T0 + timedelta(hours=4),
            )

        def application_for(self, *_: uuid.UUID) -> None:
            return None

    repo = InMemoryChatRepository()
    event = DomainEvent(
        "ApplicantAccepted",
        job_id,
        {"job_id": str(job_id), "application_id": str(app_id), "freelancer_id": str(freelancer)},
    )
    dto = OnApplicantAcceptedOpenChat(repo, Jobs()).handle(event)
    assert repo.get_conversation(dto.conversation_id).participants == {client, freelancer}
