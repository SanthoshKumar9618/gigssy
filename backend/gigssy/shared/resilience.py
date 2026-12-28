"""Retries with backoff + jitter, and a circuit breaker, for every outbound vendor call."""

from __future__ import annotations

import random
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from enum import StrEnum


class TransientError(Exception):
    """Worth retrying: timeout, 429, 5xx."""


class CircuitOpen(Exception):
    """Fail fast: the vendor is known to be down."""


def retry[T](
    fn: Callable[[], T],
    *,
    attempts: int = 3,
    base: float = 0.2,
    cap: float = 5.0,
    retry_on: tuple[type[BaseException], ...] = (TransientError,),
    sleep: Callable[[float], None] = time.sleep,
    rand: Callable[[], float] = random.random,
) -> T:
    """Exponential backoff with full jitter: sleep U(0, min(cap, base * 2**n))."""
    for n in range(attempts):
        try:
            return fn()
        except retry_on:
            if n == attempts - 1:
                raise
            sleep(rand() * min(cap, base * (2**n)))
    raise AssertionError("unreachable")


class BreakerState(StrEnum):
    CLOSED = "closed"  # calls flow
    OPEN = "open"  # calls fail fast
    HALF_OPEN = "half_open"  # one trial call allowed


@dataclass
class CircuitBreaker:
    name: str
    failure_threshold: int = 5  # consecutive failures to open
    reset_after: float = 30.0  # seconds open before a trial call
    clock: Callable[[], float] = time.monotonic
    state: BreakerState = BreakerState.CLOSED
    failures: int = 0
    opened_at: float = field(default=0.0)

    @property
    def refusing(self) -> bool:
        """A call made now would fail fast (so don't pay for it first)."""
        return self.state is BreakerState.OPEN and self.clock() - self.opened_at < self.reset_after

    def call[T](self, fn: Callable[[], T]) -> T:
        if self.refusing:
            raise CircuitOpen(self.name)
        if self.state is BreakerState.OPEN:
            self.state = BreakerState.HALF_OPEN
        try:
            result = fn()
        except Exception:
            self._on_failure()
            raise
        self._on_success()
        return result

    def _on_success(self) -> None:
        self.failures = 0
        self.state = BreakerState.CLOSED

    def _on_failure(self) -> None:
        self.failures += 1
        if self.state is BreakerState.HALF_OPEN or self.failures >= self.failure_threshold:
            self.state = BreakerState.OPEN
            self.opened_at = self.clock()


class Guarded:
    """Puts every call on a vendor SDK client through one circuit breaker (S9, D13).

    ``Guarded(client, breaker).order.create(...)`` = ``breaker.call(lambda:
    client.order.create(...))``: attribute access is passed through, each call is guarded,
    and results come back as they are. When the vendor keeps failing, calls fail fast with
    ``CircuitOpen`` for ``reset_after`` seconds instead of each waiting for a timeout.
    """

    def __init__(self, target: object, breaker: CircuitBreaker) -> None:
        self._target = target
        self._breaker = breaker

    def __getattr__(self, name: str) -> Guarded:
        return Guarded(getattr(self._target, name), self._breaker)

    def __call__(self, *args: object, **kwargs: object) -> object:
        target = self._target
        if not callable(target):
            raise TypeError(f"{target!r} is not callable")
        return self._breaker.call(lambda: target(*args, **kwargs))
