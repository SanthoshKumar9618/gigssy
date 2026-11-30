"""Payments application use cases & UnlockChecker implementation."""

from __future__ import annotations

import uuid
from dataclasses import dataclass

from gigssy.modules.payments import UnlockOrderDTO
from gigssy.modules.payments.domain.models import (
    GatewayFactory,
    PaymentsStore,
    PriceContext,
    PricingEngine,
    UnlockOrder,
)
from gigssy.shared.kernel import new_id


@dataclass(frozen=True)
class CreateUnlockOrderCmd:
    application_id: uuid.UUID
    freelancer_id: uuid.UUID
    job_id: uuid.UUID
    category: str
    city: str
    is_pro_subscriber: bool = False


@dataclass
class CreateUnlockOrder:
    store: PaymentsStore
    pricing: PricingEngine
    factory: GatewayFactory

    def __call__(self, cmd: CreateUnlockOrderCmd) -> UnlockOrderDTO:
        amount = self.pricing.quote(
            PriceContext("unlock", cmd.category, cmd.city, is_pro_subscriber=cmd.is_pro_subscriber)
        )
        gw = self.factory.get()
        order_id = new_id()
        gw_order = gw.create_order(amount, receipt=str(order_id))
        order = UnlockOrder(
            id=order_id,
            application_id=cmd.application_id,
            freelancer_id=cmd.freelancer_id,
            job_id=cmd.job_id,
            amount=amount,
            gateway_order_id=gw_order.gateway_order_id,
        )
        self.store.orders_by_gateway_id[gw_order.gateway_order_id] = order
        return UnlockOrderDTO(
            order_id=order.id,
            gateway=gw_order.gateway,
            gateway_order_id=gw_order.gateway_order_id,
            amount_paise=amount.paise,
            currency=amount.currency,
        )


@dataclass
class StoreUnlockChecker:
    store: PaymentsStore

    def is_unlocked(self, application_id: uuid.UUID) -> bool:
        return application_id in self.store.unlocks_by_application
