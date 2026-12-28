"""General rate limits shared by every API copy (S7, finding D11).

One phone or bot could call the feed or search without end. Each request is counted per
signed-in user (or per IP address when nobody is signed in) in Redis, so all API copies see
the same count. Over the limit -> ``429 RATE_LIMITED`` with ``Retry-After``.

Fixed window: the first request starts a window (``INCR`` + ``EXPIRE`` in one Lua call, so
two copies can't both start it); Redis' own clock ends it, so the API copies' clocks never
matter. A burst can reach twice the limit across a window edge; for "stop a runaway
client" that is fine (a sliding window costs more per request).

**Redis down = requests pass.** A limiter must never take the API down with it: after an
error it is skipped for ``PAUSE_SECONDS``, logged once. The one-time-code and login limits
stay in Postgres (identity module) and keep working without Redis.

Signed-in users are counted per user, never per IP: Indian mobile networks put thousands of
phones behind one address (carrier NAT). Per-IP limits apply only to callers without a token
and are set high for that reason.
"""

from __future__ import annotations

import math
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Protocol

from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from gigssy.shared.auth import client_ip
from gigssy.shared.observability import get_logger

logger = get_logger(__name__)

PAUSE_SECONDS = 30.0  # after a Redis error, don't try again for this long


@dataclass(frozen=True)
class Rule:
    name: str
    limit: int  # requests per window
    window: int = 60  # seconds


# Per minute. A real person in the app stays far below these; a loop or a scraper does not.
READ = Rule("read", 120)  # signed in, GET
FEED = Rule("feed", 60)  # signed in, the job feed and search (the costly map query)
ADDRESS_SEARCH = Rule("address_search", 40)  # signed in; every call costs provider credits
ADDRESS_LOOKUP = Rule("address_lookup", 20)  # signed in; same
ROUTES = Rule("routes", 10)  # signed in; each one costs a provider credit
MAP_AREAS = Rule("map_areas", 60)  # signed in; one call per stop of the map
WRITE = Rule("write", 30)  # signed in, POST / PUT / PATCH / DELETE
STAFF = Rule("staff", 300)  # admin console: tables load many rows at once
SIGN_IN = Rule("sign_in", 60)  # per IP: sign-up, password and code endpoints
ANON = Rule("anon", 600)  # per IP, anything else without a token (carrier NAT: keep high)

# Never limited: health checks (Railway would restart us), signed gateway webhooks (a
# payment provider that gets 429 retries later, and the unlock waits), CORS preflights.
EXEMPT_PREFIXES = ("/healthz", "/readyz", "/v1/webhooks/", "/v1/kyc/webhooks/")
# Token housekeeping: refresh and logout carry the refresh token, not an access token.
TOKEN_PATHS = frozenset({"/v1/auth/refresh", "/v1/auth/logout", "/v1/auth/logout-all"})
WRITES = frozenset({"POST", "PUT", "PATCH", "DELETE"})


def pick_rule(method: str, path: str, signed_in: bool) -> Rule | None:
    """Which limit applies; None = not limited."""
    if method == "OPTIONS" or path.startswith(EXEMPT_PREFIXES):
        return None
    if path.startswith("/v1/auth/") and path not in TOKEN_PATHS:
        return SIGN_IN
    if not signed_in:
        return ANON
    if path.startswith("/admin/"):
        return STAFF
    if path == "/v1/maps/routes":
        return ROUTES
    if method in WRITES:
        return WRITE
    if path == "/v1/jobs":
        return FEED
    if path == "/v1/geocoding/autocomplete":
        return ADDRESS_SEARCH
    if path == "/v1/geocoding/reverse":
        return ADDRESS_LOOKUP
    if path == "/v1/maps/clusters":
        return MAP_AREAS
    return READ


class Counter(Protocol):
    async def hit(self, key: str, window: int) -> tuple[int, int]:
        """Count one request; returns (count in this window, seconds until it ends)."""
        ...

    async def close(self) -> None: ...


# INCR and, for the first hit, EXPIRE, in one step; TTL tells the caller when to come back.
_HIT_LUA = """
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then redis.call('EXPIRE', KEYS[1], ARGV[1]); ttl = tonumber(ARGV[1]) end
return {n, ttl}
"""


class RedisCounter:
    """Short timeouts: a slow Redis must cost a request milliseconds, not seconds."""

    def __init__(self, url: str, client: Any = None) -> None:
        if client is None:
            import redis.asyncio as aioredis

            client = aioredis.from_url(
                url,
                socket_timeout=0.25,
                socket_connect_timeout=0.25,
                health_check_interval=30,
            )
        self._client = client
        self._hit = client.register_script(_HIT_LUA)

    async def hit(self, key: str, window: int) -> tuple[int, int]:
        count, ttl = await self._hit(keys=[key], args=[window])
        return int(count), int(ttl)

    async def close(self) -> None:
        await self._client.aclose()


class MemoryCounter:
    """One process only (tests, or a single local API). Not for servers: each API copy
    would count on its own, which is exactly what S7 fixes."""

    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock = clock
        self._windows: dict[str, tuple[int, float]] = {}

    async def hit(self, key: str, window: int) -> tuple[int, int]:
        now = self._clock()
        count, ends = self._windows.get(key, (0, 0.0))
        if now >= ends:
            count, ends = 0, now + window
        count += 1
        self._windows[key] = (count, ends)
        return count, max(1, math.ceil(ends - now))

    async def close(self) -> None:
        self._windows.clear()


def _signed_in_user(request: Request) -> uuid.UUID | None:
    """The caller's user id if the access token is valid; otherwise None (the route itself
    answers 401 later, and meanwhile the caller is counted by IP)."""
    header = request.headers.get("authorization", "")
    scheme, _, token = header.partition(" ")
    verifier = getattr(request.app.state, "token_verifier", None)
    if scheme.lower() != "bearer" or not token or verifier is None:
        return None
    try:
        user_id, _roles = verifier.verify(token.strip())
    except Exception:
        return None
    return user_id  # type: ignore[no-any-return]


def too_many(retry_after: int) -> JSONResponse:
    return JSONResponse(
        status_code=429,
        content={
            "type": "https://api.gigssy.com/errors/rate_limited",
            "title": "Too Many Requests",
            "status": 429,
            "code": "RATE_LIMITED",
            "detail": f"Too many requests. Try again in {retry_after} seconds.",
        },
        media_type="application/problem+json",
        headers={"Retry-After": str(retry_after)},
    )


class RateLimitMiddleware:
    """Reads ``app.state.rate_counter`` at each request (None = limits off, e.g. local dev
    without Redis). Plain ASGI, like ``RequestLogMiddleware``; WebSockets pass through."""

    def __init__(self, app: ASGIApp, clock: Callable[[], float] = time.monotonic) -> None:
        self.app = app
        self._clock = clock
        self._paused_until = 0.0

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        request = Request(scope)
        counter: Counter | None = getattr(request.app.state, "rate_counter", None)
        if counter is None or self._clock() < self._paused_until:
            await self.app(scope, receive, send)
            return
        user_id = _signed_in_user(request)
        rule = pick_rule(scope["method"], scope["path"], user_id is not None)
        who = f"u:{user_id}" if user_id else None
        if rule is not None and (rule is SIGN_IN or who is None):
            ip = client_ip(request)
            who = f"ip:{ip}" if ip else None  # no trustworthy address: can't count fairly
        if rule is None or who is None:
            await self.app(scope, receive, send)
            return
        try:
            count, ttl = await counter.hit(f"rl:{rule.name}:{who}", rule.window)
        except Exception as exc:  # Redis down or slow: let traffic through
            self._paused_until = self._clock() + PAUSE_SECONDS
            logger.warning(
                "rate_limit_store_down",
                extra={"error": type(exc).__name__, "pause_seconds": PAUSE_SECONDS},
            )
            await self.app(scope, receive, send)
            return
        if count > rule.limit:
            await too_many(max(1, ttl))(scope, receive, send)
            return
        await self.app(scope, receive, send)
