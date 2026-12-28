"""How a gig ends (audit 26 Dec 2026, bugs 4, 5 and 7).

* Everybody hired gets the credit, also a worker who never opened the contact.
* Done only after the start; a client can't cancel a gig that was worked.
* A gig nobody marks as done closes by itself 24 hours after its end.
"""

from __future__ import annotations

import uuid
from datetime import timedelta
from typing import Any

from tests.gig_time import begin, starts_in
from tests.test_ratings_noshows import (  # noqa: F401
    _client,
    _hire_and_unlock,
    _job,
    _relay,
    _sql,
    _user,
    pytestmark,
)


def _hired(client: Any, owner: dict[str, Any], worker: dict[str, Any], job: str) -> str:
    """Accepted; the contact stays closed."""
    r = client.post(f"/v1/jobs/{job}/applications", json={}, headers=worker["auth"])
    app: str = r.json()["application_id"]
    assert client.post(f"/v1/applications/{app}/accept", headers=owner["auth"]).is_success
    return app


def _status(client: Any, who: dict[str, Any], job: str) -> tuple[str, str | None]:
    page = client.get(f"/v1/jobs/{job}", headers=who["auth"]).json()
    return page["status"], page["my_application_status"]


def _post(client: Any, who: dict[str, Any], job: str, what: str, body: Any = None) -> Any:
    return client.post(f"/v1/jobs/{job}/{what}", json=body or {}, headers=who["auth"])


def test_a_hired_worker_who_never_opened_the_contact_is_credited() -> None:
    with _client() as client:
        owner, worker = _user(client, "Client Hema"), _user(client, "Arun")
        job = _job(client, owner)
        _hired(client, owner, worker, job)
        begin(job)
        assert _post(client, owner, job, "complete").is_success
        _relay(client)
        assert _status(client, worker, job) == ("completed", "completed")
        inbox = client.get("/v1/inbox", headers=worker["auth"]).json()["items"]
        assert "rate_gig" in [i["type"] for i in inbox]
        assert len(client.get("/v1/me/earnings", headers=worker["auth"]).json()["items"]) == 1


def test_a_hired_worker_who_never_opened_the_contact_can_be_a_no_show() -> None:
    with _client() as client:
        owner, worker = _user(client, "Client Hema"), _user(client, "Arun")
        job = _job(client, owner)
        app = _hired(client, owner, worker, job)
        begin(job)
        r = _post(client, owner, job, "no-show", {"application_id": app})
        assert r.status_code == 200, r.text
        assert _status(client, worker, job) == ("open", "no_show")


def test_done_only_after_the_start_and_no_cancel_after_the_end() -> None:
    with _client() as client:
        owner, worker = _user(client, "Client Hema"), _user(client, "Arun")
        job = _job(client, owner)
        _hire_and_unlock(client, owner, worker, job)
        early = _post(client, owner, job, "complete")
        assert (early.status_code, early.json()["code"]) == (409, "GIG_NOT_STARTED")

        starts_in(job, timedelta(hours=-3))  # it lasts 2 hours: over
        late = _post(client, owner, job, "cancel", {"reason": "not needed"})
        assert (late.status_code, late.json()["code"]) == (409, "GIG_OVER")
        assert _status(client, worker, job) == ("filled", "unlocked")
        assert _post(client, owner, job, "complete").is_success


def test_cancel_still_works_while_it_runs_and_when_nobody_was_hired() -> None:
    with _client() as client:
        owner, worker = _user(client, "Client Hema"), _user(client, "Arun")
        running, empty = _job(client, owner), _job(client, owner)
        _hire_and_unlock(client, owner, worker, running)
        begin(running)
        assert _post(client, owner, running, "cancel", {"reason": "rain"}).is_success
        starts_in(empty, timedelta(hours=-3))
        assert _post(client, owner, empty, "cancel", {"reason": "rain"}).is_success


def test_a_forgotten_gig_closes_by_itself_a_day_after_its_end() -> None:
    with _client() as client:
        owner, worker = _user(client, "Client Hema"), _user(client, "Arun")
        recent, old, empty = (_job(client, owner) for _ in range(3))
        for job in (recent, old):
            _hire_and_unlock(client, owner, worker, job)
        starts_in(recent, timedelta(hours=-25))  # ended 23 hours ago
        starts_in(old, timedelta(hours=-27))  # ended 25 hours ago
        starts_in(empty, timedelta(hours=-27))
        client.app.state.container.jobs.complete_forgotten()()
        _relay(client)
        assert _status(client, worker, recent) == ("filled", "unlocked")
        assert _status(client, worker, old) == ("completed", "completed")
        assert _status(client, owner, empty)[0] == "open"  # nobody hired: the expiry sweep's job
        pending = client.get(f"/v1/jobs/{old}/ratings/pending", headers=owner["auth"]).json()
        assert pending["ratee_ids"] == [worker["user_id"]]  # the 72 hours start now


def test_a_deleted_client_leaves_the_worker_their_credit() -> None:
    with _client() as client:
        owner, worker = _user(client, "Client Hema"), _user(client, "Arun")
        over, coming = _job(client, owner), _job(client, owner)
        for job in (over, coming):
            _hire_and_unlock(client, owner, worker, job)
        starts_in(over, timedelta(hours=-3))
        client_id = uuid.UUID(owner["user_id"])
        client.app.state.container.jobs.erase_user(client_id)
        rows = _sql("select id, status from jobs.jobs where client_id = $1", client_id)
        found = {str(r["id"]): r["status"] for r in rows}
        assert found == {over: "completed", coming: "cancelled"}


def test_staff_see_a_running_gig_as_in_progress() -> None:
    with _client() as client:
        owner, worker = _user(client, "Client Hema"), _user(client, "Arun")
        job = _job(client, owner)
        _hire_and_unlock(client, owner, worker, job)
        read = client.app.state.container.jobs.admin_read
        client_id = uuid.UUID(owner["user_id"])
        assert [j.status for j in read.list_jobs(client_id=client_id).items] == ["filled"]
        begin(job)
        page = read.list_jobs(status="in_progress", client_id=client_id)
        assert [str(j.job_id) for j in page.items] == [job]
        assert page.status_counts == {"in_progress": 1}
        assert read.job_detail(uuid.UUID(job)).row.status == "in_progress"
        assert read.list_jobs(status="filled", client_id=client_id).items == []
