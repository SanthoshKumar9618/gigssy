"""Local fake payment gateway for offline docker-compose development and tests.

It behaves like a real gateway where it matters for safety: webhooks are HMAC-SHA256 signed,
and a bad signature raises ``InvalidSignature``, exactly as Razorpay's does. So the code path
"only a signed webhook grants an unlock" (BR-07) is the same locally as in production.
"""

from __future__ import annotations

import hashlib
import hmac
import json
from dataclasses import dataclass, field

from gigssy.modules.payments.domain.models import (
    CapturedPayment,
    GatewayOrder,
    GatewayUnavailable,
    InvalidSignature,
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

    def create_order(self, amount: Money, receipt: str) -> GatewayOrder:
        return GatewayOrder(self.name, f"order_fake_{new_id().hex[:12]}", amount)

    def sign(self, body: bytes) -> str:
        return hmac.new(self.webhook_secret, body, hashlib.sha256).hexdigest()

    def parse_webhook(
        self, body: bytes, signature: str, event_id: str | None = None
    ) -> CapturedPayment | None:
        if not hmac.compare_digest(self.sign(body), signature):
            raise InvalidSignature()
        data = json.loads(body)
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

    def refund(self, gateway_payment_id: str, amount: Money, receipt: str) -> str:
        if self.fail_refunds:
            raise GatewayUnavailable("fake gateway: refunds are down")
        if receipt not in self.refunds:  # same receipt again -> the same refund, not a second one
            self.refunds[receipt] = f"rfnd_fake_{new_id().hex[:12]}"
        return self.refunds[receipt]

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
