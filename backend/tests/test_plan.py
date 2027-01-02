"""Worker plans end to end on Postgres (owner, 12 and 24 Dec 2026).

* A new account has 30 free days. Applying needs an active plan (402 PLAN_REQUIRED without);
  the gig's own answer comes first. Once accepted, the contact opens free, plan or not.
* Three plans, GST inside the price: ₹59 / ₹299 / ₹529. They can be bought any time; days are
  granted only by the signed webhook, stack after what is left, and the ledger books the exact
  GST. One unpaid order at a time; a replaced one that is paid after all still gives its days.
* Auto-pay renews the 1-month plan. Admins change prices, GST and free days (audited).
"""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from tests.test_refunds import _user
from tests.test_unlocks import (
    _client,
    _db_ready,
    _gateway,
    _sql,
    _webhook,
)


def _tables_ready() -> bool:
    try:
        return bool(_sql("select to_regclass('payments.plan_access') is not null as ok")[0]["ok"])
    except Exception:
        return False


pytestmark = pytest.mark.skipif(
    not (_db_ready() and _tables_ready()), reason="run `alembic upgrade head` (0016)"
)


LAUNCH = {"month": (30, 5900, 900), "half_year": (182, 29900, 4561), "year": (365, 52900, 8069)}


@pytest.fixture(autouse=True)
def _launch_settings() -> Iterator[None]:
    """Launch prices and free days for these tests; what was there is put back."""
    before = _sql("select * from payments.plan_settings")[0]
    prices = _sql("select code, price_paise from payments.plan_options")

    def put(
        gst: int, welcome: int, referral: int, gstin: str | None, paise: dict[str, int]
    ) -> None:
        _sql(
            "update payments.plan_settings set gst_bps = $1, welcome_days = $2, "
            "referral_days = $3, gstin = $4",
            gst,
            welcome,
            referral,
            gstin,
        )
        for code, price in paise.items():
            _sql("update payments.plan_options set price_paise = $1 where code = $2", price, code)

    put(1800, 30, 30, None, {code: v[1] for code, v in LAUNCH.items()})
    yield
    put(
        before["gst_bps"],
        before["welcome_days"],
        before["referral_days"],
        before["gstin"],
        {x["code"]: x["price_paise"] for x in prices},
    )


def _plan(client: Any, who: dict[str, Any]) -> dict[str, Any]:
    r = client.get("/v1/me/plan", headers=who["auth"])
    assert r.status_code == 200, r.text
    body: dict[str, Any] = r.json()
    return body


def _ends_in(who: dict[str, Any], delta: timedelta) -> None:
    _sql(
        "update payments.plan_access set access_until = now() + $2::interval where user_id = $1",
        uuid.UUID(who["user_id"]),
        delta,
    )


def _until(who: dict[str, Any]) -> datetime:
    row = _sql(
        "select access_until from payments.plan_access where user_id = $1",
        uuid.UUID(who["user_id"]),
    )
    value: datetime = row[0]["access_until"]
    return value


def _gig(client: Any) -> tuple[dict[str, Any], str]:
    owner = _user(client, "Client Kavya")
    start = datetime.now(UTC) + timedelta(days=1)
    job = client.post(
        "/v1/jobs",
        json={
            "category_code": "delivery",
            "title": "Deliver lunch boxes",
            "description": "Twelve tiffins to offices in Koramangala.",
            "pay_amount_paise": 70000,
            "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(hours=3)).isoformat(),
            "lat": -25.5,
            "lng": 60.5,
            "area_label": "Koramangala",
            "address": "#7, 5th Block, Koramangala, Bengaluru 560095",
        },
        headers=owner["auth"],
    ).json()
    return owner, job["job_id"]


def _apply(client: Any, worker: dict[str, Any], job_id: str) -> Any:
    return client.post(
        f"/v1/jobs/{job_id}/applications", json={"note": "Bike"}, headers=worker["auth"]
    )


def _accept(client: Any, owner: dict[str, Any], app_id: str) -> None:
    r = client.post(f"/v1/applications/{app_id}/accept", headers=owner["auth"])
    assert r.is_success, r.text


def _unlock(client: Any, worker: dict[str, Any], app_id: str) -> Any:
    return client.post("/v1/unlocks", json={"application_id": app_id}, headers=worker["auth"])


def _buy(client: Any, who: dict[str, Any], plan: str = "month", key: str | None = None) -> Any:
    headers = {**who["auth"], **({"Idempotency-Key": key} if key else {})}
    return client.post("/v1/plan/orders", json={"plan": plan}, headers=headers)


def _pay(client: Any, order: dict[str, Any], paise: int | None = None) -> str:
    body, sig = _gateway(client).capture(order["gateway_order_id"], paise or order["amount_paise"])
    status: str = _webhook(client, body, sig).json()["status"]
    return status


def _status(order_id: str) -> str:
    row = _sql("select status from payments.orders where id = $1", uuid.UUID(order_id))
    return str(row[0]["status"])


def _ledger(order_id: str) -> dict[str, int]:
    rows = _sql(
        "select account, amount_paise from payments.ledger_entries where order_id = $1",
        uuid.UUID(order_id),
    )
    return {r["account"]: int(r["amount_paise"]) for r in rows}


# ---------------------------------------------------------------- applying
def test_a_new_account_has_a_free_month_and_can_apply() -> None:
    with _client() as client:
        worker = _user(client, "Worker Nila")
        owner, job_id = _gig(client)
        r = _apply(client, worker, job_id)  # before ever opening the plan page
        assert r.status_code == 201, r.text
        p = _plan(client, worker)
        assert p["active"] is True and p["in_free_period"] is True and p["days_left"] == 30
        assert p["can_pay_now"] is True  # paying early is allowed: the days are added
        want = [(code, d, price, gst) for code, (d, price, gst) in LAUNCH.items()]
        for options in (p["options"], client.get("/v1/meta").json()["plan"]["options"]):
            got = [(o["code"], o["period_days"], o["price_paise"], o["gst_paise"]) for o in options]
            assert got == want


def test_as_many_first_applications_at_once_as_the_api_has_threads() -> None:
    """The first application also makes the free-days row: the most connections one request
    needs. On 29 Dec 2026 ten at once used up the pool and all ten got a 500 after 10 s."""
    with _client() as client:
        people = client.app.state.container.sync_engine.pool.size() - 2
        gigs = [_gig(client)[1] for _ in range(people)]
        workers = [_user(client, f"At Once {i}") for i in range(people)]
        with ThreadPoolExecutor(people) as pool:
            answers = list(pool.map(_apply, [client] * people, workers, gigs))
        assert [a.status_code for a in answers] == [201] * people


def test_without_a_plan_applying_is_refused_and_nothing_is_saved() -> None:
    with _client() as client:
        worker = _user(client, "Worker Ira")
        _, job_id = _gig(client)
        _plan(client, worker)
        _ends_in(worker, timedelta(seconds=-1))
        r = _apply(client, worker, job_id)
        assert r.status_code == 402 and r.json()["code"] == "PLAN_REQUIRED"
        mine = uuid.UUID(worker["user_id"])
        assert _sql("select 1 from jobs.applications where freelancer_id = $1", mine) == []
        assert client.get(f"/v1/jobs/{job_id}", headers=worker["auth"]).status_code == 200  # free

        assert _pay(client, _buy(client, worker).json()) == "plan_paid"
        assert _apply(client, worker, job_id).status_code == 201
        client.app.state.container.relay.drain()
        items = client.get("/v1/inbox", headers=worker["auth"]).json()["items"]
        assert [i["type"] for i in items].count("plan_paid") == 1


def test_the_gig_itself_answers_before_the_plan() -> None:
    """Nobody is sent to pay for a gig they couldn't get anyway."""
    with _client() as client:
        worker, winner = _user(client, "Worker Late"), _user(client, "Worker First")
        owner, job_id = _gig(client)
        _plan(client, worker)
        _ends_in(worker, timedelta(seconds=-1))
        app_id = _apply(client, winner, job_id).json()["application_id"]
        _ends_in(winner, timedelta(seconds=-1))
        assert _apply(client, winner, job_id).json()["code"] == "ALREADY_APPLIED"
        _accept(client, owner, app_id)  # one place, now taken
        full = _apply(client, worker, job_id)
        assert full.status_code == 409 and full.json()["code"] in {"SLOTS_FULL", "JOB_NOT_OPEN"}


def test_the_contact_opens_free_even_after_the_plan_ended() -> None:
    with _client() as client:
        worker = _user(client, "Worker Tara")
        owner, job_id = _gig(client)
        app_id = _apply(client, worker, job_id).json()["application_id"]
        _accept(client, owner, app_id)
        _ends_in(worker, timedelta(days=-3))
        r = _unlock(client, worker, app_id)
        assert r.status_code == 201, r.text
        assert r.json()["unlocked"] is True and r.json()["amount_paise"] == 0


# ---------------------------------------------------------------- paying
@pytest.mark.parametrize("plan", ["month", "half_year", "year"])
def test_each_plan_adds_its_days_after_what_is_left_with_exact_gst(plan: str) -> None:
    days, price, gst = LAUNCH[plan]
    with _client() as client:
        worker = _user(client, "Worker Mohan")
        free_until = datetime.fromisoformat(_plan(client, worker)["access_until"])
        key = f"plan-{uuid.uuid4()}"
        r = _buy(client, worker, plan, key)
        assert r.status_code == 201, r.text
        order = r.json()
        assert (order["amount_paise"], order["tax_paise"], order["period_days"]) == (
            price,
            gst,
            days,
        )
        assert _buy(client, worker, plan, key).json()["order_id"] == order["order_id"]
        assert _buy(client, worker, plan).json()["order_id"] == order["order_id"]  # resumes it
        assert _plan(client, worker)["pending_order_id"] == order["order_id"]

        # the app's "success" means nothing: only the signed webhook grants days
        mine = f"/v1/plan/orders/{order['order_id']}"
        waiting = client.get(mine, headers=worker["auth"]).json()
        assert waiting["status"] == "created" and waiting["access_until"] is None
        body, sig = _gateway(client).capture(order["gateway_order_id"], price)
        assert _webhook(client, body, sig).json()["status"] == "plan_paid"
        assert _webhook(client, body, sig).json()["status"] == "duplicate"

        assert _until(worker) == free_until + timedelta(days=days)  # stacked, nothing lost
        paid = client.get(mine, headers=worker["auth"]).json()
        assert paid["status"] == "paid" and paid["access_until"] is not None
        assert _ledger(order["order_id"]) == {
            "gateway_clearing": price,
            "revenue_subscription": price - gst,
            "gst_payable": gst,
        }
        other = _user(client, "Not Mohan")
        assert client.get(mine, headers=other["auth"]).status_code == 404


def test_after_access_ended_a_payment_starts_from_now() -> None:
    with _client() as client:
        worker = _user(client, "Worker Leela")
        _plan(client, worker)
        _ends_in(worker, timedelta(days=-40))
        assert _pay(client, _buy(client, worker).json()) == "plan_paid"
        left = _until(worker) - datetime.now(UTC)
        assert timedelta(days=29, hours=23) < left <= timedelta(days=30)


def test_an_unknown_plan_or_a_key_used_for_another_plan_is_refused() -> None:
    with _client() as client:
        worker = _user(client, "Worker Odd")
        assert _buy(client, worker, "week").status_code == 422
        assert client.post("/v1/plan/orders", headers=worker["auth"]).status_code == 422
        key = f"plan-{uuid.uuid4()}"
        assert _buy(client, worker, "month", key).status_code == 201
        assert _buy(client, worker, "year", key).status_code == 409


@pytest.mark.parametrize("webhook_lost", [False, True])
def test_choosing_another_plan_replaces_the_order_and_loses_no_money(webhook_lost: bool) -> None:
    with _client() as client:
        worker = _user(client, "Worker Changes")
        start = datetime.fromisoformat(_plan(client, worker)["access_until"])
        month = _buy(client, worker, "month").json()
        year = _buy(client, worker, "year").json()
        assert year["order_id"] != month["order_id"] and year["amount_paise"] == 52900
        assert (_status(month["order_id"]), _status(year["order_id"])) == ("expired", "created")

        # The first checkout was still open on the phone, and got paid.
        if webhook_lost:
            _gateway(client).capture(month["gateway_order_id"], 5900)
            _sql(
                "update payments.orders set created_at = now() - interval '20 minutes' "
                "where id = $1",
                uuid.UUID(month["order_id"]),
            )
            client.app.state.payments.reconcile()()
        else:
            assert _pay(client, month) == "plan_paid"
        assert _until(worker) == start + timedelta(days=30)
        assert _pay(client, year) == "plan_paid"
        assert _until(worker) == start + timedelta(days=395)


def test_a_new_price_replaces_the_unpaid_order_at_the_old_one() -> None:
    with _client() as client:
        worker = _user(client, "Worker Waits")
        old = _buy(client, worker).json()
        _sql("update payments.plan_options set price_paise = 6900 where code = 'month'")
        new = _buy(client, worker).json()
        assert (new["amount_paise"], new["tax_paise"]) == (6900, 1053)
        assert _status(old["order_id"]) == "expired"


def test_two_plans_tapped_at_once_never_open_the_wrong_checkout() -> None:
    """The other tap's order lands while ours is with the gateway: say so, don't hand it back."""
    from gigssy.modules.payments.application.plan import PlanChanged

    with _client() as client:
        worker = _user(client, "Worker Fast")
        payments = client.app.state.payments
        gateway, make = _gateway(client), _gateway(client).create_order

        def slow(*args: Any, **kwargs: Any) -> Any:
            gateway.create_order = make
            payments.buy_plan()(uuid.UUID(worker["user_id"]), "year", f"plan-{uuid.uuid4()}")
            return make(*args, **kwargs)

        gateway.create_order = slow
        try:
            with pytest.raises(PlanChanged):
                payments.buy_plan()(uuid.UUID(worker["user_id"]), "month", f"plan-{uuid.uuid4()}")
        finally:
            gateway.create_order = make


def test_a_wrong_amount_grants_nothing_and_is_refunded() -> None:
    with _client() as client:
        worker = _user(client, "Worker Short")
        _plan(client, worker)
        before = _until(worker)
        order = _buy(client, worker).json()
        assert _pay(client, order, 5000) == "amount_mismatch"
        assert _until(worker) == before
        refunds = _sql(
            "select r.amount_paise from payments.refunds r join payments.payments p "
            "on p.id = r.payment_id where p.order_id = $1",
            uuid.UUID(order["order_id"]),
        )
        assert [int(r["amount_paise"]) for r in refunds] == [5000]


# ---------------------------------------------------------------- auto-pay
# ---------------------------------------------------------------- refunds take the days back
def _refund(client: Any, order_id: str, paise: int) -> None:
    """Two admins, then the worker sends it (the test gateway finishes at once)."""
    a1, a2 = _user(client, "Admin One", "admin"), _user(client, "Admin Two", "admin")
    pay = _sql(
        "select id from payments.payments where order_id = $1 order by created_at limit 1",
        uuid.UUID(order_id),
    )[0]["id"]
    body = {"payment_id": str(pay), "amount_paise": paise, "reason": "goodwill", "note": "asked us"}
    made = client.post("/admin/v1/refunds", json=body, headers=a1["auth"])
    assert made.is_success, made.text
    ok = client.post(f"/admin/v1/refunds/{made.json()['refund_id']}/approve", headers=a2["auth"])
    assert ok.is_success, ok.text
    client.app.state.payments.process_refunds()()


def _bought(client: Any, who: dict[str, Any], plan: str = "month") -> dict[str, Any]:
    order: dict[str, Any] = _buy(client, who, plan).json()
    assert _pay(client, order) == "plan_paid"
    return order


def _refund_message(client: Any, who: dict[str, Any]) -> str:
    from tests.test_refunds import _relay

    _relay(client)
    row = _sql(
        "select body from notify.inbox where user_id = $1 and type = 'refund_issued' "
        "order by created_at desc limit 1",
        uuid.UUID(who["user_id"]),
    )
    return str(row[0]["body"])


SLACK = timedelta(minutes=2)


def test_a_full_refund_takes_booked_days_back_and_keeps_the_free_ones() -> None:
    with _client() as client:
        w = _user(client, "Worker Refund")
        free_until = datetime.fromisoformat(_plan(client, w)["access_until"])
        order = _bought(client, w, "year")
        assert _until(w) == free_until + timedelta(days=365)
        _refund(client, order["order_id"], order["amount_paise"])
        assert _status(order["order_id"]) == "refunded"
        assert _until(w) == free_until
        assert _plan(client, w)["in_free_period"] is True  # no paid plan is booked any more
        assert "You can apply to gigs until" in _refund_message(client, w)


def test_days_bought_after_the_refunded_plan_move_forward() -> None:
    with _client() as client:
        w = _user(client, "Worker Two Plans")
        _plan(client, w)
        _ends_in(w, timedelta(hours=-1))  # free days over
        first, second = _bought(client, w), _bought(client, w, "half_year")
        uid = uuid.UUID(w["user_id"])
        # 10 of the first plan's 30 days are used
        _sql(
            "update payments.plan_grants set starts_at = starts_at - interval '10 days', "
            "ends_at = ends_at - interval '10 days' where user_id = $1 and source = 'purchase'",
            uid,
        )
        _sql(
            "update payments.plan_access set access_until = access_until - interval '10 days' "
            "where user_id = $1",
            uid,
        )
        _refund(client, first["order_id"], first["amount_paise"])
        now = datetime.now(UTC)
        assert abs(_until(w) - (now + timedelta(days=182))) < SLACK  # all 182, from today
        kept = _sql(
            "select starts_at, ends_at from payments.plan_grants where order_id = $1",
            uuid.UUID(second["order_id"]),
        )[0]
        assert abs(kept["starts_at"] - now) < SLACK and kept["ends_at"] == _until(w)
        plan = _plan(client, w)
        assert plan["active"] is True and plan["in_free_period"] is False

        _refund(client, second["order_id"], second["amount_paise"])
        assert _plan(client, w)["active"] is False
        assert "Your plan has ended" in _refund_message(client, w)
        _, job_id = _gig(client)
        refused = _apply(client, w, job_id)
        assert (refused.status_code, refused.json()["code"]) == (402, "PLAN_REQUIRED")


def test_a_part_refund_leaves_the_days_until_the_rest_goes_back_too() -> None:
    with _client() as client:
        w = _user(client, "Worker Part")
        free_until = datetime.fromisoformat(_plan(client, w)["access_until"])
        order = _bought(client, w)
        _refund(client, order["order_id"], 1000)
        assert _status(order["order_id"]) == "partially_refunded"
        assert _until(w) == free_until + timedelta(days=30)
        assert "plan" not in _refund_message(client, w)
        _refund(client, order["order_id"], order["amount_paise"] - 1000)
        assert _status(order["order_id"]) == "refunded"
        assert _until(w) == free_until


def test_paid_twice_the_extra_money_goes_back_and_the_days_stay() -> None:
    with _client() as client:
        w = _user(client, "Worker Twice")
        free_until = datetime.fromisoformat(_plan(client, w)["access_until"])
        order = _bought(client, w)
        assert _pay(client, order) == "duplicate_paid"
        client.app.state.payments.process_refunds()()
        assert _status(order["order_id"]) == "paid"
        assert _until(w) == free_until + timedelta(days=30)
        # Refunded in full afterwards, then paid once more: refunded again, no days.
        _refund(client, order["order_id"], order["amount_paise"])
        assert (_status(order["order_id"]), _until(w)) == ("refunded", free_until)
        assert _pay(client, order) == "duplicate_paid"
        client.app.state.payments.process_refunds()()
        assert (_status(order["order_id"]), _until(w)) == ("refunded", free_until)
        cash = _sql(
            "select sum(case when direction = 'D' then amount_paise else -amount_paise end) as net "
            "from payments.ledger_entries where order_id = $1 and account = 'gateway_clearing'",
            uuid.UUID(order["order_id"]),
        )
        assert int(cash[0]["net"]) == 0  # three payments in, three refunds out


def test_autopay_first_charge_waits_for_the_free_days_then_adds_months() -> None:
    with _client() as client:
        worker = _user(client, "Worker Auto")
        free_until = datetime.fromisoformat(_plan(client, worker)["access_until"])
        r = client.post("/v1/plan/autopay", headers=worker["auth"])
        assert r.status_code == 200, r.text
        assert r.json()["autopay_status"] == "pending"
        again = client.post("/v1/plan/autopay", headers=worker["auth"])
        assert again.json()["autopay_status"] == "pending"  # same mandate, no second one

        sub_id = _sql(
            "select autopay_subscription_id from payments.plan_access where user_id = $1",
            uuid.UUID(worker["user_id"]),
        )[0]["autopay_subscription_id"]
        mandate = _gateway(client).subscriptions[sub_id]
        assert mandate["start_at"] == free_until  # nothing charged during the free month
        assert mandate["amount_paise"] == 5900

        body, sig = _gateway(client).subscription_event(sub_id, "active")
        assert _webhook(client, body, sig).json()["status"] == "autopay_active"
        p = _plan(client, worker)
        assert p["autopay_status"] == "active" and p["can_pay_now"] is False
        assert _buy(client, worker).json()["code"] == "AUTOPAY_ACTIVE"

        body, sig = _gateway(client).subscription_event(sub_id, "charged")
        assert _webhook(client, body, sig).json()["status"] == "plan_paid"
        assert _webhook(client, body, sig).json()["status"] == "duplicate"
        assert _until(worker) == free_until + timedelta(days=30)
        orders = _sql(
            "select id, amount_paise, tax_paise, status from payments.orders "
            "where user_id = $1 and kind = 'subscription'",
            uuid.UUID(worker["user_id"]),
        )
        assert [(int(o["amount_paise"]), int(o["tax_paise"]), o["status"]) for o in orders] == [
            (5900, 900, "paid")
        ]
        assert _ledger(str(orders[0]["id"]))["gst_payable"] == 900
        client.app.state.container.relay.drain()
        items = client.get("/v1/inbox", headers=worker["auth"]).json()["items"]
        told = [i["title"] for i in items if i["type"] == "plan_paid"]
        assert told == ["Your plan is renewed"]  # once, though the bank told us twice

        off = client.delete("/v1/plan/autopay", headers=worker["auth"])
        assert off.status_code == 200 and off.json()["autopay_status"] == "cancelled"
        assert _gateway(client).subscriptions[sub_id]["cancelled"] is True
        assert _until(worker) == free_until + timedelta(days=30)  # paid days stay
        again_off = client.delete("/v1/plan/autopay", headers=worker["auth"])
        assert again_off.json()["code"] == "AUTOPAY_NOT_SET_UP"


# ---------------------------------------------------------------- admin
def test_admin_changes_prices_gst_and_free_days() -> None:
    with _client() as client:
        admin = _user(client, "Plan Admin", "admin")
        reviewer = _user(client, "Plan Reviewer", "reviewer")
        worker = _user(client, "Worker Grant")

        def change(who: dict[str, Any], **body: Any) -> Any:
            body.setdefault("reason", "price test")
            return client.patch("/admin/v1/plan", json=body, headers=who["auth"])

        view = client.get("/admin/v1/plan", headers=reviewer["auth"])
        assert view.status_code == 200 and view.json()["options"][0]["price_paise"] == 5900
        assert change(reviewer, month_paise=6900).status_code == 403

        r = change(admin, month_paise=6900, year_paise=52900, gstin="29abcde1234f1z5")
        assert r.status_code == 200, r.text
        assert r.json()["options"][0]["price_paise"] == 6900
        assert r.json()["options"][0]["gst_paise"] == 1053
        assert r.json()["gstin"] == "29ABCDE1234F1Z5"
        assert _plan(client, worker)["options"][0]["price_paise"] == 6900
        same = change(admin, month_paise=6900)
        assert same.status_code == 422 and same.json()["code"] == "INVALID_PLAN_SETTINGS"
        assert change(admin, gstin="29ABCDE1234F1X5").status_code == 422
        assert change(admin, half_year_paise=99).status_code == 422
        assert change(admin, gstin="").json()["gstin"] is None  # removes it
        audit = _sql(
            "select data::text as data from ops.audit_log where action = 'plan.settings_change' "
            "and actor_id = $1 order by created_at",
            uuid.UUID(admin["user_id"]),
        )
        assert len(audit) == 2 and "month_paise" in audit[0]["data"]
        assert "year_paise" not in audit[0]["data"]  # sent, but it was already the price

        before = _until(worker)
        g = client.post(
            f"/admin/v1/users/{worker['user_id']}/plan/grant",
            json={"days": 7, "reason": "payment problem"},
            headers=admin["auth"],
        )
        assert g.status_code == 200, g.text
        assert _until(worker) == before + timedelta(days=7)
        assert g.json()["grants"][0]["source"] == "admin"

        nobody = f"/admin/v1/users/{uuid.uuid4()}/plan"  # was a 500
        assert client.get(nobody, headers=admin["auth"]).status_code == 404
        body = {"days": 7, "reason": "payment problem"}
        missing = client.post(f"{nobody}/grant", json=body, headers=admin["auth"])
        assert (missing.status_code, missing.json()["code"]) == (404, "NOT_FOUND")


# ---------------------------------------------------------------- reminders
def test_reminder_goes_out_once_per_access_end() -> None:
    with _client() as client:
        worker = _user(client, "Worker Remind")
        _plan(client, worker)
        _ends_in(worker, timedelta(days=2))
        reminders = client.app.state.payments.plan_reminders()
        mine = uuid.UUID(worker["user_id"])

        def queued() -> int:
            return int(
                _sql(
                    "select count(*) as n from ops.outbox where event_type = 'PlanEndingSoon' "
                    "and payload->>'user_id' = $1",
                    str(mine),
                )[0]["n"]
            )

        reminders()
        assert queued() == 1
        reminders()
        assert queued() == 1  # same access end: not again
        client.app.state.container.relay.drain()  # PlanEndingSoon -> inbox
        inbox = client.get("/v1/inbox", headers=worker["auth"])
        assert inbox.status_code == 200, inbox.text
        [note] = [i for i in inbox.json()["items"] if i["type"] == "plan_ending"]
        assert "₹59" in str(note) and "applying" in str(note)
