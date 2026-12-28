"""Maps use cases, and the ports a geocoding vendor and the database must fill."""

from __future__ import annotations

import threading
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, Protocol

from gigssy.modules.maps.domain.models import (
    JOB_PINS_ZOOM,
    MAX_JOB_PINS,
    MAX_ROUTE_KM,
    Address,
    BoundingBox,
    CellCount,
    JobArea,
    JobFilter,
    JobMapView,
    JobPin,
    MapsBusy,
    MapsUnavailable,
    NoRoute,
    Route,
    WorkerArea,
    cell_center,
    cells_in,
    job_cell_size,
    rough_km,
    worker_area,
    worker_cell_size,
)
from gigssy.shared.kernel import GeoPoint
from gigssy.shared.map_grid import CellRange

MAX_SUGGESTIONS = 5
# One API process works on 10 requests at a time (API_THREADS). A slow vendor may hold at most
# this many of them, so sign-in, the feed and chat keep going.
MAX_PARALLEL_CALLS = 3
SLOT_WAIT_SECONDS = 0.25


class GeocodingProvider(Protocol):
    """Raises MapsUnavailable or MapsBusy, never a vendor or network error."""

    def search(self, text: str, near: GeoPoint | None, limit: int) -> list[Address]: ...
    def reverse(self, point: GeoPoint) -> Address | None: ...


class NoGeocoding:
    """MAP_GEOCODING_PROVIDER=none: a clear answer, never invented addresses."""

    def search(self, text: str, near: GeoPoint | None, limit: int) -> list[Address]:
        raise MapsUnavailable("address search is not set up on this server")

    def reverse(self, point: GeoPoint) -> Address | None:
        raise MapsUnavailable("address lookup is not set up on this server")


class RoutingProvider(Protocol):
    """Raises NoRoute, MapsUnavailable or MapsBusy, never a vendor or network error."""

    def route(self, start: GeoPoint, end: GeoPoint) -> Route: ...


class NoRouting:
    """MAP_ROUTING_PROVIDER=none."""

    def route(self, start: GeoPoint, end: GeoPoint) -> Route:
        raise MapsUnavailable("routes are not set up on this server")


class JobDestination(Protocol):
    """Answered by the jobs module: the exact place, or its own refusal (403, 404)."""

    def __call__(self, job_id: uuid.UUID, viewer: uuid.UUID) -> GeoPoint: ...


@dataclass(frozen=True)
class CallCount:
    kind: str  # search | reverse | route
    ok: int
    busy: int  # refused by us or by the provider: a limit was reached
    failed: int  # the provider was down, too slow or refused our account


@dataclass(frozen=True)
class UsageToday:
    credits_used: float
    credits_limit: int
    calls: list[CallCount]


@dataclass(frozen=True)
class MapUsage:
    """For the admin console. ``today`` answers None when nothing is counted (no Redis)."""

    search_on: bool = False
    routes_on: bool = False
    today: Callable[[], UsageToday | None] = lambda: None
    refused: Callable[[str], None] = lambda _kind: None


class CallSlots:
    """At most ``size`` vendor calls at once; a caller who can't get one soon is told "busy"."""

    def __init__(
        self, size: int = MAX_PARALLEL_CALLS, wait_seconds: float = SLOT_WAIT_SECONDS
    ) -> None:
        self._free = threading.BoundedSemaphore(size)
        self._wait = wait_seconds

    def run[T](self, fn: Callable[[], T], on_full: Callable[[], None] = lambda: None) -> T:
        if not self._free.acquire(timeout=self._wait):
            on_full()
            raise MapsBusy("maps are busy; try again in a moment")
        try:
            return fn()
        finally:
            self._free.release()


type Categories = tuple[str, ...] | None  # None = every kind of work


class WorkerCounts(Protocol):
    def count(
        self, cells: CellRange, viewer: uuid.UUID, categories: Categories
    ) -> list[CellCount]: ...

    def sees_own_view(self, viewer: uuid.UUID) -> bool:
        """True when the viewer's answer can differ from everyone else's: they may be counted
        themselves."""
        ...


class Cache(Protocol):
    def get(self, key: str) -> Any | None: ...
    def set(self, key: str, value: Any, ttl: int) -> None: ...


WORKER_AREAS_TTL_SECONDS = 300


@dataclass
class WorkerAreas:
    """How many workers are around, for the client's map. Rules: domain/models.py."""

    counts: WorkerCounts
    cache: Cache | None = None

    def find(
        self, box: BoundingBox, zoom: float, viewer: uuid.UUID, categories: Categories
    ) -> list[WorkerArea]:
        cells = cells_in(box, worker_cell_size(zoom))
        found = self._shared(cells, viewer, categories)
        return [a for c in found if (a := worker_area(c, cells.size)) is not None]

    def _shared(
        self, cells: CellRange, viewer: uuid.UUID, categories: Categories
    ) -> list[CellCount]:
        if self.cache is None or self.counts.sees_own_view(viewer):
            return self.counts.count(cells, viewer, categories)
        key = (
            f"maps:workers:{','.join(sorted(categories)) if categories else 'all'}:{cells.size}:"
            f"{cells.row_from}:{cells.row_to}:{cells.col_from}:{cells.col_to}"
        )
        kept = self.cache.get(key)
        if kept is not None:
            return [CellCount(*c) for c in kept]
        found = self.counts.count(cells, viewer, categories)
        self.cache.set(key, [[c.row, c.col, c.count] for c in found], WORKER_AREAS_TTL_SECONDS)
        return found


class JobMapReader(Protocol):
    """Answered by the jobs module (composition root). Never returns an exact place."""

    def counts(self, cells: CellRange, viewer: uuid.UUID, only: JobFilter) -> list[CellCount]: ...

    def pins(
        self, cells: CellRange, viewer: uuid.UUID, only: JobFilter, limit: int
    ) -> list[JobPin]: ...


@dataclass
class JobMap:
    """Open gigs for the worker's map: counts per square from afar, single gigs close by."""

    reader: JobMapReader

    def find(self, box: BoundingBox, zoom: float, viewer: uuid.UUID, only: JobFilter) -> JobMapView:
        cells = cells_in(box, job_cell_size(zoom))
        if zoom >= JOB_PINS_ZOOM:
            pins = self.reader.pins(cells, viewer, only, MAX_JOB_PINS + 1)
            return JobMapView([], pins[:MAX_JOB_PINS], more=len(pins) > MAX_JOB_PINS)
        found = self.reader.counts(cells, viewer, only)
        return JobMapView(
            [JobArea(cell_center(c.row, c.col, cells.size), c.count) for c in found], []
        )


@dataclass
class MapsServices:
    geocoder: GeocodingProvider
    workers: WorkerAreas
    jobs: JobMap
    router: RoutingProvider = field(default_factory=NoRouting)
    destination: JobDestination | None = None  # None: tests without the jobs module
    slots: CallSlots = field(default_factory=CallSlots)
    usage: MapUsage = field(default_factory=MapUsage)

    def _call[T](self, kind: str, fn: Callable[[], T]) -> T:
        return self.slots.run(fn, on_full=lambda: self.usage.refused(kind))

    def route_to_job(
        self, job_id: uuid.UUID, viewer: uuid.UUID, start: GeoPoint
    ) -> tuple[Route, GeoPoint]:
        """The way by road to a gig, and the gig's exact place. Who may see that place is asked
        first, so a refused caller costs no provider call."""
        assert self.destination is not None, "the composition root wires the jobs module"
        end = self.destination(job_id, viewer)
        if rough_km(start, end) > MAX_ROUTE_KM:
            raise NoRoute("the gig is too far away for a route")
        return self._call("route", lambda: self.router.route(start, end)), end

    def search_address(self, text: str, near: GeoPoint | None) -> list[Address]:
        found = self._call("search", lambda: self.geocoder.search(text, near, MAX_SUGGESTIONS * 2))
        # Two map objects can carry the same address; a person can't tell the rows apart.
        first: dict[str, Address] = {}
        for address in found:
            first.setdefault(address.label, address)
        return list(first.values())[:MAX_SUGGESTIONS]

    def address_at(self, point: GeoPoint) -> Address | None:
        return self._call("reverse", lambda: self.geocoder.reverse(point))
