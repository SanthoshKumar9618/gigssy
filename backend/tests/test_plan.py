"""Worker plan end to end on Postgres (owner, 12 Dec 2026).

* A new account has 30 free days; with access, an accepted worker unlocks a contact at once,
  with no payment row and no ledger line. Without access: 402 PLAN_REQUIRED.
* Paying (₹49 + 18% GST = ₹57.82) opens in the last 5 days; days are granted only by the
  signed webhook, stack after what is left, and the ledger books exactly ₹49 + ₹8.82.
* Auto-pay set up during free days books its first charge for when they end; a charged
  webhook adds a month once (a redelivery adds nothing); cancelling keeps paid days.
* A referral that counts gives both people 30 days. Admins change the plan (audited) and can
  switch back to pay-per-unlock. Reminders go out once per access end.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from tests.conftest import _plan_model
from tests.test_refunds import _user
from tests.test_unlocks import (  # noqa: F401  (_price_in_force is an autouse fixture)
    _client,
    _db_ready,
    _gateway,
    _price_in_force,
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


@pytest.fixture(autouse=True)
def _plan_on() -> Iterator[None]:
    before = _plan_model()
    settings = _sql("select * from payments.plan_settings")[0]
    _plan_model("plan")
    _sql(
        "update payments.plan_settings set base_paise = 4900, gst_bps = 1800, period_days = 30, "
        "welcome_days = 30, referral_days = 30"
    )
    yield
    _sql(
        "update payments.plan_settings set unlock_model = $1, base_paise = $2, gst_bps = $3, "
        "period_days = $4, welcome_days = $5, referral_days = $6",
        before or "per_unlock",
        settings["base_paise"],
        settings["gst_bps"],
        settings["period_days"],
        settings["welcome_days"],
        settings["referral_days"],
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


def _accepted(client: Any, worker: dict[str, Any]) -> tuple[str, str]:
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
    app = client.post(
        f"/v1/jobs/{job['job_id']}/applications", json={"note": "Bike"}, headers=worker["auth"]
    ).json()
    assert client.post(
        f"/v1/applications/{app['application_id']}/accept", headers=owner["auth"]
    ).is_success
    return job["job_id"], app["application_id"]


def _unlock(client: Any, worker: dict[str, Any], app_id: str) -> Any:
    return client.post("/v1/unlocks", json={"application_id": app_id}, headers=worker["auth"])


def _buy(client: Any, who: dict[str, Any], key: str | None = None) -> Any:
    headers = {**who["auth"], **({"Idempotency-Key": key} if key else {})}
    return client.post("/v1/plan/orders", headers=headers)


def _ledger(order_id: str) -> dict[str, int]:
    rows = _sql(
        "select account, amount_paise from payments.ledger_entries where order_id = $1",
        uuid.UUID(order_id),
    )
    return {r["account"]: int(r["amount_paise"]) for r in rows}


# ---------------------------------------------------------------- free month + unlocks
def test_new_account_has_a_free_month_and_unlocks_for_free() -> None:
    with _client() as client:
        worker = _user(client, "Worker Nila")
        p = _plan(client, worker)
        assert p["unlock_model"] == "plan" and p["active"] is True and p["in_free_period"] is True
        assert p["days_left"] == 30
        assert (p["base_paise"], p["gst_paise"], p["total_paise"]) == (4900, 882, 5782)
        assert p["can_pay_now"] is False and p["pay_opens_at"] is not None  # no ask in month 1
        meta = client.get("/v1/meta").json()["plan"]
        assert (meta["unlock_model"], meta["total_paise"]) == ("plan", 5782)

        job_id, app_id = _accepted(client, worker)
        r = _unlock(client, worker, app_id)
        assert r.status_code == 201, r.text
        body = r.json()
        assert body["unlocked"] is True and body["gateway"] == "plan"
        assert body["amount_paise"] == 0
        assert _unlock(client, worker, app_id).json()["code"] == "ALREADY_UNLOCKED"
        # no money moved: no payment row, no ledger line
        assert (
            _sql(
                "select count(*) as n from payments.payments where order_id = $1",
                uuid.UUID(body["order_id"]),
            )[0]["n"]
            == 0
        )
        assert _ledger(body["order_id"]) == {}
        client.app.state.container.relay.drain()  # ContactUnlocked -> Jobs reveals the address
        job = client.get(f"/v1/jobs/{job_id}", headers=worker["auth"]).json()
        assert job["address_revealed"] is True


def test_without_access_the_unlock_asks_for_the_plan() -> None:
    with _client() as client:
        worker = _user(client, "Worker Ira")
        _plan(client, worker)
        _ends_in(worker, timedelta(seconds=-1))
        _, app_id = _accepted(client, worker)
        r = _unlock(client, worker, app_id)
        assert r.status_code == 402 and r.json()["code"] == "PLAN_REQUIRED"
        assert _plan(client, worker)["can_pay_now"] is True


# ---------------------------------------------------------------- one-off payment
def test_pay_once_adds_30_days_after_what_is_left_with_exact_gst() -> None:
    with _client() as client:
        worker = _user(client, "Worker Mohan")
        _plan(client, worker)
        early = _buy(client, worker)
        assert early.status_code == 409 and early.json()["code"] == "RENEW_TOO_EARLY"

        _ends_in(worker, timedelta(days=2))
        end_before = _until(worker)
        r = _buy(client, worker, key="plan-key-0001")
        assert r.status_code == 201, r.text
        order = r.json()
        assert (order["amount_paise"], order["tax_paise"], order["period_days"]) == (5782, 882, 30)
        assert _buy(client, worker, key="plan-key-0001").json()["order_id"] == order["order_id"]
        assert _buy(client, worker).json()["order_id"] == order["order_id"]  # resumes it
        assert _plan(client, worker)["pending_order_id"] == order["order_id"]

        # the app's "success" means nothing: only the signed webhook grants days
        status = client.get(f"/v1/plan/orders/{order['order_id']}", headers=worker["auth"])
        assert status.json()["status"] == "created" and status.json()["access_until"] is None
        body, sig = _gateway(client).capture(order["gateway_order_id"], 5782)
        assert _webhook(client, body, sig).json()["status"] == "plan_paid"
        assert _webhook(client, body, sig).json()["status"] == "duplicate"

        assert _until(worker) == end_before + timedelta(days=30)  # stacked, nothing lost
        paid = client.get(f"/v1/plan/orders/{order['order_id']}", headers=worker["auth"]).json()
        assert paid["status"] == "paid" and paid["access_until"] is not None
        assert _ledger(order["order_id"]) == {
            "gateway_clearing": 5782,
            "revenue_subscription": 4900,
            "gst_payable": 882,
        }
        p = _plan(client, worker)
        assert p["in_free_period"] is False and p["can_pay_now"] is False

        other = _user(client, "Not Mohan")
        assert (
            client.get(f"/v1/plan/orders/{order['order_id']}", headers=other["auth"]).status_code
            == 404
        )


def test_after_access_ended_a_payment_starts_from_now() -> None:
    with _client() as client:
        worker = _user(client, "Worker Leela")
        _plan(client, worker)
        _ends_in(worker, timedelta(days=-40))
        order = _buy(client, worker).json()
        body, sig = _gateway(client).capture(order["gateway_order_id"], order["amount_paise"])
        assert _webhook(client, body, sig).json()["status"] == "plan_paid"
        left = _until(worker) - datetime.now(UTC)
        assert timedelta(days=29, hours=23) < left <= timedelta(days=30)


def test_a_wrong_amount_grants_nothing_and_is_refunded() -> None:
    with _client() as client:
        worker = _user(client, "Worker Short")
        _plan(client, worker)
        _ends_in(worker, timedelta(days=1))
        before = _until(worker)
        order = _buy(client, worker).json()
        body, sig = _gateway(client).capture(order["gateway_order_id"], 4900)  # GST missing
        assert _webhook(client, body, sig).json()["status"] == "amount_mismatch"
        assert _until(worker) == before
        refunds = _sql(
            "select r.amount_paise from payments.refunds r join payments.payments p "
            "on p.id = r.payment_id where p.order_id = $1",
            uuid.UUID(order["order_id"]),
        )
        assert [int(r["amount_paise"]) for r in refunds] == [4900]


# ---------------------------------------------------------------- auto-pay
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
        assert mandate["amount_paise"] == 5782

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
            (5782, 882, "paid")
        ]
        assert _ledger(str(orders[0]["id"]))["gst_payable"] == 882

        off = client.delete("/v1/plan/autopay", headers=worker["auth"])
        assert off.status_code == 200 and off.json()["autopay_status"] == "cancelled"
        assert _gateway(client).subscriptions[sub_id]["cancelled"] is True
        assert _until(worker) == free_until + timedelta(days=30)  # paid days stay
        again_off = client.delete("/v1/plan/autopay", headers=worker["auth"])
        assert again_off.json()["code"] == "AUTOPAY_NOT_SET_UP"


# ---------------------------------------------------------------- referral
def test_a_referral_that_counts_gives_both_people_30_days() -> None:
    from gigssy.shared.kernel import DomainEvent

    with _client() as client:
        asha, ravi, chitra = (
            _user(client, "Asha Plan"),
            _user(client, "Ravi Plan"),
            _user(client, "Chitra Plan"),
        )
        code = client.get("/v1/me/referral", headers=asha["auth"]).json()["code"]
        entered = client.post("/v1/me/referral", json={"code": code}, headers=ravi["auth"])
        assert entered.json()["reward"] == "plan_days" and entered.json()["reward_days"] == 30
        a0, r0 = (_plan(client, asha), _plan(client, ravi))
        a_until, r_until = _until(asha), _until(ravi)
        assert a0["active"] and r0["active"]

        event = DomainEvent(
            "GigCompleted",
            uuid.uuid4(),
            {
                "job_id": str(uuid.uuid4()),
                "client_id": chitra["user_id"],
                "freelancer_ids": ravi["user_id"],
            },
        )
        referrals = client.app.state.payments.referrals()
        assert referrals.on_gig_completed(event) == 2
        assert referrals.on_gig_completed(event) == 0  # redelivered: nothing more
        assert _until(asha) == a_until + timedelta(days=30)
        assert _until(ravi) == r_until + timedelta(days=30)
        summary = client.get("/v1/me/referral", headers=asha["auth"]).json()
        assert summary["plan_days_earned"] == 30 and summary["credits_available"] == 0


# ---------------------------------------------------------------- admin
def test_admin_changes_the_plan_and_can_switch_back_to_pay_per_unlock() -> None:
    with _client() as client:
        admin = _user(client, "Plan Admin", "admin")
        reviewer = _user(client, "Plan Reviewer", "reviewer")
        worker = _user(client, "Worker Grant")

        view = client.get("/admin/v1/plan", headers=reviewer["auth"])
        assert view.status_code == 200 and view.json()["total_paise"] == 5782
        denied = client.patch(
            "/admin/v1/plan",
            json={"base_paise": 5900, "reason": "price test"},
            headers=reviewer["auth"],
        )
        assert denied.status_code == 403
        r = client.patch(
            "/admin/v1/plan",
            json={"base_paise": 5900, "reason": "price test"},
            headers=admin["auth"],
        )
        assert r.status_code == 200, r.text
        assert (r.json()["base_paise"], r.json()["gst_paise"], r.json()["total_paise"]) == (
            5900,
            1062,
            6962,
        )
        assert _plan(client, worker)["total_paise"] == 6962
        same = client.patch(
            "/admin/v1/plan",
            json={"base_paise": 5900, "reason": "price test"},
            headers=admin["auth"],
        )
        assert same.status_code == 422 and same.json()["code"] == "INVALID_PLAN_SETTINGS"
        audit = _sql(
            "select data from ops.audit_log where action = 'plan.settings_change' "
            "and actor_id = $1",
            uuid.UUID(admin["user_id"]),
        )
        assert len(audit) == 1

        before = _until(worker)
        g = client.post(
            f"/admin/v1/users/{worker['user_id']}/plan/grant",
            json={"days": 7, "reason": "payment problem"},
            headers=admin["auth"],
        )
        assert g.status_code == 200, g.text
        assert _until(worker) == before + timedelta(days=7)
        assert g.json()["grants"][0]["source"] == "admin"

        off = client.patch(
            "/admin/v1/plan",
            json={"unlock_model": "per_unlock", "reason": "back to fees"},
            headers=admin["auth"],
        )
        assert off.json()["unlock_model"] == "per_unlock"
        _, app_id = _accepted(client, worker)
        order = _unlock(client, worker, app_id).json()
        assert order["unlocked"] is False and order["gateway"] == "fake"  # pay at checkout
        assert _buy(client, worker).json()["code"] == "PLAN_OFF"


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
        assert "plan_ending" in [i["type"] for i in inbox.json()["items"]]
