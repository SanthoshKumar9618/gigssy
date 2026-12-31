"""Paid contact orders from before 24 Dec 2026, when a contact cost ₹29 or ₹49.

Nothing in the product makes such an order now, but a late payment on one must still open the
contact or be refunded, and refunds and the Money page must still show them. This writes the
row the old code wrote, with a real order at the app's gateway behind it.
"""

from __future__ import annotations

import asyncio
import uuid
from typing import Any

from gigssy.config import get_settings
from gigssy.shared.kernel import Money

FEE_PAISE = 2900


def _sql(query: str, *args: object) -> Any:
    import asyncpg

    async def run() -> Any:
        dsn = get_settings().database_url.replace("postgresql+asyncpg://", "postgresql://")
        conn = await asyncpg.connect(dsn, timeout=15)
        try:
            return await conn.fetch(query, *args)
        finally:
            await conn.close()

    return asyncio.run(run())


def fee_order(client: Any, worker: dict[str, Any], app_id: str) -> dict[str, Any]:
    """An unpaid ₹29 order for this contact."""
    order_id, payer = uuid.uuid4(), uuid.UUID(worker["user_id"])
    gateway = client.app.state.payments.gateways.get()
    made = gateway.create_order(Money(FEE_PAISE), receipt=str(order_id), payer=payer)
    _sql(
        "insert into payments.orders (id, user_id, kind, application_id, amount_paise, gateway, "
        "gateway_order_id, idempotency_key) values ($1, $2, 'unlock', $3, $4, $5, $6, $7)",
        order_id,
        payer,
        uuid.UUID(app_id),
        FEE_PAISE,
        made.gateway,
        made.gateway_order_id,
        f"old-fee-{order_id}",
    )
    return {
        "order_id": str(order_id),
        "gateway_order_id": made.gateway_order_id,
        "amount_paise": FEE_PAISE,
    }


def pay_old_fee(client: Any, worker: dict[str, Any], app_id: str) -> dict[str, Any]:
    """The same order, paid on the fake gateway. ``webhook`` is what the server answered."""
    order = fee_order(client, worker, app_id)
    gateway = client.app.state.payments.gateways.get("fake")
    body, sig = gateway.capture(order["gateway_order_id"], FEE_PAISE)
    r = client.post("/v1/webhooks/fake", content=body, headers={"X-Razorpay-Signature": sig})
    order["webhook"] = r.json()["status"]
    return order
