"""Local fake payment gateway for offline docker-compose development."""

from __future__ import annotations

import json
from dataclasses import dataclass

from gigssy.modules.payments.domain.models import CapturedPayment, GatewayOrder
from gigssy.shared.kernel import Money, new_id


@dataclass
class FakePaymentGateway:
    name: str = "fake"

    def create_order(self, amount: Money, receipt: str) -> GatewayOrder:
        return GatewayOrder(self.name, f"order_fake_{new_id().hex[:12]}", amount)

    def parse_webhook(self, body: bytes, signature: str) -> CapturedPayment | None:
        data = json.loads(body)
        return CapturedPayment(
            gateway=self.name,
            event_id=data["event_id"],
            gateway_order_id=data["order_id"],
            gateway_payment_id=data["payment_id"],
            amount=Money(int(data["amount_paise"])),
        )
