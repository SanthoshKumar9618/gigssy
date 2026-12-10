"""F5.3: weekly pilot metrics + cohorts (investor export), checked against data we plant.

The local DB is shared with other tests, so each check compares one past week before and
after planting known rows there: the deltas must be exact.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import pytest

from tests.test_refunds import _accepted, _client, _db_ready, _pay, _relay, _sql, _user

pytestmark = pytest.mark.skipif(not _db_ready(), reason="no Postgres with the Gigssy schema")

IST = ZoneInfo("Asia/Kolkata")


def _week(weeks_ago: int) -> datetime:
    """Monday 00:00 IST, ``weeks_ago`` weeks back."""
    now = datetime.now(IST)
    monday = (now - timedelta(days=now.weekday())).replace(
        hour=0, minute=0, second=0, microsecond=0
    )
    return monday - timedelta(weeks=weeks_ago)


def _metrics(client: Any, admin: dict[str, Any]) -> dict[str, Any]:
    r = client.get("/admin/v1/metrics/weekly", params={"weeks": 8}, headers=admin["auth"])
    assert r.status_code == 200, r.text
    body: dict[str, Any] = r.json()
    return body


def _row(body: dict[str, Any], start: datetime) -> dict[str, Any]:
    return next(w for w in body["weeks"] if w["week_start"] == start.date().isoformat())


def test_weekly_metrics_count_what_happened_in_each_ist_week() -> None:
    w = _week(3)
    with _client() as client:
        admin = _user(client, "Metrics Admin", "admin")
        before = _row(_metrics(client, admin), w)

        # 1) a hire that was unlocked (paid) and completed
        _, worker, job_a, app_a = _accepted(client)
        order = _pay(client, worker, app_a)
        assert order["webhook"] == "unlocked"
        _relay(client)
        # 2) a hire that ended as a counted no-show
        _, worker_b, job_b, app_b = _accepted(client)

        applied = w + timedelta(days=1, hours=10)
        _sql(
            "update jobs.jobs set created_at = $2, "
            "starts_at = $3::timestamptz - interval '2 hours', "
            "ends_at = $3 where id = any($1::uuid[])",
            [uuid.UUID(job_a), uuid.UUID(job_b)],
            applied - timedelta(hours=1),
            w + timedelta(days=2, hours=12),
        )
        _sql(
            "update jobs.applications set created_at = $2, decided_at = $3 "
            "where id = any($1::uuid[])",
            [uuid.UUID(app_a), uuid.UUID(app_b)],
            applied,
            applied + timedelta(minutes=40),
        )
        _sql(
            "update jobs.applications set status = 'completed', unlocked_at = $2 where id = $1",
            uuid.UUID(app_a),
            applied + timedelta(hours=1),
        )
        _sql(
            "update payments.orders set paid_at = $2 where id = $1",
            uuid.UUID(order["order_id"]),
            applied + timedelta(hours=1),
        )
        _sql("update jobs.applications set status = 'no_show' where id = $1", uuid.UUID(app_b))
        _sql(
            "insert into safety.strikes (id, user_id, kind, job_id, application_id, created_at) "
            "values ($5, $1, 'no_show', $2, $3, $4)",
            uuid.UUID(worker_b["user_id"]),
            uuid.UUID(job_b),
            uuid.UUID(app_b),
            w + timedelta(days=2, hours=13),
            uuid.uuid4(),
        )

        body = _metrics(client, admin)
        after = _row(body, w)

    for key, delta in [
        ("jobs_posted", 2),
        ("applications", 2),
        ("hires", 2),
        ("unlocks", 1),
        ("finished", 2),
        ("no_shows", 1),
        ("unlock_paid_paise", order["amount_paise"]),
    ]:
        assert after[key] - before[key] == delta, key
    assert after["partial"] is False
    if before["applications"] == 0:  # the week was empty: the rates are exactly ours
        assert after["unlock_to_hire_pct"] == 100.0
        assert after["median_response_minutes"] == 40.0
        assert after["no_show_rate_pct"] == 50.0

    # newest first, the current week is partial; 8 weeks asked, 8 given
    assert len(body["weeks"]) == 8 and body["weeks"][0]["partial"] is True
    assert body["timezone"] == "Asia/Kolkata"
    for cohorts in (body["freelancer_cohorts"], body["client_cohorts"]):
        assert len(cohorts) == 8
        assert all(len(c["retention_pct"]) == 4 for c in cohorts)
        assert cohorts[0]["retention_pct"] == [None, None, None, None]  # this week: nothing over
        for c in cohorts:
            for p in c["retention_pct"]:
                assert p is None or 0 <= p <= 100


def test_cohort_retention_counts_activity_in_the_weeks_after_signup() -> None:
    signup = _week(6)
    with _client() as client:
        admin = _user(client, "Cohort Admin", "admin")
        before = next(
            c
            for c in _metrics(client, admin)["freelancer_cohorts"]
            if c["week_start"] == signup.date().isoformat()
        )
        _, worker, _job, app = _accepted(client)
        _sql(
            "update identity.user_roles set granted_at = $2 "
            "where user_id = $1 and role = 'freelancer'",
            uuid.UUID(worker["user_id"]),
            signup + timedelta(days=2),
        )
        # applied in week 2 after signing up
        _sql(
            "update jobs.applications set created_at = $2 where id = $1",
            uuid.UUID(app),
            signup + timedelta(weeks=2, days=1),
        )
        after = next(
            c
            for c in _metrics(client, admin)["freelancer_cohorts"]
            if c["week_start"] == signup.date().isoformat()
        )
    assert after["size"] == before["size"] + 1
    if before["size"] == 0:
        assert after["retention_pct"] == [0.0, 100.0, 0.0, 0.0]
    else:
        assert after["retention_pct"][1] >= before["retention_pct"][1]


def test_only_admins_get_the_export_and_kpis_show_the_money_queues() -> None:
    with _client() as client:
        reviewer = _user(client, "Metrics Reviewer", "reviewer")
        r = client.get("/admin/v1/metrics/weekly", headers=reviewer["auth"])
        assert r.status_code == 403
        admin = _user(client, "Kpi Admin", "admin")
        assert (
            client.get(
                "/admin/v1/metrics/weekly", params={"weeks": 2}, headers=admin["auth"]
            ).status_code
            == 422
        )
        kpis = client.get("/admin/v1/kpis", headers=reviewer["auth"]).json()
    waiting = _sql(
        "select count(*) as n from payments.refunds where status in ('requested','approved')"
    )[0]["n"]
    failed = _sql("select count(*) as n from payments.refunds where status = 'failed'")[0]["n"]
    assert abs(kpis["refunds_waiting"] - waiting) <= 2
    assert abs(kpis["refunds_failed"] - failed) <= 2
    assert kpis["stuck_unlocks"] >= 0 and kpis["oldest_refund_minutes"] >= 0
