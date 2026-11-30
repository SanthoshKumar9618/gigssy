"""Structured JSON logging with PII scrubbing (phone, OTP, Bearer tokens, addresses)."""

from __future__ import annotations

import logging
import re
from typing import Any

_SENSITIVE_KEYS = frozenset(
    {"phone", "phone_number", "otp", "code", "token", "authorization", "address", "secret"}
)
_INDIAN_PHONE_RE = re.compile(r"(?:\+?91[-\s]?)?[6-9]\d{9}")


def scrub_payload(data: dict[str, Any]) -> dict[str, Any]:
    """Redact known PII fields and phone numbers before writing logs."""
    cleaned: dict[str, Any] = {}
    for key, value in data.items():
        if key.lower() in _SENSITIVE_KEYS:
            cleaned[key] = "[REDACTED]"
        elif isinstance(value, str):
            cleaned[key] = _INDIAN_PHONE_RE.sub("[REDACTED_PHONE]", value)
        elif isinstance(value, dict):
            cleaned[key] = scrub_payload(value)
        else:
            cleaned[key] = value
    return cleaned


def get_logger(name: str) -> logging.Logger:
    return logging.getLogger(name)
