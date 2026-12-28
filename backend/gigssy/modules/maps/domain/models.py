"""Maps domain: a found address, the worker grid and the errors the app can act on.

Pure, no vendor names."""

from __future__ import annotations

import math
import uuid
from dataclasses import dataclass
from typing import Literal

from gigssy.shared.kernel import DomainError, GeoPoint
from gigssy.shared.map_grid import CellRange


@dataclass(frozen=True)
class Address:
    label: str  # full text a person can check: "Forum Mall, Hosur Road, Bengaluru, 560095"
    area: str | None  # neighbourhood or city for the public label; never a street or door
    point: GeoPoint


class MapsUnavailable(DomainError):
    """No provider set up, or it is down or too slow. The app offers its fallback."""

    code = "MAPS_UNAVAILABLE"
    http_status = 503


class MapsBusy(DomainError):
    """The provider works, but our share of it is used up right now."""

    code = "MAPS_BUSY"
    http_status = 503


class InvalidMapPoint(DomainError):
    code = "INVALID_MAP_POINT"
    http_status = 422


class MapAreaTooLarge(DomainError):
    """The app answers with "Zoom in to see more"."""

    code = "MAP_AREA_TOO_LARGE"
    http_status = 422


class NoRoute(DomainError):
    """No way by road, or too far for a same-day gig."""

    code = "NO_ROUTE"
    http_status = 422


# ---------------------------------------------------------------- the way to a gig (M6b)
MAX_ROUTE_KM = 150.0  # as the crow flies; a provider call costs money


@dataclass(frozen=True)
class Route:
    distance_m: int
    duration_s: int  # by car, without live traffic
    line: list[tuple[float, float]]  # (lng, lat), the order GeoJSON and the map use


def rough_km(a: GeoPoint, b: GeoPoint) -> float:
    """Good enough to tell "this city" from "another city"."""
    dlat, dlng = a.lat - b.lat, (a.lng - b.lng) * math.cos(math.radians(b.lat))
    return 111.2 * math.hypot(dlat, dlng)


# ---------------------------------------------------------------- worker areas (M4)
# A client sees how many workers are around, never where one of them is:
# * the grid is fixed to the world, so moving the map can't cut a square differently and
#   compare the counts;
# * a square is at least 0.02 degrees (about 2.2 km), however far the client zooms in;
# * a square with fewer than MIN_WORKERS is left out without a word;
# * the count is a band and the point is the middle of the square.
MIN_WORKERS = 3
WORKER_BANDS = (50, 20, 10, 5, 3)
MIN_ZOOM = 9
SMALLEST_CELL = 0.02
MAX_CELLS = 400
MAX_SIDE = 40  # keeps the curved edge of a wide box inside the query's one-cell margin


@dataclass(frozen=True)
class BoundingBox:
    west: float
    south: float
    east: float
    north: float

    def __post_init__(self) -> None:
        # 85 degrees: web maps end there. NaN fails every comparison, so it is refused too.
        if not (-180 <= self.west < self.east <= 180 and -85 <= self.south < self.north <= 85):
            raise InvalidMapPoint("bbox must be west,south,east,north in degrees")


@dataclass(frozen=True)
class CellCount:
    row: int
    col: int
    count: int


@dataclass(frozen=True)
class WorkerArea:
    center: GeoPoint
    count_band: str


def _cell_size(zoom: float, smallest: float, smallest_at: int) -> float:
    """Each zoom step halves the square, down to the smallest one. Sizes are exact doubles of
    each other, so the squares of one zoom are made of whole squares of the next."""
    if not zoom >= MIN_ZOOM:
        raise MapAreaTooLarge("zoom in to see more")
    return smallest * float(2 ** max(0, smallest_at - math.floor(min(zoom, 24))))


def worker_cell_size(zoom: float) -> float:
    return _cell_size(zoom, SMALLEST_CELL, 12)


# ---------------------------------------------------------------- gigs (M5)
# Gigs are public, so their counts are exact and one gig may show. Their place is not: jobs hands
# out only the approximate point (jobs/domain/models.py), here and in the feed.
JOB_PINS_ZOOM = 14
MAX_JOB_PINS = 200


def job_cell_size(zoom: float) -> float:
    return _cell_size(zoom, 0.01, 13)


@dataclass(frozen=True)
class JobFilter:
    """The same choices as the feed, so list and map show the same gigs."""

    categories: tuple[str, ...] | None = None
    search: str | None = None
    starts: Literal["soon", "today", "tomorrow", "week"] | None = None
    min_pay_paise: int | None = None


@dataclass(frozen=True)
class JobPin:
    job_id: uuid.UUID
    title: str
    category: str
    pay_paise: int
    pay_unit: str
    urgency: str
    area_label: str
    approximate: GeoPoint


@dataclass(frozen=True)
class JobArea:
    center: GeoPoint
    count: int


@dataclass(frozen=True)
class JobMapView:
    areas: list[JobArea]
    pins: list[JobPin]
    more: bool = False  # there are more gigs here than MAX_JOB_PINS


def cell_center(row: int, col: int, size: float) -> GeoPoint:
    return GeoPoint(round((row + 0.5) * size - 90, 5), round((col + 0.5) * size - 180, 5))


def cells_in(box: BoundingBox, size: float) -> CellRange:
    cells = CellRange(
        size=size,
        row_from=math.floor((box.south + 90) / size),
        row_to=math.floor((box.north + 90) / size),
        col_from=math.floor((box.west + 180) / size),
        col_to=math.floor((box.east + 180) / size),
    )
    rows = cells.row_to - cells.row_from + 1
    cols = cells.col_to - cells.col_from + 1
    if max(rows, cols) > MAX_SIDE or rows * cols > MAX_CELLS:
        raise MapAreaTooLarge("the area is too large for this zoom")
    return cells


def worker_area(cell: CellCount, size: float) -> WorkerArea | None:
    """None for a square with too few workers to stay anonymous."""
    band = next((b for b in WORKER_BANDS if cell.count >= b), None)
    if band is None:
        return None
    return WorkerArea(cell_center(cell.row, cell.col, size), f"{band}+")
