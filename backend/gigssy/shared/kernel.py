"""Shared kernel: ids, money, geo point, clock, auth context, domain events, errors."""

from __future__ import annotations

import os
import time
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any, Protocol


def new_id() -> uuid.UUID:
    """UUIDv7 (RFC 9562): 48-bit ms timestamp + random. Time-ordered, index friendly."""
    ms = int(time.time() * 1000)
    rand = int.from_bytes(os.urandom(10), "big")
    value = (ms & ((1 << 48) - 1)) << 80
    value |= 0x7 << 76  # version 7
    value |= (rand >> 68 & 0xFFF) << 64  # rand_a (12 bits)
    value |= 0b10 << 62  # RFC 4122 variant
    value |= rand & ((1 << 62) - 1)  # rand_b (62 bits)
    return uuid.UUID(int=value)


@dataclass(frozen=True)
class Money:
    """Integer paise. Never float."""

    paise: int
    currency: str = "INR"

    def __post_init__(self) -> None:
        if self.paise < 0:
            raise ValueError("money cannot be negative")

    @classmethod
    def rupees(cls, r: int) -> Money:
        return cls(r * 100)

    def __add__(self, other: Money) -> Money:
        if self.currency != other.currency:
            raise ValueError(f"currency mismatch: {self.currency} vs {other.currency}")
        return Money(self.paise + other.paise, self.currency)


@dataclass(frozen=True)
class GeoPoint:
    """WGS84 coordinate pair for PostGIS Point(lng, lat)."""

    lat: float
    lng: float

    def __post_init__(self) -> None:
        if not -90.0 <= self.lat <= 90.0:
            raise ValueError("latitude must be between -90 and 90")
        if not -180.0 <= self.lng <= 180.0:
            raise ValueError("longitude must be between -180 and 180")


@dataclass(frozen=True)
class AuthContext:
    """Authenticated caller derived from short-lived JWT."""

    user_id: uuid.UUID
    roles: frozenset[str]
    audience: str = "gigssy-app"


@dataclass(frozen=True)
class CursorPage[T]:
    """Cursor-paginated read response."""

    items: tuple[T, ...]
    next_cursor: str | None = None


class Clock(Protocol):
    def now(self) -> datetime: ...


class SystemClock:
    def now(self) -> datetime:
        return datetime.now(UTC)


@dataclass(frozen=True)
class DomainEvent:
    """Immutable fact. Serialised into ops.outbox in the same transaction."""

    type: str
    aggregate_id: uuid.UUID
    payload: dict[str, Any]
    version: int = 1
    event_id: uuid.UUID = field(default_factory=new_id)
    occurred_at: datetime = field(default_factory=lambda: datetime.now(UTC))


class DomainError(Exception):
    """Business-rule violation. `code` is the stable API error code (doc 3)."""

    code = "DOMAIN_ERROR"
    http_status = 422

    def __init__(self, message: str = "") -> None:
        super().__init__(message or self.code)


class NotFound(DomainError):
    code = "NOT_FOUND"
    http_status = 404


class Conflict(DomainError):
    code = "CONFLICT"
    http_status = 409


class Forbidden(DomainError):
    code = "FORBIDDEN"
    http_status = 403


class Unauthorized(DomainError):
    """Missing, expired or invalid credentials (the app should re-authenticate)."""

    code = "UNAUTHORIZED"
    http_status = 401
