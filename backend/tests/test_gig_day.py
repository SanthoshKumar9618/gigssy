"""Redesign 6.7: "I've arrived" on the day of the gig.

* Only the worker, only with an unlocked contact, only from 2 h before the start to the end.
* The client is told once; the first time is kept; no position is stored anywhere.
* It is the worker's word: the client can still record a no-show.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from gigssy.modules.jobs.domain.models import Application, ApplicationStatus, ArrivalClosed, Job
from gigssy.shared.kernel import Money
from tests.test_ratings_noshows import (  # noqa: F401
    _client,
    _hire_and_unlock,
    _job,
    _relay,
    _sql,
    _user,
    pytestmark,
)

START = datetime(2026, 12, 24, 10, 0, tzinfo=UTC)


def _arrive(client: Any, who: dict[str, Any], app: str) -> Any:
    return client.put(f"/v1/applications/{app}/arrived", headers=who["auth"])


def _ready(client: Any, starts_in: timedelta) -> tuple[dict[str, Any], dict[str, Any], str, str]:
    owner, worker = _user(client, "Kavya Client"), _user(client, "Arun")
    job = _job(client, owner, starts_in)
    return owner, worker, job, _hire_and_unlock(client, owner, worker, job)


def _inbox(client: Any, who: dict[str, Any]) -> list[dict[str, Any]]:
    items = client.get("/v1/inbox", headers=who["auth"]).json()["items"]
    return [i for i in items if i["type"] == "worker_arrived"]


@pytest.mark.parametrize(
    ("minutes", "allowed"), [(-121, False), (-120, True), (0, True), (120, True), (121, False)]
)
def test_the_hours_around_the_gig(minutes: int, allowed: bool) -> None:
    worker, client_id = uuid.uuid4(), uuid.uuid4()
    job = Job(
        uuid.uuid4(), client_id, "delivery", Money(50000), 1, START, START + timedelta(hours=2)
    )
    app = Application(uuid.uuid4(), job.id, worker, status=ApplicationStatus.UNLOCKED)
    job.applications[app.id] = app
    now = START + timedelta(minutes=minutes)
    if allowed:
        job.arrive(app.id, worker, now)
        job.arrive(app.id, worker, now + timedelta(minutes=5))  # a second tap
        assert app.arrived_at == now
        assert [e.type for e in job.pull_events()] == ["WorkerArrived"]
    else:
        with pytest.raises(ArrivalClosed):
            job.arrive(app.id, worker, now)
        assert (app.arrived_at, job.pull_events()) == (None, [])


def test_the_client_is_told_once_and_sees_the_time() -> None:
    with _client() as client:
        owner, worker, job, app = _ready(client, timedelta(hours=1))
        before = client.get(f"/v1/jobs/{job}", headers=worker["auth"]).json()
        assert before["my_accepted_at"] and before["my_unlocked_at"]
        assert before["my_arrived_at"] is None

        assert _arrive(client, worker, app).status_code == 204
        assert _arrive(client, worker, app).status_code == 204
        _relay(client)
        [told] = _inbox(client, owner)
        assert told["data"]["job_id"] == job
        assert "says" in told["body"]
        assert _inbox(client, worker) == []

        mine = client.get(f"/v1/jobs/{job}", headers=worker["auth"]).json()
        [seen] = client.get(f"/v1/jobs/{job}/applications", headers=owner["auth"]).json()
        assert mine["my_arrived_at"] and seen["arrived_at"] == mine["my_arrived_at"]
        assert mine["status"] == "filled"  # nothing else moved
        # The client's own page has no application of theirs.
        assert client.get(f"/v1/jobs/{job}", headers=owner["auth"]).json()["my_arrived_at"] is None
        staff_view = client.app.state.jobs.admin_read.job_detail(uuid.UUID(job))
        assert staff_view.applicants[0].arrived_at is not None


def test_nobody_else_and_not_before_the_unlock() -> None:
    with _client() as client:
        owner, worker = _user(client, "Kavya Client"), _user(client, "Arun")
        job = _job(client, owner, timedelta(hours=1))
        app = client.post(f"/v1/jobs/{job}/applications", json={}, headers=worker["auth"]).json()[
            "application_id"
        ]
        for _ in range(2):  # waiting, then accepted but not unlocked
            r = _arrive(client, worker, app)
            assert (r.status_code, r.json()["code"]) == (409, "NOT_ON_GIG")
            client.post(f"/v1/applications/{app}/accept", headers=owner["auth"])
        assert _arrive(client, owner, app).status_code == 404
        assert _arrive(client, worker, str(uuid.uuid4())).status_code == 404
        assert client.put(f"/v1/applications/{app}/arrived").status_code == 401


def test_too_early_says_so() -> None:
    with _client() as client:
        _, worker, _, app = _ready(client, timedelta(days=1))
        r = _arrive(client, worker, app)
        assert (r.status_code, r.json()["code"]) == (409, "ARRIVAL_CLOSED")


def test_arriving_does_not_stop_a_no_show_and_is_kept_after_it() -> None:
    with _client() as client:
        owner, worker, job, app = _ready(client, timedelta(hours=1))
        assert _arrive(client, worker, app).status_code == 204
        _sql(
            "update jobs.jobs set starts_at = now() - interval '40 minutes' where id = $1",
            uuid.UUID(job),
        )
        r = client.post(
            f"/v1/jobs/{job}/no-show", json={"application_id": app}, headers=owner["auth"]
        )
        assert r.status_code == 200, r.text
        [seen] = client.get(f"/v1/jobs/{job}/applications", headers=owner["auth"]).json()
        assert seen["status"] == "no_show" and seen["arrived_at"]
        assert _arrive(client, worker, app).status_code == 204  # said already: no change


def test_a_cancelled_gig_takes_no_arrival() -> None:
    with _client() as client:
        owner, worker, job, app = _ready(client, timedelta(hours=1))
        r = client.post(
            f"/v1/jobs/{job}/cancel", json={"reason": "plans changed"}, headers=owner["auth"]
        )
        assert r.is_success, r.text
        assert _arrive(client, worker, app).json()["code"] == "NOT_ON_GIG"


def test_the_download_of_my_data_has_the_time() -> None:
    with _client() as client:
        _, worker, _, app = _ready(client, timedelta(hours=1))
        _arrive(client, worker, app)
        data = client.app.state.jobs.export_for(uuid.UUID(worker["user_id"]))
        assert data["applications"][0]["arrived_at"] is not None
