"""The other side is told when a gig falls through (audit 26 Dec 2026).

* A cancelled gig: hired workers are told not to go, waiting ones that it closed.
* A hired worker withdraws: the client is told; a waiting one leaves quietly.
"""

from __future__ import annotations

from typing import Any

from tests.test_ratings_noshows import (  # noqa: F401
    _client,
    _hire_and_unlock,
    _job,
    _relay,
    _user,
    pytestmark,
)


def _told(client: Any, who: dict[str, Any], type_: str) -> list[dict[str, Any]]:
    items = client.get("/v1/inbox", headers=who["auth"]).json()["items"]
    return [i for i in items if i["type"] == type_]


def _apply(client: Any, who: dict[str, Any], job: str) -> str:
    r = client.post(f"/v1/jobs/{job}/applications", json={}, headers=who["auth"])
    assert r.status_code == 201, r.text
    app_id: str = r.json()["application_id"]
    return app_id


def _withdraw(client: Any, who: dict[str, Any], app: str) -> None:
    r = client.post(f"/v1/applications/{app}/withdraw", headers=who["auth"])
    assert r.status_code == 200, r.text
    _relay(client)


def test_everybody_on_a_cancelled_gig_is_told_once() -> None:
    with _client() as client:
        owner, hired, waiting, gone = (
            _user(client, n) for n in ("Client Hema", "Arun", "Bala", "Chitra")
        )
        job = _job(client, owner)
        _apply(client, waiting, job)
        _withdraw(client, gone, _apply(client, gone, job))
        _hire_and_unlock(client, owner, hired, job)

        r = client.post(
            f"/v1/jobs/{job}/cancel", json={"reason": "secret reason"}, headers=owner["auth"]
        )
        assert r.status_code == 200, r.text
        _relay(client)

        [to_hired] = _told(client, hired, "job_cancelled")
        assert to_hired["title"] == "Cancelled: Move boxes to the van"
        assert "Please don't go there" in to_hired["body"]
        assert to_hired["data"]["job_id"] == job
        [to_waiting] = _told(client, waiting, "job_cancelled")
        assert "your application is closed" in to_waiting["body"]
        assert "secret" not in to_hired["body"] + to_waiting["body"]
        assert _told(client, gone, "job_cancelled") == []
        assert _told(client, owner, "job_cancelled") == []
        # The page the notification opens still works for the worker.
        page = client.get(f"/v1/jobs/{job}", headers=hired["auth"])
        assert (page.status_code, page.json()["status"]) == (200, "cancelled")


def test_accepted_but_contact_not_opened_counts_as_hired() -> None:
    with _client() as client:
        owner, worker = _user(client, "Client Hema"), _user(client, "Arun")
        job = _job(client, owner)
        app = _apply(client, worker, job)
        client.post(f"/v1/applications/{app}/accept", headers=owner["auth"])
        client.post(f"/v1/jobs/{job}/cancel", json={"reason": "rain"}, headers=owner["auth"])
        _relay(client)
        [told] = _told(client, worker, "job_cancelled")
        assert "Please don't go there" in told["body"]


def test_the_client_is_told_only_when_a_hired_worker_withdraws() -> None:
    with _client() as client:
        owner, worker, waiting = (_user(client, n) for n in ("Client Hema", "Arun", "Bala"))
        job = _job(client, owner)
        waiting_app = _apply(client, waiting, job)
        app = _hire_and_unlock(client, owner, worker, job)

        _withdraw(client, waiting, waiting_app)
        assert _told(client, owner, "worker_withdrew") == []

        _withdraw(client, worker, app)
        [told] = _told(client, owner, "worker_withdrew")
        assert told["title"] == "Worker withdrew: Move boxes to the van"
        assert told["data"]["job_id"] == job
        assert _told(client, worker, "worker_withdrew") == []
        page = client.get(f"/v1/jobs/{job}", headers=owner["auth"]).json()
        assert (page["status"], page["filled_slots"]) == ("open", 0)
