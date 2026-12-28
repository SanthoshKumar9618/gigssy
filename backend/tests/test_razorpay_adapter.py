"""Audit 11 Dec 2026, P1 + P6: the Razorpay adapter against Razorpay's real webhook shape.

Razorpay's webhook body has NO top-level ``id``: the event id arrives in the
``X-Razorpay-Event-Id`` header. The old adapter read ``data["id"]`` and would have failed on
every real webhook (the older tests invented an ``id`` field in the body).
"""

from __future__ import annotations

import hashlib
import hmac
import json
import uuid
from typing import Any

from gigssy.modules.payments.domain.models import RazorpayGateway
from gigssy.shared.kernel import Money

SECRET = b"whsec_unit"


def _real_shape(payment_id: str = "pay_A1", amount: int = 2900) -> bytes:
    """What Razorpay actually posts for payment.captured (trimmed)."""
    return json.dumps(
        {
            "entity": "event",
            "account_id": "acc_X",
            "event": "payment.captured",
            "contains": ["payment"],
            "payload": {
                "payment": {
                    "entity": {
                        "id": payment_id,
                        "order_id": "order_A1",
                        "amount": amount,
                        "status": "captured",
                    }
                }
            },
            "created_at": 1765440000,
        }
    ).encode()


def _sign(body: bytes) -> str:
    return hmac.new(SECRET, body, hashlib.sha256).hexdigest()


def test_event_id_comes_from_the_header() -> None:
    gw = RazorpayGateway(client=None, webhook_secret=SECRET)
    body = _real_shape()
    got = gw.parse_webhook(body, _sign(body), event_id="evt_HDR1")
    assert got is not None
    assert (got.event_id, got.gateway_order_id, got.gateway_payment_id, got.amount) == (
        "evt_HDR1",
        "order_A1",
        "pay_A1",
        Money(2900),
    )


def test_without_the_header_the_id_is_stable_per_payment() -> None:
    gw = RazorpayGateway(client=None, webhook_secret=SECRET)
    body = _real_shape()
    first = gw.parse_webhook(body, _sign(body))
    again = gw.parse_webhook(body, _sign(body))
    assert first is not None and again is not None
    assert first.event_id == again.event_id == "payment.captured:pay_A1"


class _Orders:
    def __init__(self) -> None:
        self.sent: dict[str, Any] = {}

    def create(self, data: dict[str, Any]) -> dict[str, Any]:
        self.sent = data
        return {"id": "order_new"}


class _Client:
    def __init__(self) -> None:
        self.order = _Orders()


def test_orders_ask_for_automatic_capture() -> None:
    client = _Client()
    RazorpayGateway(client=client, webhook_secret=SECRET).create_order(
        Money(4900), "rcpt", uuid.uuid4()
    )
    assert client.order.sent["payment_capture"] == 1
    assert client.order.sent["amount"] == 4900
