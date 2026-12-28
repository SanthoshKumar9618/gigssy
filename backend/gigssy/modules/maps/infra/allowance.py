"""What we allow ourselves to ask the map provider, shared by every API copy (maps M7).

* **Pace**: the provider's requests per second. A call over it waits its turn; if the turn is too
  far away it is refused at once. Searches wait the shortest, so they give way to routes.
* **Daily credits**: each kind of call stops at its own share of the day, searches first. The way
  to a gig matters more than one more suggestion, which the phone can also find by itself.

Pace and credits live in Redis, because each API copy would otherwise count on its own.
**Redis down or not set = calls pass**, still held by
``CallSlots`` (3 at once per process) and by the provider's own limit.
Only counts are stored: no address, position or person.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Literal

from gigssy.modules.maps.application.use_cases import CallCount, UsageToday
from gigssy.modules.maps.domain.models import MapsBusy
from gigssy.shared.observability import get_logger

logger = get_logger(__name__)

PAUSE_SECONDS = 30.0  # after a Redis error, don't ask it again for this long
KEEP_SECONDS = 2 * 86_400
ALERT_AT = 0.8  # of the day's credits

type Outcome = Literal["ok", "busy", "failed"]


@dataclass(frozen=True)
class CallKind:
    name: str
    tenths: int  # price in tenths of a credit: Redis counts whole numbers
    stops_at: int  # percent of the day's credits
    max_wait_ms: int


SEARCH = CallKind("search", 3, 70, 1_000)
REVERSE = CallKind("reverse", 3, 85, 2_000)
ROUTE = CallKind("route", 10, 95, 2_000)
KINDS = (SEARCH, REVERSE, ROUTE)

# One step, so two API copies can't both take the last credit or the same turn. Redis' own clock
# sets the pace. Answers {wait in ms, tenths used}; wait -1 = no credits left, -2 = queue too long.
_TAKE_LUA = """
local used = tonumber(redis.call('HGET', KEYS[2], 'tenths') or '0')
if used + tonumber(ARGV[1]) > tonumber(ARGV[2]) then return {-1, used} end
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local turn = math.max(now, tonumber(redis.call('GET', KEYS[1]) or '0'))
if turn - now > tonumber(ARGV[4]) then return {-2, used} end
local next_turn = turn + tonumber(ARGV[3])
redis.call('SET', KEYS[1], string.format('%.0f', next_turn), 'PX', next_turn - now + 1000)
used = redis.call('HINCRBY', KEYS[2], 'tenths', ARGV[1])
redis.call('EXPIRE', KEYS[2], ARGV[5])
return {turn - now, used}
"""


class ProviderAllowance:
    """One per API process, shared by address search and routes (they share one account)."""

    def __init__(
        self,
        client: Any = None,
        per_second: int = 1,
        daily_credits: int = 500,
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], None] = time.sleep,
        today: Callable[[], str] = lambda: datetime.now(UTC).date().isoformat(),
    ) -> None:
        self._client = client
        self._script = client.register_script(_TAKE_LUA) if client is not None else None
        self._gap_ms = max(1, 1000 // per_second)
        self._daily = daily_credits
        self._clock = clock
        self._sleep = sleep
        self._today = today  # UTC day; if the provider's day differs, its own limit still holds
        self._paused_until = 0.0

    @classmethod
    def in_redis(cls, url: str, per_second: int, daily_credits: int) -> ProviderAllowance:
        if not url:
            return cls(None, per_second, daily_credits)
        import redis

        client = redis.Redis.from_url(url, socket_timeout=0.25, socket_connect_timeout=0.25)
        return cls(client, per_second, daily_credits)

    # ------------------------------------------------------------ asking
    def take(self, kind: CallKind) -> None:
        """Pays for one call and waits for its turn. Raises MapsBusy when it can't be made."""
        if self._script is None or not self._usable():
            return
        limit = self._daily * 10
        cap = limit * kind.stops_at // 100
        try:
            wait, used = self._script(
                keys=["maps:turn", self._day_key()],
                args=[kind.tenths, cap, self._gap_ms, kind.max_wait_ms, KEEP_SECONDS],
            )
        except Exception as exc:
            self._failed(exc)
            return
        if wait == -1:
            raise MapsBusy("the map service is used up for today")
        if wait < 0:
            raise MapsBusy("maps are busy; try again in a moment")
        if used - kind.tenths < limit * ALERT_AT <= used:  # the one call that crosses the line
            logger.warning(
                "map_credits_running_out", extra={"used": used / 10, "limit": self._daily}
            )
        if wait:
            self._sleep(wait / 1000)

    # ------------------------------------------------------------ counting
    def refused(self, kind: str) -> None:
        self.record(kind, "busy")

    def record(self, kind: str, outcome: Outcome) -> None:
        if self._client is None or not self._usable():
            return
        try:
            pipe = self._client.pipeline(transaction=False)
            pipe.hincrby(self._day_key(), f"{kind}:{outcome}", 1)
            pipe.expire(self._day_key(), KEEP_SECONDS)
            pipe.execute()
        except Exception as exc:
            self._failed(exc)

    def today(self) -> UsageToday | None:
        """None = not counted (no Redis, or it is down), which is not the same as zero."""
        if self._client is None or not self._usable():
            return None
        try:
            raw = self._client.hgetall(self._day_key())
        except Exception as exc:
            self._failed(exc)
            return None
        n = {(k.decode() if isinstance(k, bytes) else k): int(v) for k, v in raw.items()}
        return UsageToday(
            credits_used=n.get("tenths", 0) / 10,
            credits_limit=self._daily,
            calls=[
                CallCount(
                    k.name,
                    ok=n.get(f"{k.name}:ok", 0),
                    busy=n.get(f"{k.name}:busy", 0),
                    failed=n.get(f"{k.name}:failed", 0),
                )
                for k in KINDS
            ],
        )

    def _day_key(self) -> str:
        return f"maps:day:{self._today()}"

    def _usable(self) -> bool:
        return self._clock() >= self._paused_until

    def _failed(self, exc: Exception) -> None:
        self._paused_until = self._clock() + PAUSE_SECONDS
        logger.warning("map_allowance_store_down", extra={"error": type(exc).__name__})
