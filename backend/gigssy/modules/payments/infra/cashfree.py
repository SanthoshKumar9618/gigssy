"""Cashfree Payment Gateway adapter (24 Dec 2026), plain HTTP behind the PaymentGateway port.

From Cashfree's public docs (API version 2026-01-01, read 24 Dec 2026):
  POST /orders                          order_amount in RUPEES, customer id + phone required;
                                        answers payment_session_id, which opens the checkout
  GET  /orders/{order_id}               the same session again, to resume a checkout
  GET  /orders/{order_id}/payments      what was paid (reconciliation)
  POST /orders/{order_id}/refunds       refund_id is ours; the answer may still be PENDING
  GET  /orders/{order_id}/refunds/{id}  how that refund ended
  webhooks: x-webhook-signature = base64(HMAC-SHA256(x-webhook-timestamp + raw body, secret)),
            signed with the client secret; there is no separate webhook secret.

``order_id`` everywhere is OUR order id: it is what the webhook and every URL carry.
Cashfree's own ``cf_order_id`` is not stored.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from typing import Any

import httpx

from gigssy.modules.payments.domain.models import (
    CapturedPayment,
    GatewayOrder,
    GatewayRefund,
    GatewayUnavailable,
    InvalidSignature,
    WebhookEvent,
)
from gigssy.shared.kernel import Money
from gigssy.shared.observability import get_logger
from gigssy.shared.resilience import CircuitBreaker, CircuitOpen

logger = get_logger(__name__)

BASE_URLS = {
    "sandbox": "https://sandbox.cashfree.com/pg",
    "production": "https://api.cashfree.com/pg",
}
# refund_status -> what it means for us. A status we don't know counts as pending: we ask again
# instead of telling somebody their money is back.
_REFUND_STATES = {
    "SUCCESS": "processed",
    "PENDING": "pending",
    "PENDING_APPROVAL": "pending",
    "ONHOLD": "pending",
    "CANCELLED": "failed",
    "REJECTED": "failed",
}

PhoneLookup = Callable[[uuid.UUID], str]


@dataclass(frozen=True)
class CashfreePgConfig:
    client_id: str
    client_secret: str
    env: str = "sandbox"  # sandbox | production
    api_version: str = "2026-01-01"


class _VendorDown(Exception):
    """No answer, 429 or 5xx: what the circuit breaker counts (a 4xx is our request's fault)."""


def to_rupees(amount: Money) -> float:
    return float(Decimal(amount.paise) / 100)


def to_paise(rupees: object) -> int:
    """Exact: 57.82 -> 5782. Never through float arithmetic (57.82 * 100 is not 5782)."""
    try:
        paise = Decimal(str(rupees)) * 100
        if paise != paise.to_integral_value():
            raise GatewayUnavailable("cashfree sent an amount with part of a paisa")
    except InvalidOperation as exc:
        raise GatewayUnavailable("cashfree sent an amount that is not a number") from exc
    return int(paise)


def sign_webhook(secret: str, timestamp: str, body: bytes) -> str:
    mac = hmac.new(secret.encode(), timestamp.encode() + body, hashlib.sha256)
    return base64.b64encode(mac.digest()).decode("ascii")


def _phone(e164: str) -> str:
    """Cashfree wants 10 digits for an Indian number; others keep their country code."""
    return e164.removeprefix("+91")


class CashfreeGateway:
    name = "cashfree"

    def __init__(
        self,
        config: CashfreePgConfig,
        phone_of: PhoneLookup,
        http: httpx.Client | None = None,
        breaker: CircuitBreaker | None = None,
    ) -> None:
        if not (config.client_id and config.client_secret):
            raise RuntimeError(
                "PAYMENT_GATEWAY=cashfree needs CASHFREE_PG_CLIENT_ID and CASHFREE_PG_CLIENT_SECRET"
                " (Payment Gateway keys; the Secure ID / KYC keys don't work here)"
            )
        if config.env not in BASE_URLS:
            raise RuntimeError("CASHFREE_PG_ENV must be sandbox or production")
        self._cfg = config
        self._base = BASE_URLS[config.env]
        self._phone_of = phone_of
        self._http = http or httpx.Client(timeout=httpx.Timeout(10.0, connect=3.05))
        self._breaker = breaker or CircuitBreaker("cashfree")

    # ------------------------------------------------------------ HTTP
    def _send(
        self, method: str, path: str, body: dict[str, Any] | None, idempotency_key: str | None
    ) -> httpx.Response:
        headers = {
            "x-client-id": self._cfg.client_id,
            "x-client-secret": self._cfg.client_secret,
            "x-api-version": self._cfg.api_version,
        }
        if idempotency_key:
            headers["x-idempotency-key"] = idempotency_key
        try:
            resp = self._http.request(method, self._base + path, headers=headers, json=body)
        except httpx.HTTPError as exc:
            raise _VendorDown(type(exc).__name__) from exc
        if resp.status_code == 429 or resp.status_code >= 500:
            raise _VendorDown(f"HTTP {resp.status_code}")
        return resp

    def _call(
        self,
        method: str,
        path: str,
        what: str,
        body: dict[str, Any] | None = None,
        idempotency_key: str | None = None,
    ) -> Any:
        """The JSON answer, or None for 404. Everything else is GatewayUnavailable. Messages
        carry the status and Cashfree's error code, never the body (it can hold the phone)."""
        try:
            resp = self._breaker.call(lambda: self._send(method, path, body, idempotency_key))
        except (_VendorDown, CircuitOpen) as exc:
            logger.warning("cashfree_unavailable", extra={"what": what, "error": repr(exc)})
            raise GatewayUnavailable(f"cashfree {what}: {exc!r}") from exc
        if resp.status_code == 404:
            return None
        try:
            data = json.loads(resp.content, parse_float=Decimal)
        except ValueError as exc:
            raise GatewayUnavailable(f"cashfree {what}: the answer is not JSON") from exc
        if resp.status_code >= 400:
            code = data.get("code") if isinstance(data, dict) else None
            logger.error(
                "cashfree_refused",
                extra={"what": what, "http_status": resp.status_code, "code": str(code)},
            )
            raise GatewayUnavailable(f"cashfree {what}: HTTP {resp.status_code} {code}")
        return data

    @staticmethod
    def _object(data: Any, what: str) -> dict[str, Any]:
        if not isinstance(data, dict):
            raise GatewayUnavailable(f"cashfree {what}: unexpected answer")
        return data

    # ------------------------------------------------------------ orders
    def create_order(self, amount: Money, receipt: str, payer: uuid.UUID) -> GatewayOrder:
        data = self._object(
            self._call(
                "POST",
                "/orders",
                "create order",
                {
                    "order_id": receipt,
                    "order_amount": to_rupees(amount),
                    "order_currency": amount.currency,
                    "customer_details": {
                        "customer_id": payer.hex,  # letters and digits only
                        "customer_phone": _phone(self._phone_of(payer)),
                    },
                },
            ),
            "create order",
        )
        session = data.get("payment_session_id")
        if not session:
            raise GatewayUnavailable("cashfree create order: no payment_session_id")
        return GatewayOrder(self.name, receipt, amount, str(session))

    def checkout_session(self, gateway_order_id: str) -> str | None:
        data = self._object(
            self._call("GET", f"/orders/{gateway_order_id}", "read order"), "read order"
        )
        if data.get("order_status") != "ACTIVE":
            return None  # already paid (the webhook is on its way) or closed
        return str(data.get("payment_session_id") or "") or None

    def fetch_capture(self, gateway_order_id: str) -> CapturedPayment | None:
        items = self._call("GET", f"/orders/{gateway_order_id}/payments", "read payments")
        if items is None:
            return None
        if not isinstance(items, list):
            raise GatewayUnavailable("cashfree read payments: unexpected answer")
        for p in items:
            if p.get("payment_status") == "SUCCESS":
                pid = str(p["cf_payment_id"])
                return CapturedPayment(
                    self.name,
                    f"recon:{pid}",
                    gateway_order_id,
                    pid,
                    Money(to_paise(p["payment_amount"])),
                )
        return None

    # ------------------------------------------------------------ webhooks
    def parse_webhook(
        self, body: bytes, signature: str, event_id: str | None = None, timestamp: str = ""
    ) -> WebhookEvent | None:
        expected = sign_webhook(self._cfg.client_secret, timestamp, body)
        # Bytes: compare_digest refuses a str with non-ASCII characters by raising TypeError.
        if not timestamp or not hmac.compare_digest(expected.encode(), signature.encode()):
            raise InvalidSignature()
        data = json.loads(body, parse_float=Decimal)
        if not isinstance(data, dict) or data.get("type") != "PAYMENT_SUCCESS_WEBHOOK":
            return None  # failed / dropped payments, refunds (we ask for those), test events
        order, payment = data["data"]["order"], data["data"]["payment"]
        if payment.get("payment_status") != "SUCCESS":
            return None
        # The body has no event id. One id per payment makes every redelivery a duplicate.
        # cf_payment_id is a string in some API versions and a number in others.
        pid = str(payment["cf_payment_id"])
        return CapturedPayment(
            self.name,
            f"payment.success:{pid}",
            str(order["order_id"]),
            pid,
            Money(to_paise(payment["payment_amount"])),
        )

    # ------------------------------------------------------------ refunds
    def _refund_of(self, data: Any) -> GatewayRefund:
        r = self._object(data, "refund")
        status = str(r.get("refund_status"))
        if status not in _REFUND_STATES:
            logger.error("cashfree_unknown_refund_status", extra={"refund_status": status})
        return GatewayRefund(str(r["cf_refund_id"]), _REFUND_STATES.get(status, "pending"))

    def fetch_refund(self, gateway_order_id: str, receipt: str) -> GatewayRefund | None:
        rid = uuid.UUID(receipt).hex
        data = self._call("GET", f"/orders/{gateway_order_id}/refunds/{rid}", "read refund")
        return None if data is None else self._refund_of(data)

    def refund(
        self, gateway_payment_id: str, amount: Money, receipt: str, gateway_order_id: str
    ) -> GatewayRefund:
        # Ask first: an earlier try may have reached Cashfree although its answer was lost, and
        # the docs don't say what a repeated refund_id does. The idempotency key guards the
        # moment between the two calls.
        existing = self.fetch_refund(gateway_order_id, receipt)
        if existing is not None:
            return existing
        data = self._call(
            "POST",
            f"/orders/{gateway_order_id}/refunds",
            "create refund",
            {"refund_id": uuid.UUID(receipt).hex, "refund_amount": to_rupees(amount)},
            idempotency_key=receipt,
        )
        return self._refund_of(data)
