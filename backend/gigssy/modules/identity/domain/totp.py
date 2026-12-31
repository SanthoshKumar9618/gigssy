"""Codes of an authenticator app: TOTP, RFC 6238 (SHA-1, 6 digits, 30 seconds: what every
authenticator app supports). The standard library is enough; checked with the RFC's own examples."""

from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
from datetime import datetime
from urllib.parse import quote, urlencode

DIGITS = 6
PERIOD = 30
# One window earlier and later: the phone's clock may be a little off, and typing takes time.
DRIFT = 1


def new_key() -> bytes:
    return secrets.token_bytes(20)  # 160 bits, as RFC 4226 asks


def key_text(key: bytes) -> str:
    """The key as people type it into the app (base32, no padding)."""
    return base64.b32encode(key).decode().rstrip("=")


def code_at(key: bytes, step: int) -> str:
    digest = hmac.new(key, step.to_bytes(8, "big"), hashlib.sha1).digest()
    at = digest[-1] & 0x0F
    number = int.from_bytes(digest[at : at + 4], "big") & 0x7FFFFFFF
    return str(number % 10**DIGITS).zfill(DIGITS)


def step_of(now: datetime) -> int:
    return int(now.timestamp()) // PERIOD


def matching_step(key: bytes, code: str, now: datetime, after: int = 0) -> int | None:
    """The window this code belongs to, or None. Only windows later than ``after`` count, so a
    code somebody saw being typed can't be used again."""
    current = step_of(now)
    for step in range(current - DRIFT, current + DRIFT + 1):
        if step > after and hmac.compare_digest(code_at(key, step).encode(), code.encode()):
            return step
    return None


def setup_link(key: bytes, issuer: str, account: str) -> str:
    """What the QR code says; authenticator apps on the same phone open it as a link too."""
    label = quote(f"{issuer}:{account}")
    return f"otpauth://totp/{label}?" + urlencode(
        {"secret": key_text(key), "issuer": issuer, "digits": DIGITS, "period": PERIOD},
        quote_via=quote,
    )
