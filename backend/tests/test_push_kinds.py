"""What each push says, looks like and opens, and the alerts added on 2 Jan 2027."""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx

from gigssy.modules.jobs.infra.hired import RemindHired
from gigssy.modules.notifications.application.use_cases import _gig_line
from gigssy.modules.notifications.domain.models import InboxType, when_text
from gigssy.modules.notifications.domain.push import ACCOUNT, CHAT_MESSAGE, look_of
from gigssy.modules.notifications.infra.adapters import FcmPushChannel
from tests.test_ratings_noshows import _client, _job, _sql, _user, pytestmark  # noqa: F401


def _sent(data: dict[str, str] | None) -> dict[str, Any]:
    seen: list[dict[str, Any]] = []

    def google(req: httpx.Request) -> httpx.Response:
        seen.append(json.loads(req.content)["message"])
        return httpx.Response(200, json={})

    FcmPushChannel(
        "gigssy-test",
        tokens_for=lambda _u: ["tok"],
        forget_token=lambda _t: None,
        access_token=lambda: "t",
        http=httpx.Client(transport=httpx.MockTransport(google)),
    ).send(uuid.uuid4(), "Title", "Body", data)
    return seen[0]


def test_the_phone_gets_the_kind_the_ids_and_the_right_group() -> None:
    chat = _sent({"type": CHAT_MESSAGE, "conversation_id": "c1"})
    assert chat["data"] == {"type": CHAT_MESSAGE, "conversation_id": "c1"}
    assert chat["android"] == {
        "priority": "high",
        "ttl": "172800s",
        "notification": {"channel_id": "messages", "tag": "c1"},
    }
    news = _sent({"type": InboxType.ANNOUNCEMENT})["android"]
    assert (news["priority"], news["notification"]["channel_id"]) == ("normal", "news")
    nearby = _sent({"type": InboxType.JOB_NEARBY, "job_id": "j"})["android"]
    assert (nearby["ttl"], nearby["notification"]) == ("10800s", {"channel_id": "nearby"})
    plain = _sent(None)
    assert plain["data"] == {} and "ttl" not in plain["android"]


def test_every_kind_has_a_group_on_purpose() -> None:
    """A new InboxType lands in "account" by itself; add it here if that is right."""
    kinds = {v for k, v in vars(InboxType).items() if k.isupper()}
    assert {k for k in kinds if look_of(k) is ACCOUNT} == {
        "refund_issued", "account_warning", "account_suspended", "account_open",
        "contact_changed", "second_step_changed", "no_show", "no_show_voided", "apply_banned",
        "client_no_show", "kyc_decided", "police_decided", "plan_ending", "plan_paid",
        "free_days", "profile_removed",
    }  # fmt: skip


def test_a_nearby_gig_says_pay_indian_time_and_place() -> None:
    p = {"pay_paise": 120000, "pay_unit": "fixed", "starts_at": "2027-01-02T10:30:00+00:00"}
    assert (
        _gig_line({**p, "area_label": "HSR Layout"}) == "₹1,200 · Sat 2 Jan, 4:00 pm · HSR Layout"
    )
    assert _gig_line({**p, "pay_unit": "hour"}) == "₹1,200 an hour · Sat 2 Jan, 4:00 pm · Nearby"
    assert _gig_line({"starts_at": "", "area_label": "BTM"}) == "BTM"  # an event from before
    assert when_text(datetime(2027, 1, 1, 18, 30, tzinfo=UTC)) == "Sat 2 Jan, 12:00 am"


def _inbox(client: Any, who: dict[str, Any], kind: str) -> list[dict[str, Any]]:
    client.app.state.container.relay.drain()
    items = client.get("/v1/inbox", headers=who["auth"]).json()["items"]
    return [i for i in items if i["type"] == kind]


def _apply(client: Any, who: dict[str, Any], job: str) -> str:
    r = client.post(f"/v1/jobs/{job}/applications", json={}, headers=who["auth"])
    assert r.status_code == 201, r.text
    app: str = r.json()["application_id"]
    return app


def test_hired_people_and_the_client_are_told_2_hours_before_once() -> None:
    with _client() as client:
        owner, hired, waiting, late = (_user(client, n) for n in ("Kavya", "Arun", "Bina", "Dev"))
        job = _job(client, owner, starts_in=timedelta(hours=5))
        _sql("update jobs.jobs set slots = 3 where id = $1", uuid.UUID(job))
        for who in (hired, late):
            app = _apply(client, who, job)
            assert client.post(f"/v1/applications/{app}/accept", headers=owner["auth"]).is_success
        _apply(client, waiting, job)
        _sql(
            "update jobs.applications set decided_at = decided_at + interval '4 hours' "
            "where job_id = $1 and freelancer_id = $2",
            uuid.UUID(job),
            uuid.UUID(late["user_id"]),
        )  # hired inside the last 2 hours
        remind = RemindHired(client.app.state.container.jobs.session_factory)
        now = datetime.now(UTC)
        remind(now + timedelta(hours=2, minutes=50))
        assert _inbox(client, hired, "gig_soon") == []
        remind(now + timedelta(hours=3, minutes=10))
        remind(now + timedelta(hours=3, minutes=15))
        [note] = _inbox(client, hired, "gig_soon")
        assert note["title"] == "Your gig starts soon: Move boxes to the van"
        assert note["data"]["job_id"] == job and "BTM Layout" in note["body"]
        [mine] = _inbox(client, owner, "gig_soon_client")
        assert mine["body"].startswith("1 worker is booked for ")
        for other in (waiting, late):
            assert _inbox(client, other, "gig_soon") == []

        _sql(
            "update jobs.jobs set starts_at = starts_at + interval '30 minutes' where id = $1",
            uuid.UUID(job),
        )
        remind(now + timedelta(hours=4))
        assert len(_inbox(client, hired, "gig_soon")) == 2  # a new time is told again


def test_a_declined_worker_is_told() -> None:
    with _client() as client:
        owner, worker = _user(client, "Kavya"), _user(client, "Arun")
        app = _apply(client, worker, _job(client, owner))
        assert client.post(f"/v1/applications/{app}/decline", headers=owner["auth"]).is_success
        [note] = _inbox(client, worker, "application_declined")
        assert note["title"] == "Not chosen this time: Move boxes to the van"


def test_people_still_waiting_hear_once_that_the_gig_is_full() -> None:
    with _client() as client:
        owner, hired, waiting = (_user(client, n) for n in ("Kavya", "Arun", "Bina"))
        job = _job(client, owner)
        first = _apply(client, hired, job)
        second = _apply(client, waiting, job)
        assert client.post(f"/v1/applications/{first}/accept", headers=owner["auth"]).is_success
        [note] = _inbox(client, waiting, "gig_full")
        assert note["title"] == "Gig is full: Move boxes to the van"
        assert note["data"]["job_id"] == job
        assert _inbox(client, hired, "gig_full") == []

        # A place opens, a third person applies, and it fills again.
        assert client.post(f"/v1/applications/{first}/withdraw", headers=hired["auth"]).is_success
        late = _user(client, "Dev")
        _apply(client, late, job)
        again = _user(client, "Esha")
        third = _apply(client, again, job)
        assert client.post(f"/v1/applications/{third}/accept", headers=owner["auth"]).is_success
        assert len(_inbox(client, waiting, "gig_full")) == 1
        assert len(_inbox(client, late, "gig_full")) == 1
        # "Full" was true: they are still in line and can be chosen later.
        assert _inbox(client, waiting, "application_declined") == []
        assert client.post(f"/v1/applications/{second}/decline", headers=owner["auth"]).is_success


def test_a_rating_and_an_open_account_are_told_without_details() -> None:
    from gigssy.shared.kernel import DomainEvent

    with _client() as client:
        me = _user(client, "Arun")
        bus = client.app.state.notifications
        uid = me["user_id"]
        bus.on_rating_submitted(
            DomainEvent("RatingSubmitted", uuid.uuid4(), {"ratee_id": uid, "stars": "1"})
        )
        bus.on_user_reinstated(DomainEvent("UserReinstated", uuid.UUID(uid), {"user_id": uid}))
        bus.on_plan_paid(
            DomainEvent(
                "PlanPaid", uuid.UUID(uid),
                {"user_id": uid, "access_until": "2027-02-01T20:00:00+00:00"},
            )
        )  # fmt: skip
        bus.on_referral_rewarded(
            DomainEvent("ReferralRewarded", uuid.UUID(uid), {"user_id": uid, "days": "7"})
        )
        [rated] = _inbox(client, me, "rating_received")
        assert "1" not in rated["title"] + rated["body"]
        assert len(_inbox(client, me, "account_open")) == 1
        [paid] = _inbox(client, me, "plan_paid")
        assert paid["body"] == "Your payment arrived. You can apply to gigs until 2 Feb 2027."
        [free] = _inbox(client, me, "free_days")
        assert free["title"] == "You got 7 free days"
