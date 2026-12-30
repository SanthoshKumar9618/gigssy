"""TEMPORARY (29 Dec 2026): which public IP do our calls to other companies come from?

MSG91 and Cashfree only answer servers whose IP is on their allowed list. On Railway that IP is
not shown anywhere, so we ask a public "what is my IP" service from inside the server. Nothing
about us is sent. Delete with ``api/diagnostics_router.py`` once the IPs are allowed."""

from __future__ import annotations

import ipaddress

import httpx

from gigssy.shared.kernel import DomainError
from gigssy.shared.observability import get_logger

logger = get_logger(__name__)

IP_ECHO_URL = "https://api.ipify.org"  # IPv4 only, like our MSG91 email sender
TIMEOUT_SECONDS = 10


class OutboundIpUnavailable(DomainError):
    code = "OUTBOUND_IP_UNAVAILABLE"
    http_status = 503


async def read_outbound_ip(transport: httpx.AsyncBaseTransport | None = None) -> str:
    """The address the outside world sees. ``transport`` is for tests."""
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT_SECONDS, transport=transport) as client:
            answer = await client.get(IP_ECHO_URL)
            answer.raise_for_status()
            ip = str(ipaddress.ip_address(answer.text.strip()))
    except (httpx.HTTPError, ValueError) as exc:  # timeout, refused, 4xx/5xx, not an IP
        logger.warning("outbound_ip_unavailable", extra={"reason": type(exc).__name__})
        raise OutboundIpUnavailable("could not read the outbound IP; try again shortly") from exc
    logger.info("outbound_ip", extra={"outbound_ip": ip})
    return ip
