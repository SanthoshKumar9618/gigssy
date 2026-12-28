"""Maps FastAPI endpoints: address suggestions, the address at a point, workers and gigs per area,
the way to a gig.

Sign-in is required, so nobody can use our provider account as a free service. The provider key
stays on the server.
"""

from __future__ import annotations

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field, StringConstraints

from gigssy.modules.maps.application.use_cases import MapsServices
from gigssy.modules.maps.domain.models import BoundingBox, InvalidMapPoint, JobFilter
from gigssy.shared.auth import CurrentUser
from gigssy.shared.kernel import GeoPoint

router = APIRouter(tags=["maps"])


def get_maps(request: Request) -> MapsServices:
    services: MapsServices = request.app.state.maps
    return services


Maps = Annotated[MapsServices, Depends(get_maps)]
SearchText = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=3, max_length=120), Query()
]
ATTRIBUTION = "© OpenStreetMap contributors"
ROUTE_ATTRIBUTION = "Route: GraphHopper, © OpenStreetMap contributors"


class AddressOut(BaseModel):
    label: str = Field(description="Full address text")
    area: str | None = Field(description="Neighbourhood or city, for the public area label")
    lat: float
    lng: float


class AddressSuggestionsOut(BaseModel):
    items: list[AddressOut]
    attribution: str = Field(default=ATTRIBUTION, description="Show it with the results")


class AddressAtPointOut(BaseModel):
    address: str | None = Field(description="null when no address is known there")
    area: str | None
    attribution: str = Field(default=ATTRIBUTION, description="Show it with the address")


@router.get("/geocoding/autocomplete", response_model=AddressSuggestionsOut)
def autocomplete_address(
    _user: CurrentUser,
    maps: Maps,
    q: SearchText,
    lat: Annotated[float | None, Query(ge=-90, le=90)] = None,
    lng: Annotated[float | None, Query(ge=-180, le=180)] = None,
) -> AddressSuggestionsOut:
    """Up to 5 addresses in India for a half-typed text; ``lat`` + ``lng`` put nearer ones first.

    ``503 MAPS_UNAVAILABLE`` (not set up, down) or ``503 MAPS_BUSY``: use the phone's own search
    or the map pin instead."""
    if (lat is None) != (lng is None):
        raise InvalidMapPoint("send both lat and lng, or neither")
    near = GeoPoint(lat, lng) if lat is not None and lng is not None else None
    return AddressSuggestionsOut(
        items=[
            AddressOut(label=a.label, area=a.area, lat=a.point.lat, lng=a.point.lng)
            for a in maps.search_address(q, near)
        ]
    )


@router.get("/geocoding/reverse", response_model=AddressAtPointOut)
def address_at_point(
    _user: CurrentUser,
    maps: Maps,
    lat: Annotated[float, Query(ge=-90, le=90)],
    lng: Annotated[float, Query(ge=-180, le=180)],
) -> AddressAtPointOut:
    """The address a map pin stands on. Same 503 answers as the search."""
    found = maps.address_at(GeoPoint(lat, lng))
    return AddressAtPointOut(
        address=found.label if found else None, area=found.area if found else None
    )


class MapCellOut(BaseModel):
    lat: float = Field(description="Middle of a fixed map square, not anyone's position")
    lng: float
    count_band: str | None = Field(
        default=None, description="Workers: at least this many", examples=["5+"]
    )
    count: int | None = Field(default=None, description="Gigs: how many")


class MapJobOut(BaseModel):
    job_id: uuid.UUID
    title: str
    category: str
    pay_paise: int
    pay_unit: str
    urgency: str
    area_label: str
    lat: float = Field(description="Within about 400 m of the gig, always the same point")
    lng: float
    approximate: Literal[True] = True


class MapClustersOut(BaseModel):
    cells: list[MapCellOut]
    jobs: list[MapJobOut] = Field(default=[], description="Single gigs, from zoom 14")
    more_jobs: bool = Field(default=False, description="Only the first 200 gigs are in the answer")


def _box(bbox: str) -> BoundingBox:
    try:
        west, south, east, north = (float(part) for part in bbox.split(","))
    except ValueError:
        raise InvalidMapPoint("bbox must be west,south,east,north in degrees") from None
    return BoundingBox(west, south, east, north)


@router.get("/maps/clusters", response_model=MapClustersOut)
def map_clusters(
    user: CurrentUser,
    maps: Maps,
    kind: Literal["workers", "jobs"],
    bbox: Annotated[str, Query(max_length=120, examples=["77.5,12.9,77.7,13.1"])],
    zoom: Annotated[float, Query(ge=0, le=24)],
    category: Annotated[
        str | None,
        Query(
            pattern="^[a-z0-9_]{2,40}(,[a-z0-9_]{2,40}){0,39}$",
            description="One or more category codes, separated by commas",
        ),
    ] = None,
    q: Annotated[str | None, Query(max_length=80, description="Gigs only: as in the feed")] = None,
    starts: Annotated[
        Literal["soon", "today", "tomorrow", "week"] | None,
        Query(description="Gigs only: as in the feed"),
    ] = None,
    min_pay_paise: Annotated[
        int | None, Query(ge=0, le=100_000_000, description="Gigs only: as in the feed")
    ] = None,
) -> MapClustersOut:
    """Counts per fixed map square, for the part of the map in ``bbox`` (west,south,east,north).

    ``kind=workers``: ID-verified workers active in the last 7 days. Squares with fewer than 3 are
    left out, and no position, name or id is ever returned.
    ``kind=jobs``: open gigs, with the filters of the feed. From zoom 14 the gigs themselves, at an
    approximate place; the exact one is only in the gig's own page, under its rules.
    ``422 MAP_AREA_TOO_LARGE``: ask to zoom in."""
    box = _box(bbox)
    categories = tuple(category.split(",")) if category else None
    if kind == "workers":
        areas = maps.workers.find(box, zoom, user, categories)
        return MapClustersOut(
            cells=[
                MapCellOut(lat=a.center.lat, lng=a.center.lng, count_band=a.count_band)
                for a in areas
            ]
        )
    view = maps.jobs.find(box, zoom, user, JobFilter(categories, q, starts, min_pay_paise))
    return MapClustersOut(
        cells=[MapCellOut(lat=a.center.lat, lng=a.center.lng, count=a.count) for a in view.areas],
        jobs=[
            MapJobOut(
                job_id=p.job_id,
                title=p.title,
                category=p.category,
                pay_paise=p.pay_paise,
                pay_unit=p.pay_unit,
                urgency=p.urgency,
                area_label=p.area_label,
                lat=p.approximate.lat,
                lng=p.approximate.lng,
            )
            for p in view.pins
        ],
        more_jobs=view.more,
    )


class RouteBody(BaseModel):
    job_id: uuid.UUID
    lat: float = Field(..., ge=-90, le=90, description="Where the worker is; not stored")
    lng: float = Field(..., ge=-180, le=180)


class RouteOut(BaseModel):
    distance_m: int = Field(description="By road")
    duration_s: int = Field(description="By car, without live traffic")
    line: list[tuple[float, float]] = Field(description="[lng, lat] points, for a GeoJSON line")
    lat: float = Field(description="The gig's exact place")
    lng: float
    attribution: str = Field(default=ROUTE_ATTRIBUTION, description="Show it with the route")


@router.post("/maps/routes", response_model=RouteOut)
def route_to_job(body: RouteBody, user: CurrentUser, maps: Maps) -> RouteOut:
    """The way by road to a gig whose exact address you may see. A POST, so that your position is
    in no URL and no access log.

    ``403 ADDRESS_LOCKED``: same rule as ``address_visible`` on the gig. ``422 NO_ROUTE``: no road
    there, or further than 150 km. ``503 MAPS_UNAVAILABLE`` or ``MAPS_BUSY``: a directions link to
    the gig still works."""
    route, end = maps.route_to_job(body.job_id, user, GeoPoint(body.lat, body.lng))
    return RouteOut(
        distance_m=route.distance_m,
        duration_s=route.duration_s,
        line=route.line,
        lat=end.lat,
        lng=end.lng,
    )
