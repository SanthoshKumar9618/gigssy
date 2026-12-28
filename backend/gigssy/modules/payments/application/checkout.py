"""What the app needs to open the gateway's checkout for an order, new or resumed."""

from __future__ import annotations

from gigssy.modules.payments.domain.models import (
    CheckoutSessionGateway,
    GatewayFactory,
    GatewayOrder,
)


def session_for(
    gateways: GatewayFactory,
    gateway: str,
    gateway_order_id: str,
    status: str,
    fresh: GatewayOrder | None = None,
) -> str | None:
    """Cashfree's checkout opens with a session, not with the order id. A new order brings its
    session along; for a resumed one the gateway is asked again, so it is never stored. This
    can be a network call: use it with no database transaction open."""
    if status != "created":
        return None
    if fresh is not None and fresh.gateway_order_id == gateway_order_id:
        return fresh.checkout_session
    try:
        gw = gateways.get(gateway)
    except KeyError:  # an order from a gateway that has been switched off since
        return None
    return gw.checkout_session(gateway_order_id) if isinstance(gw, CheckoutSessionGateway) else None
