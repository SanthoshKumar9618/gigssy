"""Redesign 6.8: favourites, and inviting them before a gig goes public.

* A favourite finished a gig for me and got 5 stars in my newest rating.
* For 30 minutes only the invited can find the gig, in every place a gig can be found; then the
  worker opens it and tells everybody else, once.
* The compare page's numbers come with the applicant list.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from gigssy.modules.jobs.domain.models import Job, JobEdit, JobStatus
from gigssy.shared.kernel import GeoPoint, Money
from tests.gig_time import begin
from tests.test_boosts import _alerts_at, _spot
from tests.test_ratings_noshows import (  # noqa: F401
    _client,
    _hire_and_unlock,
    _job,
    _rate,
    _relay,
    _sql,
    _user,
    pytestmark,
)

NOW = datetime(2026, 12, 24, 6, 0, tzinfo=UTC)
ANA, BEN = uuid.uuid4(), uuid.uuid4()


# ---------------------------------------------------------------- the rules, without a database
def _plain(starts_in: timedelta) -> Job:
    start = NOW + starts_in
    return Job(
        uuid.uuid4(),
        uuid.uuid4(),
        "delivery",
        Money(50000),
        1,
        start,
        start + timedelta(hours=2),
        location=GeoPoint(12.97, 77.59),
    )


@pytest.mark.parametrize(("minutes", "held"), [(59, False), (60, True), (600, True)])
def test_a_gig_that_starts_within_the_hour_is_public_at_once(minutes: int, held: bool) -> None:
    job = _plain(timedelta(minutes=minutes))
    job.publish(frozenset({ANA, BEN}), NOW)
    kinds = [e.type for e in job.pull_events()]
    assert kinds.count("GigInvited") == 2  # invited either way
    assert ("JobPosted" in kinds) is not held
    assert job.is_public(NOW) is not held
    assert job.public_from == (NOW + timedelta(minutes=30) if held else None)
    assert job.can_be_seen_by(ANA, NOW) and job.can_be_seen_by(job.client_id, NOW)
    assert job.can_be_seen_by(uuid.uuid4(), NOW) is not held


def test_without_invited_people_nothing_changes() -> None:
    job = _plain(timedelta(hours=5))
    job.publish(frozenset({job.client_id}), NOW)  # yourself doesn't count
    assert [e.type for e in job.pull_events()] == ["JobPosted"]
    assert (job.public_from, job.announced) == (None, True)


def test_the_alert_goes_out_once_and_only_for_an_open_gig() -> None:
    job = _plain(timedelta(hours=5))
    job.publish(frozenset({ANA}), NOW)
    job.pull_events()
    assert not job.announce(NOW + timedelta(minutes=29))
    assert job.announce(NOW + timedelta(minutes=30))
    [event] = job.pull_events()
    assert event.type == "JobPosted" and event.payload["invited_ids"] == str(ANA)
    assert not job.announce(NOW + timedelta(minutes=31))

    full = _plain(timedelta(hours=5))
    full.publish(frozenset({ANA}), NOW)
    full.pull_events()
    full.status = JobStatus.FILLED
    assert full.announce(NOW + timedelta(minutes=30)) and full.pull_events() == []


def test_moving_the_start_forward_opens_the_gig() -> None:
    job = _plain(timedelta(hours=5))
    job.publish(frozenset({ANA}), NOW)
    soon = JobEdit(starts_at=NOW + timedelta(minutes=45), ends_at=NOW + timedelta(hours=2))
    job.edit(job.client_id, soon, NOW)
    assert job.is_public(NOW)
    assert not job.announced  # the worker still sends the alert


# ---------------------------------------------------------------- through the API
def _done(client: Any, owner: dict[str, Any], worker: dict[str, Any], stars: int | None) -> str:
    job = _job(client, owner)
    _hire_and_unlock(client, owner, worker, job)
    begin(job)
    assert client.post(f"/v1/jobs/{job}/complete", headers=owner["auth"]).is_success
    if stars:
        assert _rate(client, owner, job, worker, stars).status_code == 201
    return job


def _favourites(client: Any, who: dict[str, Any]) -> list[dict[str, Any]]:
    r = client.get("/v1/me/favourite-workers", headers=who["auth"])
    assert r.status_code == 200, r.text
    found: list[dict[str, Any]] = r.json()
    return found


def _invite(
    client: Any,
    owner: dict[str, Any],
    people: list[dict[str, Any]],
    at: tuple[float, float],
    starts_in: timedelta = timedelta(days=1),
) -> dict[str, Any]:
    start = datetime.now(UTC) + starts_in
    r = client.post(
        "/v1/jobs",
        json={
            "category_code": "delivery",
            "title": "Boxes for my favourites",
            "description": "Six boxes, ground floor.",
            "pay_amount_paise": 50000,
            "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(hours=2)).isoformat(),
            "lat": at[0],
            "lng": at[1],
            "area_label": "BTM Layout",
            "address": "#11, 2nd Stage, BTM Layout, Bengaluru 560076",
            "invite": [p["user_id"] for p in people],
        },
        headers=owner["auth"],
    )
    assert r.status_code == 201, r.text
    made: dict[str, Any] = r.json()
    return made


def _items(client: Any, who: dict[str, Any], kind: str) -> list[dict[str, Any]]:
    items = client.get("/v1/inbox", headers=who["auth"]).json()["items"]
    return [i for i in items if i["type"] == kind]


def _finds(client: Any, who: dict[str, Any], job: str, at: tuple[float, float]) -> dict[str, bool]:
    """Every way to come across a gig."""
    lat, lng = at
    h = who["auth"]
    feed = client.get("/v1/jobs", params={"lat": lat, "lng": lng, "radius_km": 5}, headers=h)
    box = f"{lng - 0.02},{lat - 0.02},{lng + 0.02},{lat + 0.02}"
    on_map = client.get(
        "/v1/maps/clusters", params={"kind": "jobs", "bbox": box, "zoom": 15}, headers=h
    )
    assert feed.status_code == on_map.status_code == 200, on_map.text
    return {
        "feed": job in feed.text,
        "map": job in on_map.text,
        "page": client.get(f"/v1/jobs/{job}", headers=h).status_code == 200,
        "save": client.put(f"/v1/me/saved-jobs/{job}", headers=h).status_code == 204,
        "apply": client.post(f"/v1/jobs/{job}/applications", json={}, headers=h).status_code == 201,
    }


def test_favourites_follow_the_newest_rating() -> None:
    with _client() as client:
        owner, good, bad = (_user(client, n) for n in ("Priya", "Ravi Kumar", "Farhan"))
        assert _favourites(client, owner) == []
        _done(client, owner, good, 5)
        _done(client, owner, good, None)
        _done(client, owner, bad, 4)
        [one] = _favourites(client, owner)
        assert (one["user_id"], one["display_name"], one["gigs_with_me"]) == (
            good["user_id"],
            "Ravi Kumar",
            2,
        )
        assert _favourites(client, good) == []  # it doesn't work backwards

        # The worker's 5 stars for the client are not the client's gig done for them.
        job = _done(client, owner, good, None)
        assert _rate(client, good, job, owner, 5).status_code == 201
        assert _favourites(client, good) == []

        _rate(client, owner, job, good, 3)  # worse this time
        assert _favourites(client, owner) == []


def test_blocked_and_suspended_people_are_not_favourites() -> None:
    with _client() as client:
        owner, a, b = (_user(client, n) for n in ("Priya", "Ravi", "Anjali"))
        for w in (a, b):
            _done(client, owner, w, 5)
        assert len(_favourites(client, owner)) == 2
        client.post("/v1/blocks", json={"blocked_user_id": owner["user_id"]}, headers=a["auth"])
        _sql(
            "update identity.users set status = 'suspended' where id = $1", uuid.UUID(b["user_id"])
        )
        assert _favourites(client, owner) == []
        made = _invite(client, owner, [a, b], _spot())
        assert (made["invited"], made["public_from"]) == (0, None)  # so it is public at once


def test_only_the_invited_find_it_until_the_worker_opens_it() -> None:
    at = _spot()
    with _client() as client:
        client.app.state.jobs.announce_due()()  # gigs an earlier run left behind
        owner, friend, near = (_user(client, n) for n in ("Priya", "Ravi", "Near Neha"))
        for w in (friend, near):
            _alerts_at(client, w, at[0] + 0.005, at[1])
        _done(client, owner, friend, 5)
        made = _invite(client, owner, [friend, near], at)  # near is not a favourite
        job = made["job_id"]
        assert made["invited"] == 1 and made["public_from"]
        _relay(client)

        assert not any(_finds(client, near, job, at).values())
        assert _items(client, near, "job_nearby") == []
        [told] = _items(client, friend, "gig_invite")
        assert told["data"]["job_id"] == job and "until" in told["body"]
        page = client.get(f"/v1/jobs/{job}", headers=friend["auth"]).json()
        assert page["invited"] and page["public_from"] == made["public_from"]
        [mine] = [
            j for j in client.get("/v1/me/jobs", headers=owner["auth"]).json() if j["job_id"] == job
        ]
        assert mine["public_from"] == made["public_from"]

        offers = client.get(f"/v1/jobs/{job}/boost-options", headers=owner["auth"]).json()
        assert {o["reason"] for o in offers["options"]} == {"invite_only"}
        assert client.app.state.jobs.announce_due()() == 0  # not yet

        # Yes within the 30 minutes: an ordinary application.
        yes = client.post(f"/v1/jobs/{job}/applications", json={}, headers=friend["auth"])
        assert yes.status_code == 201

        _sql(
            "update jobs.jobs set public_from = now() - interval '1 second' where id = $1",
            uuid.UUID(job),
        )
        assert client.app.state.jobs.announce_due()() >= 1
        client.app.state.jobs.announce_due()()
        _relay(client)
        assert len(_items(client, near, "job_nearby")) == 1
        assert _items(client, friend, "job_nearby") == []  # knew already
        assert all(_finds(client, near, job, at).values())
        page = client.get(f"/v1/jobs/{job}", headers=friend["auth"]).json()
        assert page["invited"] and page["public_from"] is None


def test_a_boost_waits_until_the_gig_is_public() -> None:
    with _client() as client:
        owner, friend = _user(client, "Priya"), _user(client, "Ravi")
        _done(client, owner, friend, 5)
        job = _invite(client, owner, [friend], _spot(), timedelta(hours=6))["job_id"]
        services = client.app.state.payments
        facts = services.jobs(uuid.UUID(job))
        assert facts is not None and facts.public_from is not None
        r = client.post(
            "/v1/boosts",
            json={"job_id": job, "tier": "wide"},
            headers={**owner["auth"], "Idempotency-Key": str(uuid.uuid4())},
        )
        assert (r.status_code, r.json()["code"]) == (409, "BOOST_NOT_ALLOWED"), r.text


def test_compare_numbers_export_and_erasure() -> None:
    with _client() as client:
        owner, other, worker = (_user(client, n) for n in ("Priya", "Another", "Ravi"))
        _done(client, owner, worker, 5)
        _done(client, other, worker, None)
        job = _invite(client, owner, [worker], _spot())["job_id"]
        client.post(f"/v1/jobs/{job}/applications", json={}, headers=worker["auth"])
        [a] = client.get(f"/v1/jobs/{job}/applications", headers=owner["auth"]).json()
        assert (a["category_gigs"], a["gigs_with_me"]) == (2, 1)
        assert "no_show" not in str(a) and "distance" not in str(a)  # not shown to clients

        jobs = client.app.state.jobs
        who = uuid.UUID(worker["user_id"])
        assert [str(i["job_id"]) for i in jobs.export_for(who)["invited_to"]] == [job]
        jobs.erase_user(who)
        assert _sql("select 1 from jobs.invites where worker_id = $1", who) == []
