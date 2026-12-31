import hashlib
import hmac
import json
import uuid
from datetime import UTC, datetime, timedelta

import pytest

from gigssy.modules.jobs.application.use_cases import (
    AcceptApplicant,
    AcceptApplicantCmd,
    ApplicantProfile,
    ApplyToJob,
    ApplyToJobCmd,
    Blocked,
    InMemoryUoW,
    KycRequired,
    PoliceCheckRequired,
    PostJob,
    PostJobCmd,
    default_apply_rules,
)
from gigssy.modules.jobs.domain.models import (
    ApplicationStatus,
    BoostRequired,
    IllegalTransition,
    Job,
    JobStatus,
    NotJobOwner,
    SlotsFull,
    Urgency,
)
from gigssy.modules.notifications.application.dispatch import ChannelRouter, EventBus
from gigssy.modules.payments.domain.models import (
    GatewayFactory,
    GatewayUnavailable,
    InvalidSignature,
    RazorpayGateway,
)
from gigssy.shared.kernel import DomainEvent, Money, new_id
from gigssy.shared.resilience import (
    BreakerState,
    CircuitBreaker,
    CircuitOpen,
    TransientError,
    retry,
)

T0 = datetime(2026, 12, 6, 3, 30, tzinfo=UTC)
CLIENT = uuid.uuid4()


class FixedClock:
    def now(self) -> datetime:
        return T0


def make_job(slots: int = 1, category: str = "event_staff") -> Job:
    return Job(new_id(), CLIENT, category, Money.rupees(600), slots, T0, T0 + timedelta(hours=4))


class Directory:
    def __init__(self, **flags: bool) -> None:
        self.flags = {
            "kyc_verified": True,
            "police_cleared": False,
            "suspended": False,
            "blocked_by_client": False,
            **flags,
        }

    def profile_for(self, user_id: uuid.UUID, client_id: uuid.UUID) -> ApplicantProfile:
        return ApplicantProfile(user_id, **self.flags)


class Rules:
    def requires_police_check(self, category: str) -> bool:
        return category in {"tuition", "driving", "senior_tech"}


def setup(slots: int = 1, category: str = "event_staff", **flags: bool):
    uow = InMemoryUoW()
    job = make_job(slots, category)
    uow.jobs.rows[job.id] = job
    apply = ApplyToJob(uow, Directory(**flags), default_apply_rules(Rules()))
    accept = AcceptApplicant(uow, FixedClock())
    return uow, job, apply, accept


# ------------------------------------------------------------------ ids
def test_uuid7_is_version_7_and_time_ordered():
    a, b = new_id(), new_id()
    assert a.version == 7 and a.variant == uuid.RFC_4122
    assert a.int >> 80 <= b.int >> 80


# ------------------------------------------------------------------ jobs aggregate + use cases
def test_apply_then_accept_fills_single_slot_job_and_emits_events():
    uow, job, apply, accept = setup(slots=1)
    app = apply(ApplyToJobCmd(job.id, uuid.uuid4()))
    accept(AcceptApplicantCmd(job.id, app.id, CLIENT))
    assert job.status is JobStatus.FILLED and job.filled_slots == 1
    assert [e.type for e in uow.outbox.events] == ["ApplicationSubmitted", "ApplicantAccepted"]


def test_accepting_beyond_slots_raises_slots_full():
    uow, job, apply, accept = setup(slots=2)
    apps = [apply(ApplyToJobCmd(job.id, uuid.uuid4())) for _ in range(3)]
    accept(AcceptApplicantCmd(job.id, apps[0].id, CLIENT))
    accept(AcceptApplicantCmd(job.id, apps[1].id, CLIENT))
    with pytest.raises(SlotsFull):
        accept(AcceptApplicantCmd(job.id, apps[2].id, CLIENT))
    assert apps[2].status is ApplicationStatus.PENDING


def test_a_finished_gig_keeps_its_number_of_hired_people():
    """Completing moves the applications on; the count went back to 0 (found 30 Dec 2026)."""
    uow, job, apply, accept = setup(slots=3)
    came, missing, _waiting = (apply(ApplyToJobCmd(job.id, uuid.uuid4())) for _ in range(3))
    for app in (came, missing):
        accept(AcceptApplicantCmd(job.id, app.id, CLIENT))
    after_start = job.starts_at + timedelta(hours=1)
    job.record_no_show(missing.id, CLIENT, after_start)
    job.complete(CLIENT, after_start)
    assert job.status is JobStatus.COMPLETED and job.filled_slots == 1  # not the no-show


def test_failed_use_case_leaks_no_events():
    uow, job, apply, accept = setup(slots=1)
    app = apply(ApplyToJobCmd(job.id, uuid.uuid4()))
    before = len(uow.outbox.events)
    with pytest.raises(NotJobOwner):
        accept(AcceptApplicantCmd(job.id, app.id, uuid.uuid4()))
    assert len(uow.outbox.events) == before


def test_withdraw_after_accept_reopens_filled_job():
    uow, job, apply, accept = setup(slots=1)
    f = uuid.uuid4()
    app = apply(ApplyToJobCmd(job.id, f))
    accept(AcceptApplicantCmd(job.id, app.id, CLIENT))
    job.withdraw(app.id, f)
    assert job.status is JobStatus.OPEN and job.filled_slots == 0


def test_withdraw_after_unlock_reopens_slot_and_flags_no_refund():
    """BR-13: a freelancer may withdraw after paying; slot reopens, fee is not refunded."""
    uow, job, apply, accept = setup(slots=1)
    f = uuid.uuid4()
    app = apply(ApplyToJobCmd(job.id, f))
    accept(AcceptApplicantCmd(job.id, app.id, CLIENT))
    job.mark_unlocked(app.id, T0)
    job.pull_events()
    job.withdraw(app.id, f)
    assert app.status is ApplicationStatus.WITHDRAWN
    assert job.status is JobStatus.OPEN and job.filled_slots == 0
    (event,) = job.pull_events()
    assert event.type == "ApplicationWithdrawn"
    assert event.payload["after_unlock"] == "true"
    assert event.payload["held_slot"] == "true"


def test_apply_asks_other_modules_only_while_no_transaction_is_open():
    """Each open transaction holds a database connection. Asking Identity, Safety or Payments
    from inside one needs a second and third; ten people at once then wait for each other."""

    class Watched(InMemoryUoW):
        is_open = False

        def __enter__(self):
            self.is_open = True
            return super().__enter__()

        def __exit__(self, *exc: object) -> None:
            self.is_open = False
            super().__exit__(*exc)

    uow, job, asked = Watched(), make_job(1, "event_staff"), []
    uow.jobs.rows[job.id] = job

    class AskedDirectory(Directory):
        def profile_for(self, user_id: uuid.UUID, client_id: uuid.UUID) -> ApplicantProfile:
            asked.append(("directory", uow.is_open))
            return super().profile_for(user_id, client_id)

    class AskedRules(Rules):
        def requires_police_check(self, category: str) -> bool:
            asked.append(("category", uow.is_open))
            return super().requires_police_check(category)

    def may_apply(user_id: uuid.UUID) -> bool:
        asked.append(("plan", uow.is_open))
        return True

    apply = ApplyToJob(
        uow, AskedDirectory(), default_apply_rules(AskedRules()), may_apply=may_apply
    )
    apply(ApplyToJobCmd(job.id, uuid.uuid4()))
    assert asked == [("directory", False), ("category", False), ("plan", False)]
    assert [e.type for e in uow.outbox.events] == ["ApplicationSubmitted"]


def test_a_gig_that_fills_while_the_plan_is_checked_takes_no_more_applications():
    uow, job, apply, accept = setup(slots=1)
    first = apply(ApplyToJobCmd(job.id, uuid.uuid4()))

    def filled_meanwhile(user_id: uuid.UUID) -> bool:
        accept(AcceptApplicantCmd(job.id, first.id, CLIENT))
        return True

    apply.may_apply = filled_meanwhile
    with pytest.raises(SlotsFull):
        apply(ApplyToJobCmd(job.id, uuid.uuid4()))
    assert list(job.applications) == [first.id]


def _post_job_cmd(urgency: Urgency) -> PostJobCmd:
    return PostJobCmd(
        client_id=CLIENT,
        category="event_staff",
        city_code="BLR",
        title="Registration desk staff",
        pay=Money.rupees(600),
        slots=2,
        starts_at=T0,
        ends_at=T0 + timedelta(hours=4),
        area_label="Indiranagar",
        urgency=urgency,
    )


def test_post_job_rejects_free_urgent_but_allows_today():
    """BR-18: URGENT only via a paid boost, never on create."""
    uow = InMemoryUoW()
    post = PostJob(uow, Directory())
    with pytest.raises(BoostRequired):
        post(_post_job_cmd(Urgency.URGENT))
    assert uow.outbox.events == [] and uow.jobs.rows == {}
    job = post(_post_job_cmd(Urgency.TODAY))
    assert job.urgency is Urgency.TODAY


def test_duplicate_apply_and_self_apply_rejected():
    uow, job, apply, _ = setup()
    f = uuid.uuid4()
    apply(ApplyToJobCmd(job.id, f))
    with pytest.raises(Exception, match="already applied"):
        apply(ApplyToJobCmd(job.id, f))
    with pytest.raises(Exception, match="own job"):
        job.add_application(new_id(), CLIENT)


def test_illegal_state_transition_rejected():
    job = make_job()
    job.cancel(CLIENT)
    with pytest.raises(IllegalTransition):
        job._move(JobStatus.COMPLETED)


@pytest.mark.parametrize(
    "flags,category,error",
    [
        ({"kyc_verified": False}, "event_staff", KycRequired),
        ({"police_cleared": False}, "tuition", PoliceCheckRequired),
        ({"blocked_by_client": True}, "event_staff", Blocked),
    ],
)
def test_eligibility_chain(flags, category, error):
    _, job, apply, _ = setup(category=category, **flags)
    with pytest.raises(error):
        apply(ApplyToJobCmd(job.id, uuid.uuid4()))


def test_police_cleared_freelancer_can_apply_to_tuition():
    _, job, apply, _ = setup(category="tuition", police_cleared=True)
    assert apply(ApplyToJobCmd(job.id, uuid.uuid4())).status is ApplicationStatus.PENDING


# -------------------------------------------------------------- gateway adapter + factory + webhook
SECRET = b"whsec_test"


class FakeRazorpayClient:
    class order:
        fail = False

        @classmethod
        def create(cls, data):
            if cls.fail:
                raise RuntimeError("razorpay 503")
            return {"id": "order_123", **data}


def signed(payload: dict) -> tuple[bytes, str]:
    body = json.dumps(payload).encode()
    return body, hmac.new(SECRET, body, hashlib.sha256).hexdigest()


def captured(event_id="evt_1", payment_id="pay_1", amount=2900) -> dict:
    return {
        "id": event_id,
        "event": "payment.captured",
        "payload": {
            "payment": {"entity": {"id": payment_id, "order_id": "order_123", "amount": amount}}
        },
    }


def test_factory_and_adapter_hide_vendor_errors():
    factory = GatewayFactory(
        {"razorpay": lambda: RazorpayGateway(FakeRazorpayClient, SECRET)}, "razorpay"
    )
    gw = factory.get()
    assert gw.create_order(Money(2900), "r1", new_id()).gateway_order_id == "order_123"
    FakeRazorpayClient.order.fail = True
    try:
        with pytest.raises(GatewayUnavailable):
            gw.create_order(Money(2900), "r2", new_id())
    finally:
        FakeRazorpayClient.order.fail = False


def test_razorpay_webhook_needs_a_good_signature():
    gw = RazorpayGateway(FakeRazorpayClient, SECRET)
    body, sig = signed(captured())
    got = gw.parse_webhook(body, sig)
    assert (got.gateway_payment_id, got.amount) == ("pay_1", Money(2900))
    with pytest.raises(InvalidSignature):
        gw.parse_webhook(body, "0" * 64)


# ------------------------------------------------------------------ resilience
def test_retry_backs_off_then_succeeds():
    calls, sleeps = [], []

    def flaky():
        calls.append(1)
        if len(calls) < 3:
            raise TransientError()
        return "ok"

    assert retry(flaky, attempts=3, sleep=sleeps.append, rand=lambda: 1.0) == "ok"
    assert sleeps == [0.2, 0.4]


def test_circuit_breaker_opens_fails_fast_then_recovers():
    now = [0.0]
    br = CircuitBreaker("sms", failure_threshold=3, reset_after=30, clock=lambda: now[0])

    def boom():
        raise TransientError()

    for _ in range(3):
        with pytest.raises(TransientError):
            br.call(boom)
    assert br.state is BreakerState.OPEN
    with pytest.raises(CircuitOpen):
        br.call(lambda: "never called")
    now[0] = 31
    assert br.call(lambda: "ok") == "ok" and br.state is BreakerState.CLOSED


# ------------------------------------------------------------------ observer + channel fallback
def test_event_bus_is_idempotent_and_a_failure_does_not_stop_the_others():
    bus, seen = EventBus(), []
    bus.subscribe("JobPosted", "broken", lambda e: (_ for _ in ()).throw(ValueError("bug")))
    bus.subscribe("JobPosted", "notify.nearby", lambda e: seen.append(e.event_id))
    ev = DomainEvent("JobPosted", new_id(), {})
    first = bus.deliver(ev)
    again = bus.deliver(ev)  # redelivery: the handler that finished is skipped
    assert seen == [ev.event_id]
    assert [(f.handler, f.transient) for f in first] == [("broken", False)]
    assert [f.handler for f in again] == ["broken"]


def test_channel_router_falls_back_when_push_is_down():
    class Down:
        name = "push"

        def send(self, *a):
            raise TransientError()

    class Sms:
        name = "sms"
        sent = 0

        def send(self, *a):
            Sms.sent += 1

    router = ChannelRouter(
        [(Down(), CircuitBreaker("push", failure_threshold=1)), (Sms(), CircuitBreaker("sms"))]
    )
    assert router.notify(uuid.uuid4(), "Unlocked", "Call now") == "sms"
    assert router.notify(uuid.uuid4(), "Unlocked", "Call now") == "sms"  # push breaker open
    assert len(router.inbox) == 2
