"""The calendar page: my own gigs by the day they start in India."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from gigssy.shared.months import month_of
from tests.gig_time import begin
from tests.test_ratings_noshows import _client, _job, _sql, _user, pytestmark  # noqa: F401

MONTH = "2031-05"


def _calendar(client: Any, who: dict[str, Any], label: str | None = MONTH) -> dict[str, Any]:
    r = client.get("/v1/me/calendar", params={"month": label} if label else {}, headers=who["auth"])
    assert r.status_code == 200, r.text
    body: dict[str, Any] = r.json()
    return body


def _seen(client: Any, who: dict[str, Any], label: str = MONTH) -> list[tuple[str, str]]:
    return [(i["kind"], i["job_id"]) for i in _calendar(client, who, label)["items"]]


def _on(job: str, start: str) -> None:
    _sql(
        "update jobs.jobs set starts_at = $2::text::timestamptz, "
        "ends_at = $2::text::timestamptz + interval '2 hours' where id = $1",
        uuid.UUID(job),
        start,
    )


def _apply(client: Any, who: dict[str, Any], job: str) -> str:
    r = client.post(f"/v1/jobs/{job}/applications", json={}, headers=who["auth"])
    assert r.status_code == 201, r.text
    app: str = r.json()["application_id"]
    return app


def test_each_person_sees_their_own_side_of_a_gig() -> None:
    with _client() as client:
        owner, worker, other = _user(client, "Kavya"), _user(client, "Arun"), _user(client, "Ravi")
        job = _job(client, owner)
        app = _apply(client, worker, job)
        _on(job, "2031-05-10 04:00+00")
        assert client.post(f"/v1/applications/{app}/accept", headers=owner["auth"]).is_success

        [mine] = _calendar(client, worker)["items"]
        assert (mine["kind"], mine["application_status"], mine["pay_paise"]) == (
            "work",
            "accepted",
            50000,
        )
        [posted] = _calendar(client, owner)["items"]
        assert (posted["kind"], posted["application_status"]) == ("posted", None)
        nobody = _calendar(client, other)
        assert (nobody["items"], nobody["first_month"]) == ([], None)
        assert client.get("/v1/me/calendar").status_code == 401


def test_days_and_months_are_indian() -> None:
    with _client() as client:
        owner = _user(client, "Kavya")
        job = _job(client, owner)
        _on(job, "2031-05-31 18:29:59+00")  # 23:59:59 on the 31st in India
        assert _seen(client, owner) == [("posted", job)]
        assert _seen(client, owner, "2031-06") == []
        _on(job, "2031-05-31 18:30:00+00")  # midnight
        assert _seen(client, owner) == []
        assert _seen(client, owner, "2031-06") == [("posted", job)]
        assert _calendar(client, owner)["first_month"] == "2031-06"
        for wrong in ("2031-13", "may", "1999-01"):
            r = client.get("/v1/me/calendar", params={"month": wrong}, headers=owner["auth"])
            assert r.status_code == 422


def test_withdrawn_and_declined_gigs_are_left_out() -> None:
    with _client() as client:
        owner, worker = _user(client, "Kavya"), _user(client, "Arun")
        gone, no = _job(client, owner), _job(client, owner)
        first, second = _apply(client, worker, gone), _apply(client, worker, no)
        for job in (gone, no):
            _on(job, "2031-05-10 04:00+00")
        assert len(_seen(client, worker)) == 2
        client.post(f"/v1/applications/{first}/withdraw", headers=worker["auth"])
        client.post(f"/v1/applications/{second}/decline", headers=owner["auth"])
        assert _seen(client, worker) == []
        assert len(_seen(client, owner)) == 2  # still their gigs


def test_a_saved_gig_shows_once_and_only_while_open() -> None:
    with _client() as client:
        owner, worker = _user(client, "Kavya"), _user(client, "Arun")
        job = _job(client, owner)
        assert client.put(f"/v1/me/saved-jobs/{job}", headers=worker["auth"]).status_code == 204
        _on(job, "2031-05-10 04:00+00")
        assert _seen(client, worker) == [("saved", job)]
        app = _apply(client, worker, job)
        assert _seen(client, worker) == [("work", job)]  # not twice
        client.post(f"/v1/applications/{app}/withdraw", headers=worker["auth"])
        assert _seen(client, worker) == [("saved", job)]
        blocked = client.post(
            "/v1/blocks", json={"blocked_user_id": owner["user_id"]}, headers=worker["auth"]
        )
        assert blocked.is_success, blocked.text
        assert _seen(client, worker) == []


def test_a_finished_gig_stays_with_its_whole_pay() -> None:
    with _client() as client:
        owner, worker = _user(client, "Kavya"), _user(client, "Arun")
        job = _job(client, owner)
        app = _apply(client, worker, job)
        client.post(f"/v1/applications/{app}/accept", headers=owner["auth"])
        begin(job)
        done = client.post(f"/v1/jobs/{job}/complete", headers=owner["auth"])
        assert done.is_success, done.text
        _sql(
            "update jobs.jobs set pay_unit = 'hour', pay_amount_paise = 15000 where id = $1",
            uuid.UUID(job),
        )
        began = month_of(datetime.now(UTC) - timedelta(minutes=40))  # also right after a new month
        [gig] = _calendar(client, worker, began)["items"]
        assert (gig["application_status"], gig["pay_paise"]) == ("completed", 30000)  # 2 h x 150
