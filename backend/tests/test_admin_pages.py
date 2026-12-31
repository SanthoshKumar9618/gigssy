"""Redesign 6.10: system health, rules, boosts, growth, fraud signals and feedback.

The local database is shared with other tests, so checks look for the rows they planted, or
compare before and after.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from gigssy.modules.admin.infra.feedback import mask_phones
from gigssy.modules.safety.application.safety import BAN_AFTER
from tests.gig_time import begin
from tests.test_boosts import (  # noqa: F401  (the autouse price fixture)
    _boost_price_in_force,
    _buy,
    _pay,
    needs_0011,
)
from tests.test_boosts import _job as _boost_job
from tests.test_notifications import _alerts_at, _spot
from tests.test_ratings_noshows import _hire_and_unlock, _job
from tests.test_refunds import _client, _db_ready, _relay, _sql, _user

pytestmark = pytest.mark.skipif(not _db_ready(), reason="no Postgres with the Gigssy schema")

PAGES = ("health", "rules", "boosts", "growth", "signals", "feedback")


def _get(client: Any, who: dict[str, Any], page: str, **params: Any) -> Any:
    r = client.get(f"/admin/v1/{page}", params=params, headers=who["auth"])
    assert r.status_code == 200, r.text
    return r.json()


def _rated(
    client: Any, stars: int, comment: str | None, worker: dict[str, Any] | None = None
) -> dict[str, Any]:
    """A finished gig on which the client rated the worker."""
    owner, worker = _user(client, "Rater Rekha"), worker or _user(client, "Rated Rohan")
    job_id = _job(client, owner)
    _hire_and_unlock(client, owner, worker, job_id)
    begin(job_id)
    assert client.post(f"/v1/jobs/{job_id}/complete", headers=owner["auth"]).is_success
    r = client.post(
        f"/v1/jobs/{job_id}/ratings",
        json={"ratee_id": worker["user_id"], "stars": stars, "comment": comment},
        headers=owner["auth"],
    )
    assert r.status_code == 201, r.text
    _relay(client)
    return {"id": r.json()["rating_id"], "job": job_id, "owner": owner, "worker": worker}


def _decide(client: Any, who: dict[str, Any], rating_id: str, decision: str) -> Any:
    return client.put(
        f"/admin/v1/ratings/{rating_id}/moderation",
        json={"decision": decision, "note": "Checked it"},
        headers=who["auth"],
    )


def _shown(client: Any, viewer: dict[str, Any], user_id: str) -> tuple[Any, int, list[Any]]:
    body = client.get(f"/v1/users/{user_id}/ratings", headers=viewer["auth"]).json()
    return body["average"], body["count"], [i["comment"] for i in body["items"]]


def test_only_staff_and_growth_only_admins() -> None:
    with _client() as client:
        person, reviewer = _user(client, "App Person"), _user(client, "Page Rev", "reviewer")
        for page in PAGES:
            assert client.get(f"/admin/v1/{page}").status_code == 401, page
            got = client.get(f"/admin/v1/{page}", headers=person["auth"]).status_code
            assert got == 403, page
            got = client.get(f"/admin/v1/{page}", headers=reviewer["auth"]).status_code
            assert got == (403 if page == "growth" else 200), page


def test_health_says_what_is_real_and_leaks_no_secret() -> None:
    with _client() as client:
        staff = _user(client, "Health Rev", "reviewer")
        _sql(
            "insert into ops.worker_heartbeats (worker_id) values ('t610:1') "
            "on conflict (worker_id) do update set beat_at = now(), stopped_at = null"
        )
        try:
            r = client.get("/admin/v1/health", headers=staff["auth"])
        finally:
            _sql("delete from ops.worker_heartbeats where worker_id = 't610:1'")
        body = r.json()
        assert body["health"]["workers_running"] >= 1
        assert body["health"]["worker_last_seen_seconds"] < 60
        assert body["health"]["database_ms"] > 0
        states = {i["key"]: i["state"] for i in body["integrations"]}
        assert states["payments"] == "test"  # the fake gateway never counts as set up
        assert len(states) == 8
        assert "secret" not in r.text.lower() and "postgresql" not in r.text.lower()


def test_rules_are_the_ones_in_the_code() -> None:
    with _client() as client:
        rules = _get(client, _user(client, "Rules Rev", "reviewer"), "rules")
        assert rules["no_show_limit"] == BAN_AFTER == 2
        assert (rules["rating_window_hours"], rules["default_alert_km"]) == (72, 5)
        meta = client.get("/v1/meta").json()
        assert rules["terms_version"] == meta["legal"]["version"]
        assert rules["min_app_version"] == meta["min_app_version"]


@needs_0011
def test_a_boost_from_running_to_ended_and_refunded() -> None:
    lat, lng = _spot()
    with _client() as client:
        staff = _user(client, "Boost Rev", "reviewer")
        owner, near = _user(client, "Boost Owner"), _user(client, "Boost Near")
        _alerts_at(client, near, lat + 0.009, lng)
        job_id = _boost_job(client, owner, lat, lng, timedelta(hours=6))
        _relay(client)
        before = _get(client, staff, "boosts")["summary"]
        order = _buy(client, owner, job_id, "urgent").json()
        _pay(client, order)
        _relay(client)
        app = client.post(f"/v1/jobs/{job_id}/applications", json={}, headers=near["auth"]).json()

        def find(state: str) -> dict[str, Any] | None:
            items = _get(client, staff, "boosts", state=state, limit=200)["items"]
            return next((i for i in items if i["order_id"] == order["order_id"]), None)

        row = find("running")
        assert row is not None
        # The first alert (before the boost) isn't the boost's work.
        assert (row["alerted"], row["applied"], row["hired"]) == (1, 1, False)
        assert (row["tier"], row["amount_paise"], row["client_name"]) == (
            "urgent",
            4900,
            "Boost Owner",
        )
        client.post(f"/v1/applications/{app['application_id']}/accept", headers=owner["auth"])
        after = _get(client, staff, "boosts")["summary"]
        for key, more in (("month_count", 1), ("month_paid_paise", 4900), ("month_hired", 1)):
            assert after[key] - before[key] == more, key

        _sql(
            "update payments.boosts set starts_at = now() - interval '2 days', "
            "ends_at = now() - interval '1 day' where order_id = $1",
            uuid.UUID(order["order_id"]),
        )
        assert find("running") is None and find("ended") is not None
        _sql(
            "update payments.orders set status = 'refunded' where id = $1",
            uuid.UUID(order["order_id"]),
        )
        assert find("ended") is None and find("refunded") is not None


def test_growth_counts_and_who_came_back() -> None:
    with _client() as client:
        admin = _user(client, "Growth Admin", "admin")
        before = _get(client, admin, "growth", months=4)
        stayed, left = _user(client, "Growth Stayed"), _user(client, "Growth Left")
        job_id = _job(client, stayed)
        # Both joined two months ago; one posted a gig last month.
        this_month = datetime.fromisoformat(before["months"][0]["month"]).replace(tzinfo=UTC)
        last = this_month - timedelta(days=15)
        two = (last.replace(day=1) - timedelta(days=15)).replace(hour=12)
        _sql(
            "update identity.users set created_at = $2 where id = any($1::uuid[])",
            [uuid.UUID(stayed["user_id"]), uuid.UUID(left["user_id"])],
            two,
        )
        _sql("update jobs.jobs set created_at = $2 where id = $1", uuid.UUID(job_id), last)

        after = _get(client, admin, "growth", months=4)
        old, new = before["months"][2], after["months"][2]
        assert new["month"][:7] == f"{two:%Y-%m}"
        assert new["new_people"] - old["new_people"] == 2

        def back(m: dict[str, Any]) -> int:
            return round((m["back_pct"][0] or 0) * m["new_people"] / 100)

        assert back(new) - back(old) == 1
        assert new["back_pct"][1] is None  # this month isn't over
        assert after["months"][1]["jobs_posted"] - before["months"][1]["jobs_posted"] == 1
        assert after["months"][0]["partial"] is True and after["months"][0]["back_pct"] == []
        bad = client.get("/admin/v1/growth", params={"months": 40}, headers=admin["auth"])
        assert bad.status_code == 422


def test_phone_numbers_are_masked() -> None:
    assert mask_phones("Call 9876543210 now") == "Call 98******10 now"
    assert mask_phones("+91 98765 43210") == "98******10"
    assert mask_phones("9 8 7 6 5 4 3 2 1 0!") == "98******10!"
    assert mask_phones("paid 500 for 2 hours") == "paid 500 for 2 hours"


def test_the_filters_flag_what_they_should() -> None:
    cases = [
        (1, "Never paid, call 98765 43210", ["contact"]),
        (5, "Book me at www.example.com", ["contact"]),
        (2, "You BASTARD", ["rude"]),
        (5, "Great class, assessed the shitake crates well", []),
        (1, "Came late and left early", []),
        (4, None, []),
    ]
    with _client() as client:
        staff = _user(client, "Flag Rev", "reviewer")
        for stars, words, flags in cases:
            rating = _rated(client, stars, words)
            who = {"user_id": rating["worker"]["user_id"]}
            [row] = _get(client, staff, "feedback", tab="all", **who)
            assert row["flags"] == flags, words
            assert len(_get(client, staff, "feedback", **who)) == bool(flags), words
            if flags == ["contact"] and stars == 1:
                assert "43210" not in row["comment"] and "98******10" in row["comment"]


def test_a_low_rating_after_a_report_is_flagged() -> None:
    with _client() as client:
        staff = _user(client, "Flag Rev", "reviewer")
        rating = _rated(client, 1, "Not good")
        who = {"tab": "all", "user_id": rating["owner"]["user_id"]}
        assert _get(client, staff, "feedback", **who)[0]["flags"] == []
        report = "insert into safety.reports (id, reporter_id, reported_user_id, reason, created_at) values ($1, $2, $3, 'other', now() + make_interval(mins => $4))"  # noqa: E501
        worker, owner = (uuid.UUID(rating[k]["user_id"]) for k in ("worker", "owner"))
        _sql(report, uuid.uuid4(), worker, owner, 5)  # after the rating: says nothing
        assert _get(client, staff, "feedback", **who)[0]["flags"] == []
        _sql(report, uuid.uuid4(), worker, owner, -60)
        assert _get(client, staff, "feedback", **who)[0]["flags"] == ["after_report"]


def test_hiding_a_rating_changes_what_everyone_sees() -> None:
    with _client() as client:
        admin, reviewer = (
            _user(client, "Mod Admin", "admin"),
            _user(client, "Mod Rev", "reviewer"),
        )
        rating = _rated(client, 1, "Call me on 9876543210")
        worker = rating["worker"]["user_id"]

        def profile() -> tuple[Any, int]:
            row = _sql(
                "select rating_avg, rating_count from identity.users where id = $1",
                uuid.UUID(worker),
            )[0]
            return row["rating_avg"], row["rating_count"]

        assert _decide(client, reviewer, rating["id"], "hidden").status_code == 403
        assert _decide(client, admin, str(uuid.uuid4()), "hidden").status_code == 404
        assert _shown(client, admin, worker) == (1.0, 1, ["Call me on 9876543210"])

        assert _decide(client, admin, rating["id"], "comment_hidden").status_code == 200
        assert _shown(client, admin, worker) == (1.0, 1, [None])

        assert _decide(client, admin, rating["id"], "hidden").status_code == 200
        _relay(client)
        assert _shown(client, admin, worker) == (None, 0, [])
        assert profile() == (None, 0)
        export = client.post("/v1/me/data-export", headers=rating["worker"]["auth"])
        assert "9876543210" not in export.text
        # The writer keeps their own words, and can't rate a second time.
        pending = client.get(
            f"/v1/jobs/{rating['job']}/ratings/pending", headers=rating["owner"]["auth"]
        )
        assert pending.json() == {"ratee_ids": []}

        [row] = _get(client, admin, "feedback", tab="hidden", user_id=worker)
        assert (row["moderation"], row["moderated_by_name"]) == ("hidden", "Mod Admin")

        # Taken back: everything returns.
        assert _decide(client, admin, rating["id"], "kept").status_code == 200
        assert _decide(client, admin, rating["id"], "kept").status_code == 200  # second tap
        _relay(client)
        assert _shown(client, admin, worker)[:2] == (1.0, 1) and profile()[1] == 1
        assert _get(client, admin, "feedback", user_id=worker) == []  # decided: not flagged

        log = _get(client, admin, "audit", about_id=rating["owner"]["user_id"], group="rating")
        assert [i["action"] for i in log["items"]] == [
            "rating.kept",
            "rating.hidden",
            "rating.comment_hidden",
        ]
        assert log["items"][0]["about_name"] == "Rater Rekha"


def test_nobody_decides_about_their_own_rating() -> None:
    with _client() as client:
        me = _user(client, "Rated Admin", "admin")
        rating = _rated(client, 1, "Rude", worker=me)
        assert _decide(client, me, rating["id"], "hidden").status_code == 403


def _signals(client: Any, who: dict[str, Any], user_id: str) -> list[dict[str, Any]]:
    """Theirs, from every page."""
    found: list[dict[str, Any]] = []
    while True:
        page = _get(client, who, "signals", limit=200, offset=len(found))
        found += page["items"]
        if len(page["items"]) < 200:
            assert len(found) == page["numbers"]["open_signals"]
            return [i for i in found if i["user_id"] == user_id]


def _report(client: Any, target: str, reason: str = "fee_bypass") -> None:
    r = client.post(
        "/v1/reports",
        json={"reported_user_id": target, "reason": reason},
        headers=_user(client, "Report Rita")["auth"],
    )
    assert r.status_code == 201, r.text


def test_pay_outside_signal_and_dismissing_it() -> None:
    with _client() as client:
        admin, reviewer = (
            _user(client, "Sig Admin", "admin"),
            _user(client, "Sig Rev", "reviewer"),
        )
        target = _user(client, "Outside Omkar")["user_id"]
        numbers = _get(client, admin, "signals")["numbers"]
        _report(client, target)
        assert _signals(client, admin, target) == []  # one person's word is a report, no pattern
        _report(client, target)
        [signal] = _signals(client, admin, target)
        assert (signal["kind"], signal["severity"], signal["count"]) == ("fee_bypass", "high", 2)
        now = _get(client, admin, "signals")["numbers"]
        assert now["fee_bypass_reports_7d"] - numbers["fee_bypass_reports_7d"] == 2

        def dismiss(who: dict[str, Any], user_id: str = target, kind: str = "fee_bypass") -> int:
            r = client.post(
                f"/admin/v1/signals/{kind}/{user_id}/dismiss",
                json={"note": "Spoke to both"},
                headers=who["auth"],
            )
            return int(r.status_code)

        assert dismiss(reviewer) == 403
        assert dismiss(admin, kind="nonsense") == 422
        assert dismiss(admin, user_id=str(uuid.uuid4())) == 404
        assert dismiss(admin, user_id=admin["user_id"]) == 403
        assert dismiss(admin) == 204
        assert _signals(client, admin, target) == []
        log = _get(client, admin, "audit", about_id=target, group="signal")["items"]
        assert log[0]["data"] == {"signal": "fee_bypass", "note": "Spoke to both"}

        _report(client, target)  # something new: it is back (and three people hide the account)
        _relay(client)
        [again] = _signals(client, admin, target)
        assert (again["count"], again["account_status"]) == (3, "suspended")


def test_no_show_and_cancel_signals() -> None:
    with _client() as client:
        staff = _user(client, "Sig Rev", "reviewer")
        owner, worker = _user(client, "Cancel Client"), _user(client, "Missing Manu")
        for n in range(3):
            _sql(
                "update identity.users set kyc_status = 'verified' where id = $1",
                uuid.UUID(worker["user_id"]),
            )
            job_id = _job(client, owner, timedelta(days=1 + n))
            app_id = _hire_and_unlock(client, owner, worker, job_id)
            if n < 2:
                _sql(
                    "insert into safety.strikes (id, user_id, kind, job_id, application_id) "
                    "values ($1, $2, 'no_show', $3, $4)",
                    uuid.uuid4(),
                    uuid.UUID(worker["user_id"]),
                    uuid.UUID(job_id),
                    uuid.UUID(app_id),
                )
            assert _signals(client, staff, owner["user_id"]) == []
            _sql(
                "update jobs.jobs set status = 'cancelled', cancelled_at = now() where id = $1",
                uuid.UUID(job_id),
            )
        [missed] = _signals(client, staff, worker["user_id"])
        assert (missed["kind"], missed["count"], missed["out_of"]) == ("unlock_no_show", 2, 3)
        [cancels] = _signals(client, staff, owner["user_id"])
        assert (cancels["kind"], cancels["count"], cancels["out_of"]) == (
            "cancels_after_unlock",
            3,
            3,
        )
        _sql(
            "update safety.strikes set voided_at = now(), voided_by = $1, void_note = 'wrong' "
            "where user_id = $1",
            uuid.UUID(worker["user_id"]),
        )
        assert _signals(client, staff, worker["user_id"]) == []


def test_plan_money_today_counts_paid_plans_only() -> None:
    with _client() as client:
        staff = _user(client, "Kpi Rev", "reviewer")
        before = _get(client, staff, "kpis")["plan_paid_today_paise"]
        owner, worker = _user(client, "Kpi Owner"), _user(client, "Kpi Worker")
        _hire_and_unlock(client, owner, worker, _job(client, owner))  # free: no money
        order = client.post(
            "/v1/plan/orders", json={"plan": "month"}, headers=worker["auth"]
        ).json()
        assert _get(client, staff, "kpis")["plan_paid_today_paise"] == before  # not paid yet
        gw = client.app.state.payments.gateways.get("fake")
        body, sig = gw.capture(order["gateway_order_id"], order["amount_paise"])
        client.post("/v1/webhooks/fake", content=body, headers={"X-Razorpay-Signature": sig})
        after = _get(client, staff, "kpis")["plan_paid_today_paise"]
        assert after - before == order["amount_paise"] > 0


@pytest.mark.parametrize(
    ("page", "key", "params"),
    [
        ("boosts", "order_id", {"state": "refunded"}),
        ("dead-letters", "id", {"only_open": False}),
        ("deletion-requests", "request_id", {}),
        ("disputes", "dispute_id", {"status": "open"}),
        ("feedback", "rating_id", {"tab": "all"}),
        ("feedback", "rating_id", {"tab": "flagged"}),
        ("kyc/queue", "submission_id", {}),
        ("no-shows", "strike_id", {}),
        ("orders", "order_id", {}),
        ("refunds", "refund_id", {}),
        ("reports", "report_id", {"status": "open"}),
        ("signals", "user_id", {}),
        ("users", "user_id", {}),
        ("webhooks", "id", {}),
    ],
)
def test_pages_of_a_list_join_up(page: str, key: str, params: dict[str, Any]) -> None:
    """Two pages of two rows are the first four rows: nothing is skipped or shown twice."""
    client = _client()
    admin = _user(client, "Pages Admin", "admin")

    def rows(limit: int, offset: int) -> list[Any]:
        got = _get(client, admin, page, limit=limit, offset=offset, **params)
        return [r[key] for r in (got if isinstance(got, list) else got["items"])]

    assert rows(2, 0) + rows(2, 2) == rows(4, 0)
    assert rows(4, 1_000_000) == []


def test_a_page_of_people_keeps_their_roles_and_order() -> None:
    client = _client()
    admin = _user(client, "Pages Admin", "admin")
    people = _get(client, admin, "users", limit=5)
    assert "admin" in people[0]["roles"]  # the newest account: the one just made
    joined = [p["created_at"] for p in people]
    assert joined == sorted(joined, reverse=True)


def test_connections_do_not_compile_queries() -> None:
    """JIT made the reports up to 1.2 s slower (31 Dec 2026)."""
    from sqlalchemy import text

    with _client().app.state.container.identity.session_factory() as s:
        assert s.execute(text("SHOW jit")).scalar_one() == "off"
