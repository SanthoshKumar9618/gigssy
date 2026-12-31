"""Cashfree Payment Gateway (24 Dec 2026): the adapter against the shapes in Cashfree's docs
(API 2026-01-01), then the whole path through the API with Cashfree's server simulated.

Never calls the real Cashfree. The payloads follow the public docs; the first run with sandbox
keys still has to confirm them.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import uuid
from collections.abc import Iterator
from dataclasses import replace
from typing import Any

import httpx
import pytest

from gigssy.config import InsecureConfiguration, get_settings
from gigssy.modules.payments.domain.models import (
    AutopayGateway,
    CapturedPayment,
    CheckoutSessionGateway,
    GatewayUnavailable,
    InvalidSignature,
    PendingRefundGateway,
)
from gigssy.modules.payments.infra.cashfree import (
    CashfreeGateway,
    CashfreePgConfig,
    to_paise,
    to_rupees,
)
from gigssy.shared.kernel import Money
from tests import test_refunds as flow
from tests.old_fee import fee_order

SECRET = "cf_test_secret_0123456789"
PAYER = uuid.UUID("0190a000-0000-7000-8000-000000000001")


class FakeCashfree:
    """Cashfree's side: keeps orders and refunds by the ids WE send, as the real one does."""

    def __init__(self) -> None:
        self.orders: dict[str, dict[str, Any]] = {}
        self.payments: dict[str, list[dict[str, Any]]] = {}
        self.refunds: dict[str, dict[str, Any]] = {}
        self.refund_status = "SUCCESS"
        self.requests: list[httpx.Request] = []
        self.fail_with: int | None = None
        self.lose_next_refund_answer = False

    def __call__(self, req: httpx.Request) -> httpx.Response:
        self.requests.append(req)
        if self.fail_with:
            return httpx.Response(
                self.fail_with, json={"message": "no", "code": "request_failed", "type": "x"}
            )
        parts = req.url.path.removeprefix("/pg/orders").strip("/").split("/")
        if req.method == "POST" and parts == [""]:
            body = json.loads(req.content)
            order = {
                "cf_order_id": "2149460581",
                "order_id": body["order_id"],
                "order_amount": body["order_amount"],
                "order_status": "ACTIVE",
                "payment_session_id": f"session_{body['order_id']}",
            }
            self.orders[body["order_id"]] = order
            return httpx.Response(200, json=order)
        if parts[0] not in self.orders:
            return self._missing()
        if len(parts) == 1:
            return httpx.Response(200, json=self.orders[parts[0]])
        if parts[1] == "payments":
            return httpx.Response(200, json=self.payments.get(parts[0], []))
        if req.method == "GET":
            found = self.refunds.get(parts[2])
            return httpx.Response(200, json=found) if found else self._missing()
        body = json.loads(req.content)
        assert body["refund_id"] not in self.refunds, "the same refund was sent twice"
        self.refunds[body["refund_id"]] = {
            "cf_refund_id": f"rf_{body['refund_id'][-8:]}",
            "refund_id": body["refund_id"],
            "refund_amount": body["refund_amount"],
            "refund_status": self.refund_status,
        }
        if self.lose_next_refund_answer:
            self.lose_next_refund_answer = False
            raise httpx.ReadTimeout("lost")
        return httpx.Response(200, json=self.refunds[body["refund_id"]])

    @staticmethod
    def _missing() -> httpx.Response:
        return httpx.Response(404, json={"message": "x", "code": "something_not_found"})

    def pay(self, order_id: str, rupees: str, pid: str) -> tuple[bytes, dict[str, str]]:
        """The customer paid: the signed webhook Cashfree posts."""
        self.orders[order_id]["order_status"] = "PAID"
        self.payments[order_id] = [
            {"cf_payment_id": "1", "payment_status": "FAILED", "payment_amount": float(rupees)},
            {"cf_payment_id": pid, "payment_status": "SUCCESS", "payment_amount": float(rupees)},
        ]
        return success_webhook(order_id, rupees, f'"{pid}"')


def sign(body: bytes, timestamp: str = "1785401067911") -> dict[str, str]:
    """Written out from the docs, not with the adapter's own function."""
    mac = hmac.new(SECRET.encode(), timestamp.encode() + body, hashlib.sha256).digest()
    return {
        "x-webhook-signature": base64.b64encode(mac).decode(),
        "x-webhook-timestamp": timestamp,
    }


def success_webhook(
    order_id: str, rupees: str, pid: str, status: str = "SUCCESS"
) -> tuple[bytes, dict[str, str]]:
    # Text, not json.dumps: the signature covers the exact bytes, "29.00" included.
    body = (
        f'{{"data":{{"order":{{"order_id":"{order_id}","order_amount":{rupees}}},'
        f'"payment":{{"cf_payment_id":{pid},"payment_status":"{status}",'
        f'"payment_amount":{rupees},"payment_currency":"INR"}},'
        '"customer_details":{"customer_phone":"9908734801"}},'
        '"event_time":"2026-12-24T11:16:10+05:30","type":"PAYMENT_SUCCESS_WEBHOOK"}'
    ).encode()
    return body, sign(body)


def _gateway(server: FakeCashfree, phone: str = "+919876543210") -> CashfreeGateway:
    return CashfreeGateway(
        CashfreePgConfig("TEST_id", SECRET),
        lambda _user: phone,
        httpx.Client(transport=httpx.MockTransport(server)),
    )


# ---------------------------------------------------------------- 1: rupees, not paise
@pytest.mark.parametrize(
    ("paise", "rupees"), [(2900, 29.0), (5782, 57.82), (100, 1.0), (1, 0.01), (100_000, 1000.0)]
)
def test_money_is_exact_both_ways(paise: int, rupees: float) -> None:
    assert to_rupees(Money(paise)) == rupees
    assert to_paise(rupees) == paise


def test_every_price_up_to_1000_rupees_survives_the_round_trip() -> None:
    assert all(to_paise(to_rupees(Money(p))) == p for p in range(100_001))


@pytest.mark.parametrize("bad", ["29.001", "abc", None])
def test_an_amount_that_is_not_whole_paise_is_refused(bad: object) -> None:
    with pytest.raises(GatewayUnavailable):
        to_paise(bad)


# ---------------------------------------------------------------- 4, 5: the order
def test_order_carries_our_id_rupees_customer_and_returns_the_session() -> None:
    server = FakeCashfree()
    ours = str(uuid.uuid4())
    order = _gateway(server).create_order(Money(2900), ours, PAYER)
    assert (order.gateway_order_id, order.checkout_session) == (ours, f"session_{ours}")
    req = server.requests[0]
    assert str(req.url) == "https://sandbox.cashfree.com/pg/orders"
    assert req.headers["x-client-id"] == "TEST_id" and req.headers["x-client-secret"] == SECRET
    assert req.headers["x-api-version"] == "2026-01-01"
    assert json.loads(req.content) == {
        "order_id": ours,
        "order_amount": 29.0,
        "order_currency": "INR",
        "customer_details": {"customer_id": PAYER.hex, "customer_phone": "9876543210"},
    }


def test_a_paid_order_has_no_session_to_resume() -> None:
    server = FakeCashfree()
    gw = _gateway(server)
    gw.create_order(Money(2900), "ord_1", PAYER)
    assert gw.checkout_session("ord_1") == "session_ord_1"
    server.orders["ord_1"]["order_status"] = "PAID"
    assert gw.checkout_session("ord_1") is None


def test_errors_never_show_the_phone_or_the_keys(caplog: pytest.LogCaptureFixture) -> None:
    server = FakeCashfree()
    for status in (400, 401, 403, 429, 500):
        server.fail_with = status
        with pytest.raises(GatewayUnavailable) as err:
            _gateway(server).create_order(Money(2900), "ord_1", PAYER)
        for text in (str(err.value), caplog.text):
            assert "9876543210" not in text and SECRET not in text


def test_an_outage_opens_the_breaker_but_refused_requests_do_not() -> None:
    server = FakeCashfree()
    for status, calls in ((400, 8), (500, 5)):
        gw = _gateway(server)
        server.fail_with, server.requests = status, []
        for _ in range(8):
            with pytest.raises(GatewayUnavailable):
                gw.fetch_capture("ord_1")
        assert len(server.requests) == calls


def test_ports_auto_pay_is_not_offered() -> None:
    gw = _gateway(FakeCashfree())
    assert isinstance(gw, CheckoutSessionGateway) and isinstance(gw, PendingRefundGateway)
    assert not isinstance(gw, AutopayGateway)


# ---------------------------------------------------------------- 2, 3: webhooks
@pytest.mark.parametrize("pid", ['"5114918"', "5114918"])  # a string or a number
def test_genuine_webhook_is_read(pid: str) -> None:
    body, h = success_webhook("ord_1", "57.82", pid)
    got = _gateway(FakeCashfree()).parse_webhook(
        body, h["x-webhook-signature"], timestamp=h["x-webhook-timestamp"]
    )
    assert got == CapturedPayment(
        "cashfree", "payment.success:5114918", "ord_1", "5114918", Money(5782)
    )


def test_forged_webhooks_are_refused() -> None:
    gw = _gateway(FakeCashfree())
    body, h = success_webhook("ord_1", "29.00", '"1"')
    good, ts = h["x-webhook-signature"], h["x-webhook-timestamp"]
    for b, s, t in (
        (body.replace(b"29.00", b"1.00"), good, ts),
        (body, good, "1785401067912"),
        (body, good, ""),
        (body, "", ts),
        (body, "\u00e9", ts),
        (body, hmac.new(SECRET.encode(), body, hashlib.sha256).hexdigest(), ts),  # the old way
    ):
        with pytest.raises(InvalidSignature):
            gw.parse_webhook(b, s, timestamp=t)


@pytest.mark.parametrize(
    "body",
    [
        b'{"type":"PAYMENT_FAILED_WEBHOOK","data":{}}',
        b'{"type":"REFUND_STATUS_WEBHOOK","data":{"refund":{}}}',
        b"[]",
        success_webhook("ord_1", "29.00", '"1"', status="PENDING")[0],
    ],
)
def test_other_signed_events_are_ignored(body: bytes) -> None:
    h = sign(body)
    got = _gateway(FakeCashfree()).parse_webhook(
        body, h["x-webhook-signature"], timestamp=h["x-webhook-timestamp"]
    )
    assert got is None


# ---------------------------------------------------------------- reconciliation, 6 + 9: refunds
def test_reconciliation_finds_only_the_successful_payment() -> None:
    server = FakeCashfree()
    gw = _gateway(server)
    assert gw.fetch_capture("never_made") is None
    gw.create_order(Money(5782), "ord_1", PAYER)
    assert gw.fetch_capture("ord_1") is None
    server.pay("ord_1", "57.82", "77")
    got = gw.fetch_capture("ord_1")
    assert got is not None
    assert (got.gateway_payment_id, got.amount) == ("77", Money(5782))


@pytest.mark.parametrize(
    ("status", "state"),
    [
        ("SUCCESS", "processed"),
        ("PENDING", "pending"),
        ("PENDING_APPROVAL", "pending"),
        ("ONHOLD", "pending"),
        ("CANCELLED", "failed"),
        ("REJECTED", "failed"),
        ("SOMETHING_NEW", "pending"),
    ],
)
def test_refund_uses_the_order_and_rupees_and_reads_the_state(status: str, state: str) -> None:
    server = FakeCashfree()
    server.refund_status = status
    gw = _gateway(server)
    gw.create_order(Money(5782), "ord_1", PAYER)
    receipt = str(uuid.uuid4())
    assert gw.refund("77", Money(5782), receipt, "ord_1").state == state
    req = server.requests[-1]
    assert req.url.path == "/pg/orders/ord_1/refunds"
    assert req.headers["x-idempotency-key"] == receipt
    assert json.loads(req.content) == {
        "refund_id": uuid.UUID(receipt).hex,
        "refund_amount": 57.82,
    }


def test_a_refund_whose_answer_was_lost_is_not_sent_twice() -> None:
    server = FakeCashfree()
    gw = _gateway(server)
    gw.create_order(Money(2900), "ord_1", PAYER)
    receipt = str(uuid.uuid4())
    server.lose_next_refund_answer = True
    with pytest.raises(GatewayUnavailable):
        gw.refund("77", Money(2900), receipt, "ord_1")
    assert gw.refund("77", Money(2900), receipt, "ord_1").state == "processed"
    assert sum(r.method == "POST" and "refunds" in r.url.path for r in server.requests) == 1


# ---------------------------------------------------------------- 7: settings
def _production(**changes: Any) -> Any:
    base = replace(
        get_settings(),
        app_env="production",
        jwt_secret="j" * 40,
        phone_pepper="p" * 40,
        pii_key_b64="cHJvZC1rZXktMzItYnl0ZXMtISEhISEhISEhISEhISE=",
        otp_channel="email",
        email_provider="msg91",
        push_provider="fcm",
        staff_second_step=True,
        storage_backend="gcs",
        payment_gateway="cashfree",
        cashfree_pg_client_id="live_id",
        cashfree_pg_client_secret="s" * 40,
        cashfree_pg_env="production",
        cors_origins=("https://admin.gigssy.com",),
        kyc_provider="none",
        redis_url="redis://redis:6379",
    )
    return replace(base, **changes)


def test_server_starts_on_cashfree_without_any_razorpay_key() -> None:
    _production(
        razorpay_key_id="", razorpay_key_secret="", razorpay_webhook_secret=""
    ).assert_safe_for_environment()


@pytest.mark.parametrize(
    ("changes", "name"),
    [
        ({"cashfree_pg_client_id": " "}, "CASHFREE_PG_CLIENT_ID"),
        ({"cashfree_pg_client_secret": "short"}, "CASHFREE_PG_CLIENT_SECRET"),
        ({"cashfree_pg_env": "sandbox"}, "CASHFREE_PG_ENV"),
        ({"payment_gateway": "razorpay", "razorpay_key_id": ""}, "RAZORPAY_KEY_ID"),
        ({"payment_gateway": "fake"}, "PAYMENT_GATEWAY"),
    ],
)
def test_production_refuses_missing_or_sandbox_settings(changes: dict[str, str], name: str) -> None:
    with pytest.raises(InsecureConfiguration, match=name):
        _production(**changes).assert_safe_for_environment()


def test_staging_may_use_the_sandbox() -> None:
    _production(app_env="staging", cashfree_pg_env="sandbox").assert_safe_for_environment()


@pytest.mark.parametrize(
    ("name", "value"),
    [("PAYMENT_GATEWAY", "cashfre"), ("CASHFREE_PG_ENV", "live"), ("AUTOPAY_ENABLED", "yes")],
)
def test_misspelt_settings_stop_the_start(
    monkeypatch: pytest.MonkeyPatch, name: str, value: str
) -> None:
    monkeypatch.setenv(name, value)
    get_settings.cache_clear()
    try:
        with pytest.raises(ValueError, match=name):
            get_settings()
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()


def test_missing_keys_say_which_ones() -> None:
    with pytest.raises(RuntimeError, match="CASHFREE_PG_CLIENT_ID"):
        CashfreeGateway(CashfreePgConfig("", ""), lambda _u: "")


# ---------------------------------------------------------------- the whole path, real wiring
needs_db = pytest.mark.skipif(not flow._db_ready(), reason="no Postgres at migration 0006")


def _empty_refund_queue() -> None:
    """The queue is shared: a refund left by a test on another gateway stops the one behind it."""
    flow._sql("update payments.refunds set status = 'failed' where status = 'approved'")


@pytest.fixture
def cashfree_app() -> Iterator[tuple[Any, FakeCashfree]]:
    from fastapi.testclient import TestClient

    from gigssy.main import create_app

    _empty_refund_queue()
    settings = replace(
        get_settings(),
        app_env="test",
        payment_gateway="cashfree",
        cashfree_pg_client_id="TEST_id",
        cashfree_pg_client_secret=SECRET,
    )
    server = FakeCashfree()
    with TestClient(create_app(settings)) as client:
        state: Any = client.app.state  # type: ignore[attr-defined]
        gw = state.payments.gateways.get()
        assert isinstance(gw, CashfreeGateway)
        gw._http = httpx.Client(transport=httpx.MockTransport(server))
        yield client, server
    _empty_refund_queue()


def _plan_order(client: Any, worker: dict[str, Any]) -> dict[str, Any]:
    r = client.post("/v1/plan/orders", json={"plan": "month"}, headers=worker["auth"])
    assert r.status_code == 201, r.text
    body: dict[str, Any] = r.json()
    return body


def _paid(client: Any, server: FakeCashfree) -> tuple[Any, Any, str, dict[str, Any]]:
    owner, worker, job_id, app_id = flow._accepted(client)
    order = fee_order(client, worker, app_id)
    body, headers = server.pay(order["order_id"], "29.00", uuid.uuid4().hex)
    r = client.post("/v1/webhooks/cashfree", content=body, headers=headers)
    assert r.json() == {"provider": "cashfree", "status": "unlocked"}
    again = client.post("/v1/webhooks/cashfree", content=body, headers=headers)
    assert again.json()["status"] == "duplicate"
    return owner, worker, job_id, order


def _refund_row(order_id: str) -> Any:
    return flow._sql(
        "select r.id, r.status, r.gateway_refund_id, r.attempts, o.status as order_status, "
        "(select count(*) from payments.ledger_entries l where l.order_id = o.id "
        " and l.account = 'refunds') as booked, "
        "(select count(*) from ops.outbox e where e.aggregate_id = r.id "
        " and e.event_type = 'RefundIssued') as told "
        "from payments.refunds r join payments.payments p on p.id = r.payment_id "
        "join payments.orders o on o.id = p.order_id where o.id = $1",
        uuid.UUID(order_id),
    )[0]


@needs_db
def test_order_session_resume_webhook_plan(cashfree_app: tuple[Any, FakeCashfree]) -> None:
    client, server = cashfree_app
    worker = flow._user(client, "Worker Pays")
    before = client.get("/v1/me/plan", headers=worker["auth"]).json()["access_until"]
    first = _plan_order(client, worker)
    assert first["gateway"] == "cashfree" and first["gateway_order_id"] == first["order_id"]
    assert first["payment_session_id"] == f"session_{first['order_id']}"
    sent = json.loads(server.requests[0].content)
    assert sent["order_amount"] == 59.0
    assert len(sent["customer_details"]["customer_phone"]) == 10

    resumed = _plan_order(client, worker)  # the app was closed: same order, session again
    assert resumed == first and len(server.orders) == 1

    body, headers = server.pay(first["order_id"], "59.00", uuid.uuid4().hex)
    bad = client.post(
        "/v1/webhooks/cashfree", content=body, headers={**headers, "x-webhook-timestamp": "1"}
    )
    assert bad.status_code == 400
    ok = client.post("/v1/webhooks/cashfree", content=body, headers=headers)
    assert ok.json()["status"] == "plan_paid"
    now = client.get(f"/v1/plan/orders/{first['order_id']}", headers=worker["auth"]).json()
    assert now["status"] == "paid" and now["access_until"] > before
    assert now["payment_session_id"] is None


@needs_db
def test_a_different_amount_never_adds_days(cashfree_app: tuple[Any, FakeCashfree]) -> None:
    client, server = cashfree_app
    order = _plan_order(client, flow._user(client, "Worker Short"))
    body, headers = server.pay(order["order_id"], "5.90", uuid.uuid4().hex)
    r = client.post("/v1/webhooks/cashfree", content=body, headers=headers)
    assert r.json()["status"] == "amount_mismatch"


@needs_db
def test_pending_refund_is_booked_only_when_cashfree_finishes_it(
    cashfree_app: tuple[Any, FakeCashfree],
) -> None:
    client, server = cashfree_app
    payments = client.app.state.payments
    owner, _, job_id, order = _paid(client, server)
    flow._relay(client)
    client.post(f"/v1/jobs/{job_id}/cancel", json={"reason": "rain"}, headers=owner["auth"])
    flow._relay(client)

    server.refund_status = "PENDING"
    assert payments.process_refunds()().get("pending") == 1
    row = _refund_row(order["order_id"])
    assert (row["status"], row["order_status"], row["booked"], row["told"]) == (
        "approved",
        "paid",
        0,
        0,
    )
    assert row["gateway_refund_id"]
    payments.process_refunds()()  # not sent again (the fake server fails on a second send)
    payments.check_pending_refunds()()
    assert _refund_row(order["order_id"])["status"] == "approved"

    server.refunds[row["id"].hex]["refund_status"] = "SUCCESS"
    assert payments.check_pending_refunds()().get("processed") == 1
    payments.check_pending_refunds()()  # once only
    row = _refund_row(order["order_id"])
    assert (row["status"], row["order_status"], row["booked"], row["told"]) == (
        "processed",
        "refunded",
        1,
        1,
    )


@needs_db
def test_cancelled_refund_goes_to_the_admins_and_can_be_requested_again(
    cashfree_app: tuple[Any, FakeCashfree],
) -> None:
    client, server = cashfree_app
    payments = client.app.state.payments
    admin = flow._user(client, "Admin Anu", "admin")
    owner, _, job_id, order = _paid(client, server)
    flow._relay(client)
    client.post(f"/v1/jobs/{job_id}/cancel", json={"reason": "rain"}, headers=owner["auth"])
    flow._relay(client)
    server.refund_status = "PENDING"
    payments.process_refunds()()
    row = _refund_row(order["order_id"])
    server.refunds[row["id"].hex]["refund_status"] = "CANCELLED"
    payments.check_pending_refunds()()
    row = _refund_row(order["order_id"])
    assert (row["status"], row["booked"], row["told"]) == ("failed", 0, 0)

    retry = client.post(f"/admin/v1/refunds/{row['id']}/retry", headers=admin["auth"])
    assert retry.status_code == 409 and "request a new one" in retry.text
    fresh = client.post(
        "/admin/v1/refunds",
        json={
            "payment_id": str(flow._payment_id(order["order_id"])),
            "amount_paise": 2900,
            "reason": "client_cancelled",
            "note": "Cashfree cancelled the first one",
        },
        headers=admin["auth"],
    )
    assert fresh.status_code == 201


@needs_db
def test_auto_pay_is_refused_and_not_offered(cashfree_app: tuple[Any, FakeCashfree]) -> None:
    client, _ = cashfree_app
    worker = flow._user(client, "Worker Bala")
    assert client.get("/v1/me/plan", headers=worker["auth"]).json()["autopay_available"] is False


@needs_db
def test_auto_pay_switch_off_hides_it_on_any_gateway() -> None:
    from fastapi.testclient import TestClient

    from gigssy.main import create_app

    for on in (False, True):
        settings = replace(get_settings(), app_env="test", autopay_enabled=on)
        with TestClient(create_app(settings)) as client:
            worker = flow._user(client, "Worker Bala")
            plan = client.get("/v1/me/plan", headers=worker["auth"]).json()
            assert plan["autopay_available"] is on
            if not on:
                r = client.post("/v1/plan/autopay", headers=worker["auth"])
                assert (r.status_code, r.json()["code"]) == (503, "AUTOPAY_UNAVAILABLE")


@needs_db
def test_orders_of_a_switched_off_gateway_expire_instead_of_blocking(
    cashfree_app: tuple[Any, FakeCashfree],
) -> None:
    client, _ = cashfree_app
    _, worker, _, app_id = flow._accepted(client)
    order = _plan_order(client, worker)
    flow._sql(
        "update payments.orders set gateway = 'razorpay', "
        "created_at = now() - interval '25 hours' where id = $1",
        uuid.UUID(order["order_id"]),
    )
    client.app.state.payments.reconcile()()
    fresh = _plan_order(client, worker)
    assert fresh["order_id"] != order["order_id"] and fresh["gateway"] == "cashfree"
