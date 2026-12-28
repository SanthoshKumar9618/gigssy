"""Who sees a gig's exact address before unlocking it (maps M6a)."""

from __future__ import annotations

import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from gigssy.config import get_settings
from gigssy.modules.jobs.application import address_access
from gigssy.modules.jobs.infra.postgres import SqlAddressViews
from tests.test_jobs import _apply, _post, _spot, _sql, _user
from tests.test_jobs import _client as _locked_client
from tests.test_notifications import needs_db

YESTERDAY = datetime.now(UTC) - timedelta(days=1)


def _open_client(since: datetime | None = YESTERDAY) -> Any:
    from fastapi.testclient import TestClient

    from gigssy.main import create_app

    return TestClient(
        create_app(replace(get_settings(), app_env="test", address_visible_from=since))
    )


def _see(client: Any, who: dict[str, Any], job_id: str) -> dict[str, Any]:
    r = client.get(f"/v1/jobs/{job_id}", headers=who["auth"])
    assert r.status_code == 200, r.text
    body: dict[str, Any] = r.json()
    shown = [body["address"] is not None, body["lat"] is not None, body["lng"] is not None]
    assert shown == [body["address_visible"]] * 3  # all of it or nothing
    assert (body["address_hidden_because"] is None) == body["address_visible"]
    return body


def _why(client: Any, who: dict[str, Any], job_id: str) -> str | None:
    why: str | None = _see(client, who, job_id)["address_hidden_because"]
    return why


def _views(who: dict[str, Any]) -> list[Any]:
    rows: list[Any] = _sql(
        "select * from ops.audit_log where entity_type = 'address_view' and entity_id = $1",
        uuid.UUID(who["user_id"]),
    )
    return rows


# ---------------------------------------------------------------- the setting
def test_a_start_date_without_a_zone_or_with_a_typo_stops_the_start_up(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    try:
        for bad in ("2027-01-15T09:00:00", "2027-01-15", "tomorrow", "true"):
            monkeypatch.setenv("ADDRESS_VISIBLE_FROM", bad)
            get_settings.cache_clear()
            with pytest.raises(ValueError, match="ADDRESS_VISIBLE_FROM"):
                get_settings()
        monkeypatch.setenv("ADDRESS_VISIBLE_FROM", "2027-01-15T09:00:00+05:30")
        get_settings.cache_clear()
        assert get_settings().address_visible_from == datetime(2027, 1, 15, 3, 30, tzinfo=UTC)
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()


@needs_db
def test_the_app_is_told_the_date_as_soon_as_it_is_planned() -> None:
    planned = datetime(2030, 1, 15, 3, 30, tzinfo=UTC)
    with _open_client(planned) as client:
        assert client.get("/v1/meta").json()["address_visible_from"] == planned.isoformat()
        job_id = _post(client, _user(client, "Client"), *_spot())
        assert _why(client, _user(client, "Worker"), job_id) == "unlock"  # not started yet
    with _locked_client() as client:
        assert client.get("/v1/meta").json()["address_visible_from"] is None


# ---------------------------------------------------------------- who sees it
@needs_db
def test_switched_off_nothing_changes() -> None:
    with _locked_client() as client:
        job_id = _post(client, _user(client, "Client"), *_spot())
        worker = _user(client, "Worker")
        assert _why(client, worker, job_id) == "unlock"
    assert _views(worker) == []


@needs_db
def test_a_verified_worker_sees_it_and_it_never_counts_as_paid() -> None:
    lat, lng = _spot()
    with _open_client() as client:
        owner, worker = _user(client, "Client"), _user(client, "Worker")
        job_id = _post(client, owner, lat, lng, slots=2)
        seen = _see(client, worker, job_id)
        assert seen["address"].startswith("#12, 100 Feet Road")
        assert (seen["lat"], seen["lng"]) == (pytest.approx(lat), pytest.approx(lng))
        assert seen["address_revealed"] is False  # apps read this one as "contact open"

        app_id = _apply(client, worker, job_id).json()["application_id"]
        client.post(f"/v1/applications/{app_id}/accept", headers=owner["auth"])
        accepted = _see(client, worker, job_id)  # one of two places filled: still open
        assert (accepted["address_visible"], accepted["address_revealed"]) == (True, False)
        assert client.get(f"/v1/jobs/{job_id}/pano", headers=worker["auth"]).status_code != 200

        # The client's own look is not a view to log or count.
        assert _see(client, owner, job_id)["address_revealed"] is True
    assert _views(owner) == []
    (view,) = _views(worker)  # looked twice, logged once
    assert (view["action"], view["data"]) == ("address.view", f'{{"job_id": "{job_id}"}}')
    assert "100 Feet" not in str(dict(view)) and str(lat) not in str(dict(view))


@needs_db
def test_everyone_else_does_not() -> None:
    with _open_client() as client:
        owner = _user(client, "Client")
        job_id = _post(client, owner, *_spot())
        assert _why(client, _user(client, "New", kyc=False), job_id) == "verify_id"

        for blocker_is_client in (True, False):
            worker = _user(client, "Blocked")
            by, whom = (owner, worker) if blocker_is_client else (worker, owner)
            client.post("/v1/blocks", json={"blocked_user_id": whom["user_id"]}, headers=by["auth"])
            assert _why(client, worker, job_id) == "unlock"  # and isn't told why
            assert _views(worker) == []

        worker = _user(client, "Worker")
        assert _why(client, worker, job_id) is None
        # A gig from before the start keeps its client's promise.
        _sql(
            "update jobs.jobs set created_at = $2 where id = $1",
            uuid.UUID(job_id),
            YESTERDAY - timedelta(minutes=1),
        )
        assert _why(client, worker, job_id) == "unlock"


@needs_db
def test_only_while_open_but_the_hired_worker_keeps_it_until_the_end() -> None:
    with _open_client() as client:
        owner, hired, other = (_user(client, n) for n in ("Client", "Hired", "Other"))
        job_id = _post(client, owner, *_spot())
        app_id = _apply(client, hired, job_id).json()["application_id"]
        client.post(f"/v1/applications/{app_id}/accept", headers=owner["auth"])  # the only place
        assert _why(client, other, job_id) == "closed"
        kept = _see(client, hired, job_id)
        assert (kept["address_visible"], kept["address_revealed"]) == (True, False)  # not paid
        # Working late: over by the clock, but not finished.
        _sql(
            "update jobs.jobs set status = 'in_progress', starts_at = now() - interval '5 hours', "
            "ends_at = now() - interval '1 hour' where id = $1",
            uuid.UUID(job_id),
        )
        assert _why(client, hired, job_id) is None
        _sql("update jobs.applications set status='unlocked' where id=$1", uuid.UUID(app_id))
        paid = _see(client, hired, job_id)
        assert paid["address_visible"] and paid["address_revealed"]

        off = _post(client, owner, *_spot())
        off_app = _apply(client, hired, off).json()["application_id"]
        client.post(f"/v1/applications/{off_app}/accept", headers=owner["auth"])
        assert _why(client, hired, off) is None
        client.post(f"/v1/jobs/{off}/cancel", json={}, headers=owner["auth"])
        assert _why(client, hired, off) == "closed"  # hired, but nowhere to go any more

        over = _post(client, owner, *_spot())
        _sql(
            "update jobs.jobs set starts_at = now() - interval '3 hours', "
            "ends_at = now() - interval '1 minute' where id = $1",
            uuid.UUID(over),
        )
        assert _why(client, other, over) == "closed"  # still 'open' until the next sweep


# ---------------------------------------------------------------- the daily limit
@needs_db
def test_daily_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(address_access, "ADDRESSES_PER_DAY", 2)
    with _open_client() as client:
        owner, worker = _user(client, "Client"), _user(client, "Collector")
        a, b, c = (_post(client, owner, *_spot()) for _ in range(3))
        assert [_why(client, worker, j) for j in (a, b, c)] == [None, None, "daily_limit"]
        assert _why(client, worker, a) is None  # one already opened stays open
        assert _why(client, _user(client, "Another"), c) is None  # counted per worker
        app_id = _apply(client, worker, c).json()["application_id"]
        client.post(f"/v1/applications/{app_id}/accept", headers=owner["auth"])
        assert _why(client, worker, c) is None  # hired: the limit never hides their own job


@needs_db
def test_parallel_requests_cannot_pass_the_limit() -> None:
    with _locked_client() as client:
        views, worker = SqlAddressViews(client.app.state.jobs.session_factory), uuid.uuid4()
        with ThreadPoolExecutor(8) as pool:
            ok = list(pool.map(lambda _: views.record(worker, uuid.uuid4(), 5), range(24)))
    assert sum(ok) == 5
