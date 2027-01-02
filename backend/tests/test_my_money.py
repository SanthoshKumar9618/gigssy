"""Redesign 6.6: the Money page. Gig pay a worker earned, and what they paid Gigssy.

* Earnings are finished gigs only, by month in India; "received" is the worker's own tick.
* Payments are real money only; a refund shows once decided; nobody sees another's payment.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from gigssy.shared.months import month, month_of
from tests.gig_time import begin
from tests.old_fee import pay_old_fee
from tests.test_disputes import _staff
from tests.test_ratings_noshows import (  # noqa: F401
    _client,
    _hire_and_unlock,
    _job,
    _relay,
    _sql,
    _user,
    pytestmark,
)


# ---------------------------------------------------------------- months, no database
def test_months_are_months_in_india() -> None:
    new_year = datetime(2026, 12, 31, 18, 30, tzinfo=UTC)  # midnight in India
    assert month_of(new_year) == "2027-01"
    assert month_of(new_year - timedelta(seconds=1)) == "2026-12"
    december = month("2026-12", new_year)
    assert (december.end, december.label) == (new_year, "2026-12")
    assert month(None, new_year).start == new_year
    assert month("2026-11", new_year).end == december.start


# ---------------------------------------------------------------- helpers
def _earnings(client: Any, who: dict[str, Any], label: str | None = None) -> dict[str, Any]:
    r = client.get("/v1/me/earnings", params={"month": label} if label else {}, headers=who["auth"])
    assert r.status_code == 200, r.text
    body: dict[str, Any] = r.json()
    return body


def _money(client: Any, who: dict[str, Any], label: str | None = None) -> dict[str, Any]:
    r = client.get("/v1/me/payments", params={"month": label} if label else {}, headers=who["auth"])
    assert r.status_code == 200, r.text
    body: dict[str, Any] = r.json()
    return body


def _received(app: str) -> str:
    return f"/v1/me/earnings/{app}/received"


def _paid_unlock(client: Any) -> tuple[dict[str, Any], dict[str, Any], str, str]:
    owner, worker = _user(client, "Kavya Client"), _user(client, "Arun")
    job = _job(client, owner)
    app = client.post(f"/v1/jobs/{job}/applications", json={}, headers=worker["auth"]).json()
    client.post(f"/v1/applications/{app['application_id']}/accept", headers=owner["auth"])
    assert pay_old_fee(client, worker, app["application_id"])["webhook"] == "unlocked"
    _relay(client)
    return owner, worker, job, app["application_id"]


# ---------------------------------------------------------------- earnings
def test_a_finished_gig_is_earned_then_ticked_as_received() -> None:
    with _client() as client:
        owner, worker, job, app = _paid_unlock(client)
        assert _earnings(client, worker)["items"] == []
        early = client.put(_received(app), headers=worker["auth"])
        assert (early.status_code, early.json()["code"]) == (409, "GIG_NOT_FINISHED")

        begin(job)
        assert client.post(f"/v1/jobs/{job}/complete", headers=owner["auth"]).is_success
        mine = _earnings(client, worker)
        [gig] = mine["items"]
        assert (gig["application_id"], gig["pay_paise"], gig["received_at"]) == (app, 50000, None)
        assert gig["client_name"] == "Kavya Client"
        assert (mine["earned_paise"], mine["received_paise"], mine["to_collect_paise"]) == (
            50000,
            0,
            50000,
        )
        assert mine["first_month"] == mine["month"] == month_of(datetime.now(UTC))
        assert _earnings(client, owner)["items"] == []  # the client earned nothing

        assert client.put(_received(app), headers=worker["auth"]).status_code == 204
        first = _earnings(client, worker)["items"][0]["received_at"]
        assert client.put(_received(app), headers=worker["auth"]).status_code == 204
        after = _earnings(client, worker)
        assert first and after["items"][0]["received_at"] == first  # the first time is kept
        assert (after["received_paise"], after["to_collect_paise"]) == (50000, 0)

        assert client.delete(_received(app), headers=worker["auth"]).status_code == 204
        assert _earnings(client, worker)["to_collect_paise"] == 50000


def test_only_the_worker_can_tick_their_pay() -> None:
    with _client() as client:
        owner, _, job, app = _paid_unlock(client)
        begin(job)
        client.post(f"/v1/jobs/{job}/complete", headers=owner["auth"])
        assert client.put(_received(app), headers=owner["auth"]).status_code == 404
        assert client.put(_received(str(uuid.uuid4())), headers=owner["auth"]).status_code == 404
        assert client.put(_received(app)).status_code == 401


def test_hourly_pay_counts_all_hours_and_old_months_stay_to_collect() -> None:
    with _client() as client:
        owner, worker, job, _ = _paid_unlock(client)
        begin(job)
        client.post(f"/v1/jobs/{job}/complete", headers=owner["auth"])
        _sql(
            "update jobs.jobs set pay_unit = 'hour', pay_amount_paise = 15000, "
            "completed_at = '2026-03-31 18:29:59+00' where id = $1",
            uuid.UUID(job),
        )
        now = _earnings(client, worker)
        assert (now["items"], now["to_collect_before_paise"]) == ([], 30000)  # 2 h x 150
        assert now["first_month"] == "2026-03"  # 23:59:59 on the 31st in India
        march = _earnings(client, worker, "2026-03")
        assert (march["earned_paise"], march["to_collect_before_paise"]) == (30000, 0)
        for wrong in ("2026-13", "march", "1999-01"):
            r = client.get("/v1/me/earnings", params={"month": wrong}, headers=worker["auth"])
            assert r.status_code == 422


# ---------------------------------------------------------------- fees and refunds
def test_a_payment_and_its_refund() -> None:
    with _client() as client:
        owner, worker, job, _ = _paid_unlock(client)
        paid = _money(client, worker)
        [line] = paid["items"]
        assert (line["kind"], line["status"], line["amount_paise"]) == ("unlock", "paid", 2900)
        assert line["gig_title"] == "Move boxes to the van" and paid["fees_paise"] == 2900
        assert _money(client, worker, "2026-01")["items"] == []
        one = f"/v1/me/payments/{line['payment_id']}"
        detail = client.get(one, headers=worker["auth"]).json()
        assert (detail["job_id"], detail["refunds"]) == (job, [])
        assert detail["reference"]
        assert client.get(one, headers=owner["auth"]).status_code == 404
        assert detail["tax_paise"] == 442  # 18 % inside 29 rupees, as the ledger booked it
        booked = _sql(
            "select e.amount_paise from payments.ledger_entries e join payments.payments p "
            "on p.order_id = e.order_id where p.id = $1 and e.account = 'gst_payable'",
            uuid.UUID(line["payment_id"]),
        )
        assert [b["amount_paise"] for b in booked] == [442]
        assert _money(client, owner)["items"] == []

        client.post(f"/v1/jobs/{job}/cancel", json={}, headers=owner["auth"])
        _relay(client)
        moving = _money(client, worker)
        assert {i["status"] for i in moving["items"]} == {"paid", "on_the_way"}
        assert moving["fees_paise"] == 0
        client.app.state.payments.process_refunds()()
        back = next(i for i in _money(client, worker)["items"] if i["refund_id"])
        assert (back["status"], back["reason"]) == ("refunded", "client_cancelled")
        [refund] = client.get(one, headers=worker["auth"]).json()["refunds"]
        assert refund["status"] == "refunded" and refund["refunded_at"]


def test_staff_open_the_same_receipt_with_the_payers_name() -> None:
    with _client() as client:
        _, worker, _, _ = _paid_unlock(client)
        [line] = _money(client, worker)["items"]
        mine = client.get(f"/v1/me/payments/{line['payment_id']}", headers=worker["auth"]).json()
        url = f"/admin/v1/payments/{line['payment_id']}/receipt"
        r = client.get(url, headers=_staff(client, "reviewer")["auth"])
        assert r.status_code == 200, r.text
        assert r.json() == {**mine, "user_id": worker["user_id"], "user_name": "Arun"}
        assert client.get(url, headers=worker["auth"]).status_code == 403
        none = f"/admin/v1/payments/{uuid.uuid4()}/receipt"
        assert client.get(none, headers=_staff(client)["auth"]).status_code == 404


def test_refunds_not_decided_or_rejected_are_not_promised() -> None:
    with _client() as client:
        _, worker, _, _ = _paid_unlock(client)
        [line] = _money(client, worker)["items"]
        _sql(
            "insert into payments.refunds (id, payment_id, amount_paise, reason, status, "
            "requested_by) values ($1, $2, 1000, 'goodwill', 'requested', $3)",
            uuid.uuid4(),
            uuid.UUID(line["payment_id"]),
            uuid.UUID(worker["user_id"]),
        )
        for status, shown, fees in (
            ("requested", None, 2900),
            ("rejected", None, 2900),
            ("failed", "delayed", 1900),
        ):
            _sql(
                "update payments.refunds set status = $1 where payment_id = $2",
                status,
                uuid.UUID(line["payment_id"]),
            )
            now = _money(client, worker)
            assert [i["status"] for i in now["items"] if i["refund_id"]] == (
                [shown] if shown else []
            )
            assert now["fees_paise"] == fees


def test_a_free_contact_is_not_a_payment_and_a_plan_shows_its_gst() -> None:
    with _client() as client:
        owner, worker = _user(client, "Kavya Client"), _user(client, "Arun")
        _hire_and_unlock(client, owner, worker, _job(client, owner))
        assert _money(client, worker) == {
            "month": month_of(datetime.now(UTC)),
            "first_month": None,
            "items": [],
            "fees_paise": 0,
        }
        order = client.post("/v1/plan/orders", json={"plan": "year"}, headers=worker["auth"]).json()
        gw = client.app.state.payments.gateways.get("fake")
        body, sig = gw.capture(order["gateway_order_id"], order["amount_paise"])
        client.post("/v1/webhooks/fake", content=body, headers={"X-Razorpay-Signature": sig})
        [line] = _money(client, worker)["items"]
        before = _sql("select gstin from payments.plan_settings")[0]["gstin"]
        _sql("update payments.plan_settings set gstin = '29ABCDE1234F1Z5'")
        try:
            one = f"/v1/me/payments/{line['payment_id']}"
            receipt = client.get(one, headers=worker["auth"]).json()
        finally:
            _sql("update payments.plan_settings set gstin = $1", before)
        assert (receipt["amount_paise"], receipt["tax_paise"]) == (52900, 8069)
        assert receipt["gstin"] == "29ABCDE1234F1Z5"
