"""Local fake payment gateway for offline docker-compose development and tests.

It behaves like a real gateway where it matters for safety: webhooks are HMAC-SHA256 signed,
and a bad signature raises ``InvalidSignature``, exactly as Razorpay's does. So the code path
"only a signed webhook grants an unlock" (BR-07) is the same locally as in production.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import uuid
from dataclasses import dataclass, field
from datetime import datetime

from gigssy.modules.payments.domain.models import (
    CapturedPayment,
    GatewayOrder,
    GatewayRefund,
    GatewaySubscription,
    GatewayUnavailable,
    InvalidSignature,
    SubscriptionEvent,
    WebhookEvent,
)
from gigssy.shared.kernel import Money, new_id


@dataclass
class FakePaymentGateway:
    name: str = "fake"
    webhook_secret: bytes = b"whsec_test"
    # Payments "captured" at the fake gateway, by order id (what reconciliation asks for).
    captured: dict[str, CapturedPayment] = field(default_factory=dict)
    # Refunds by receipt (our refund id), like a real gateway's idempotent refund API.
    refunds: dict[str, str] = field(default_factory=dict)
    fail_refunds: bool = False  # tests: simulate the gateway being down
    refund_state: str = "processed"  # tests: 'pending' / 'failed', as Cashfree can answer
    # Auto-pay mandates: subscription id -> (amount, period days, first charge at, cancelled)
    subscriptions: dict[str, dict[str, object]] = field(default_factory=dict)

    def create_order(self, amount: Money, receipt: str, payer: uuid.UUID) -> GatewayOrder:
        return GatewayOrder(self.name, f"order_fake_{new_id().hex[:12]}", amount)

    def sign(self, body: bytes) -> str:
        return hmac.new(self.webhook_secret, body, hashlib.sha256).hexdigest()

    def parse_webhook(
        self, body: bytes, signature: str, event_id: str | None = None, timestamp: str = ""
    ) -> WebhookEvent | None:
        if not hmac.compare_digest(self.sign(body), signature):
            raise InvalidSignature()
        data = json.loads(body)
        if data.get("event") == "subscription":
            payment = None
            if data.get("payment_id"):
                payment = CapturedPayment(
                    self.name,
                    f"charged:{data['payment_id']}",
                    str(data.get("order_id") or ""),
                    data["payment_id"],
                    Money(int(data["amount_paise"])),
                )
            return SubscriptionEvent(
                self.name,
                event_id or data["event_id"],
                data["kind"],
                data["subscription_id"],
                payment,
            )
        if data.get("event") != "payment.captured":
            return None
        return CapturedPayment(
            gateway=self.name,
            event_id=event_id or data["event_id"],
            gateway_order_id=data["order_id"],
            gateway_payment_id=data["payment_id"],
            amount=Money(int(data["amount_paise"])),
        )

    def fetch_capture(self, gateway_order_id: str) -> CapturedPayment | None:
        return self.captured.get(gateway_order_id)

    def refund(
        self, gateway_payment_id: str, amount: Money, receipt: str, gateway_order_id: str
    ) -> GatewayRefund:
        if self.fail_refunds:
            raise GatewayUnavailable("fake gateway: refunds are down")
        if receipt not in self.refunds:  # same receipt again -> the same refund, not a second one
            self.refunds[receipt] = f"rfnd_fake_{new_id().hex[:12]}"
        return GatewayRefund(self.refunds[receipt], self.refund_state)

    def fetch_refund(self, gateway_order_id: str, receipt: str) -> GatewayRefund | None:
        if self.fail_refunds:
            raise GatewayUnavailable("fake gateway: refunds are down")
        ref = self.refunds.get(receipt)
        return GatewayRefund(ref, self.refund_state) if ref else None

    def create_subscription(
        self, amount: Money, period_days: int, start_at: datetime, receipt: str
    ) -> GatewaySubscription:
        sub_id = f"sub_fake_{new_id().hex[:12]}"
        self.subscriptions[sub_id] = {
            "amount_paise": amount.paise,
            "period_days": period_days,
            "start_at": start_at,
            "cancelled": False,
        }
        return GatewaySubscription(sub_id, None)  # no hosted page locally: tests "approve" it

    def cancel_subscription(self, subscription_id: str) -> None:
        if subscription_id not in self.subscriptions:
            raise GatewayUnavailable("fake gateway: no such subscription")
        self.subscriptions[subscription_id]["cancelled"] = True

    def subscription_event(
        self, subscription_id: str, kind: str, amount_paise: int | None = None
    ) -> tuple[bytes, str]:
        """The signed webhook the gateway would send: ``active``, ``charged`` (a month paid;
        ``amount_paise`` defaults to the mandate's amount), ``halted`` or ``cancelled``."""
        data: dict[str, object] = {
            "event": "subscription",
            "event_id": f"evt_fake_{new_id().hex[:12]}",
            "kind": kind,
            "subscription_id": subscription_id,
        }
        if kind == "charged":
            sub = self.subscriptions.get(subscription_id, {})
            data["payment_id"] = f"pay_fake_{new_id().hex[:12]}"
            data["order_id"] = f"order_fake_{new_id().hex[:12]}"
            data["amount_paise"] = amount_paise or sub.get("amount_paise")
        body = json.dumps(data).encode()
        return body, self.sign(body)

    # -- test / dev helpers: what "the customer paid" looks like from the gateway's side
    def capture(self, gateway_order_id: str, amount_paise: int) -> tuple[bytes, str]:
        """Record a capture and return the signed webhook (body, signature) it would send."""
        payment_id = f"pay_fake_{new_id().hex[:12]}"
        self.captured[gateway_order_id] = CapturedPayment(
            self.name, f"recon:{payment_id}", gateway_order_id, payment_id, Money(amount_paise)
        )
        body = json.dumps(
            {
                "event": "payment.captured",
                "event_id": f"evt_fake_{new_id().hex[:12]}",
                "order_id": gateway_order_id,
                "payment_id": payment_id,
                "amount_paise": amount_paise,
            }
        ).encode()
        return body, self.sign(body)
