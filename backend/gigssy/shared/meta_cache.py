"""Cache for ``GET /v1/meta``: cities, categories with prices, plan price (S8, finding D10).

Every app start calls ``/v1/meta``; its data changes perhaps once a week. The database part
is kept in Redis, shared by all API copies:

* **Short expiry** (``TTL_SECONDS``): a price an admin *scheduled* for later starts with no
  admin action at that moment; it shows within a minute.
* **Deleted when an admin changes it** (prices, categories, plan): the next request reads the
  database again, on every API copy, so a change shows at once.
* **Key includes the schema revision**: cities change only through migrations; a deploy with
  a new migration starts with an empty cache by itself.
* **Redis down or no REDIS_URL** = read the database as before; never an error.

Only public, same-for-everyone data is cached here. Never addresses, KYC, money or anyone's
plan status: those differ per person and must always be fresh.
"""

from __future__ import annotations

import hashlib
import json
import time
from collections.abc import Callable
from typing import Any

from gigssy.shared.observability import get_logger

logger = get_logger(__name__)

TTL_SECONDS = 60
PAUSE_SECONDS = 30.0  # after a Redis error, read the database for this long


class SharedCache:
    """Small JSON cache in Redis (sync: ``/v1/meta`` and the admin routes are sync)."""

    def __init__(
        self, url: str, client: Any = None, clock: Callable[[], float] = time.monotonic
    ) -> None:
        if client is None:
            import redis

            client = redis.Redis.from_url(url, socket_timeout=0.25, socket_connect_timeout=0.25)
        self._client = client
        self._clock = clock
        self._paused_until = 0.0

    def _usable(self) -> bool:
        return self._clock() >= self._paused_until

    def _failed(self, exc: Exception) -> None:
        self._paused_until = self._clock() + PAUSE_SECONDS
        logger.warning("cache_store_down", extra={"error": type(exc).__name__})

    def get(self, key: str) -> Any | None:
        if not self._usable():
            return None
        try:
            raw = self._client.get(key)
        except Exception as exc:
            self._failed(exc)
            return None
        return None if raw is None else json.loads(raw)

    def set(self, key: str, value: Any, ttl: int) -> None:
        if not self._usable():
            return
        try:
            self._client.set(key, json.dumps(value, separators=(",", ":")), ex=ttl)
        except Exception as exc:
            self._failed(exc)

    def delete(self, key: str) -> bool:
        """True when Redis took the delete. A delete is tried even while paused: a stale
        price must not outlive an admin's change just because Redis blinked earlier."""
        try:
            self._client.delete(key)
            return True
        except Exception as exc:
            self._failed(exc)
            return False

    def close(self) -> None:
        self._client.close()


class PublicMeta:
    """The database part of ``/v1/meta``, cached. ``build`` reads the database."""

    def __init__(
        self,
        build: Callable[[], dict[str, Any]],
        cache: SharedCache | None,
        version: str,
        ttl: int = TTL_SECONDS,
    ) -> None:
        self._build = build
        self._cache = cache
        self.key = f"meta:catalog:{version}"
        self._ttl = ttl

    def catalog(self) -> dict[str, Any]:
        if self._cache is not None:
            hit = self._cache.get(self.key)
            if isinstance(hit, dict):
                return hit
        fresh = self._build()
        if self._cache is not None:
            self._cache.set(self.key, fresh, self._ttl)
        return fresh

    def forget(self) -> None:
        """An admin changed prices, categories or the plan: every API copy reads anew."""
        if self._cache is not None and not self._cache.delete(self.key):
            # Redis is down: nothing is being served from it either; once it is back the
            # old entry expires within TTL_SECONDS at most.
            logger.warning("meta_cache_forget_failed", extra={"key": self.key})


def forget_public_meta(request: Any) -> None:
    """Call after an admin change to prices, categories or the plan (any API copy)."""
    meta = getattr(request.app.state, "public_meta", None)
    if meta is not None:
        meta.forget()


def etag_for(body: Any) -> str:
    """Same body -> same tag, on every API copy (sorted keys, no spaces)."""
    canonical = json.dumps(body, sort_keys=True, separators=(",", ":"), default=str)
    return '"' + hashlib.sha256(canonical.encode()).hexdigest()[:32] + '"'


def matches(if_none_match: str | None, etag: str) -> bool:
    """``If-None-Match`` may list several tags, weak (W/) or ``*``."""
    if not if_none_match:
        return False
    tags = {t.strip().removeprefix("W/") for t in if_none_match.split(",")}
    return "*" in tags or etag in tags
