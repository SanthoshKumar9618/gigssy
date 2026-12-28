"""GraphHopper Geocoding and Routing APIs: the only file that knows this vendor.

Docs: https://docs.graphhopper.com/openapi/geocoding/getgeocode
      https://docs.graphhopper.com/openapi/routing/getroute

The key travels in the query string and the text is someone's address, so neither the URL, the
text nor a position is ever logged; only the status and the kind of failure.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Mapping, Sequence
from typing import Any

import httpx

from gigssy.modules.maps.domain.models import (
    Address,
    MapsBusy,
    MapsUnavailable,
    NoRoute,
    Route,
    rough_km,
)
from gigssy.modules.maps.infra.allowance import (
    REVERSE,
    ROUTE,
    SEARCH,
    CallKind,
    ProviderAllowance,
)
from gigssy.shared.kernel import GeoPoint
from gigssy.shared.meta_cache import SharedCache
from gigssy.shared.observability import get_logger
from gigssy.shared.resilience import CircuitBreaker, CircuitOpen, TransientError, retry

logger = get_logger(__name__)

BASE_URL = "https://graphhopper.com/api/1"
TIMEOUT_SECONDS = 2.0
ROUTE_TIMEOUT_SECONDS = 4.0
CAR = "car"  # the free plan has car, bike and foot; scooter needs a paid one
# The default provider (the one that completes words while typing) has no country filter, so
# search inside a box around India and drop neighbours' addresses by country code.
INDIA_BOX = "68.1,6.5,97.5,35.7"  # minLon,minLat,maxLon,maxLat
INDIA = "IN"
VENDOR_LIMIT = 10  # ask for more than we show, because some are dropped
# The vendor ranks a famous mall in Mumbai above the one across town. Gigs are local, so what
# lies this close to the map comes first; the vendor's own order decides within each group.
LOCAL_KM = 50.0

# OpenStreetMap objects that are an area themselves, so their own name is the area.
AREA_PLACES = frozenset(
    [
        "city",
        "town",
        "village",
        "hamlet",
        "suburb",
        "quarter",
        "neighbourhood",
        "locality",
        "borough",
    ]
)
# 400 answers that mean "no way there" (seen from the live service, 22 Dec 2026; its docs don't
# list them). Any other 400 is our mistake.
NO_ROAD = (
    "PointNotFoundException",
    "ConnectionNotFoundException",
    "PointOutOfBoundsException",
)
WARD = re.compile(r"\bward\b", re.IGNORECASE)  # "Ward 174", "L Ward": nobody knows these


class _GraphHopper:
    """One endpoint, with its own circuit breaker: broken routes must not stop address search."""

    def __init__(
        self,
        api_key: str,
        endpoint: str,
        what: str,
        log_name: str,
        http: httpx.Client,
        breaker: CircuitBreaker | None,
        base_url: str,
        allowance: ProviderAllowance | None,
    ) -> None:
        if not api_key.strip():
            raise ValueError("graphhopper needs GRAPHHOPPER_API_KEY")
        self._key = api_key.strip()
        self._http = http
        self._breaker = breaker or CircuitBreaker(f"graphhopper-{log_name}")
        self._url = f"{base_url}/{endpoint}"
        self._allowance = allowance or ProviderAllowance()
        self._what = what  # for people: "address search"
        self._log = log_name

    def call(
        self, kind: CallKind, params: Mapping[str, str | Sequence[str]], attempts: int
    ) -> httpx.Response:
        """The answer when it is 200 or 400; the caller knows what its 400 can mean."""
        try:
            resp = self._call(kind, params, attempts)
        except MapsBusy:
            self._allowance.record(kind.name, "busy")
            raise
        except MapsUnavailable:
            self._allowance.record(kind.name, "failed")
            raise
        self._allowance.record(kind.name, "ok")
        return resp

    def _call(
        self, kind: CallKind, params: Mapping[str, str | Sequence[str]], attempts: int
    ) -> httpx.Response:
        query = {**params, "locale": "en", "key": self._key}

        def once() -> httpx.Response:
            try:
                resp = self._http.get(self._url, params=query)
            except httpx.TransportError as exc:
                # "from None": the original error can carry the request, and so the key.
                raise TransientError(type(exc).__name__) from None
            if resp.status_code >= 500:
                raise TransientError(f"status {resp.status_code}")
            return resp

        def paid() -> httpx.Response:
            # Outside the breaker: our own limit is no sign that the provider is broken.
            if self._breaker.refusing:
                raise CircuitOpen(self._log)
            self._allowance.take(kind)
            return self._breaker.call(once)

        try:
            resp = retry(paid, attempts=attempts, base=0.1)
        except CircuitOpen:
            # Must not escape: the app factory answers CircuitOpen as "payments are busy".
            raise MapsUnavailable(f"{self._what} is down; try again shortly") from None
        except TransientError as exc:
            logger.warning(f"{self._log}_unavailable", extra={"reason": str(exc)})
            raise MapsUnavailable(f"{self._what} is not answering; try again shortly") from None
        if resp.status_code == 429:
            logger.warning(f"{self._log}_credits_used_up")
            raise MapsBusy(f"{self._what} is busy; try again later")
        if resp.status_code not in (200, 400):
            raise self.rejected(resp)
        return resp

    def rejected(self, resp: httpx.Response) -> MapsUnavailable:
        """Our bug or our account (bad key): retrying can't help, a person must look."""
        logger.error(f"{self._log}_rejected", extra={"status": resp.status_code})
        return MapsUnavailable(f"{self._what} is not working right now")

    def unreadable(self) -> MapsUnavailable:
        logger.error(f"{self._log}_unreadable_answer")
        return MapsUnavailable(f"{self._what} is not working right now")


class GraphHopperGeocoder:
    def __init__(
        self,
        api_key: str,
        http: httpx.Client | None = None,
        breaker: CircuitBreaker | None = None,
        base_url: str = BASE_URL,
        allowance: ProviderAllowance | None = None,
        cache: SharedCache | None = None,
        cache_ttl: int = 0,
    ) -> None:
        """``cache_ttl`` 0 = never keep an answer on our server (see MAP_PROVIDER_CACHE_TTL)."""
        http = http or httpx.Client(timeout=TIMEOUT_SECONDS)
        self._api = _GraphHopper(
            api_key, "geocode", "address search", "geocoding", http, breaker, base_url, allowance
        )
        self._cache = cache if cache_ttl > 0 else None
        self._cache_ttl = cache_ttl

    def search(self, text: str, near: GeoPoint | None, limit: int) -> list[Address]:
        params = {"q": text, "bbox": INDIA_BOX, "limit": str(VENDOR_LIMIT)}
        if near is not None:
            params["point"] = f"{near.lat},{near.lng}"  # nearer results first
        # One try: the next letter typed replaces this search anyway.
        found = self._ask(SEARCH, params, attempts=1)
        if near is not None:
            found.sort(
                key=lambda a: rough_km(a.point, near) > LOCAL_KM
            )  # stable: keeps the ranking
        return found[:limit]

    def reverse(self, point: GeoPoint) -> Address | None:
        params = {"reverse": "true", "point": f"{point.lat},{point.lng}", "limit": "1"}
        found = self._ask(REVERSE, params, attempts=2, at_pin=True)
        return found[0] if found else None

    def _ask(
        self, kind: CallKind, params: dict[str, str], attempts: int, at_pin: bool = False
    ) -> list[Address]:
        key = ""
        if self._cache is not None:
            # Hashed: a key must not spell out what someone typed or where they live.
            text = json.dumps([kind.name, params], sort_keys=True)
            key = f"maps:geo:{hashlib.sha256(text.encode()).hexdigest()}"
            kept = self._cache.get(key)
            if kept is not None:
                return self._addresses(kept, at_pin)
        resp = self._api.call(kind, params, attempts)
        if resp.status_code != 200:
            raise self._api.rejected(resp)
        try:
            body = resp.json()
        except ValueError:
            raise self._api.unreadable() from None
        found = self._addresses(body, at_pin)
        if self._cache is not None:
            self._cache.set(key, body, self._cache_ttl)
        return found

    # ------------------------------------------------------------ the answer
    def _addresses(self, body: Any, at_pin: bool) -> list[Address]:
        try:
            found = [_address(h, at_pin) for h in body["hits"]]
        except (ValueError, KeyError, TypeError, AttributeError):
            raise self._api.unreadable() from None
        return [a for a in found if a is not None]


class GraphHopperRouter:
    def __init__(
        self,
        api_key: str,
        http: httpx.Client | None = None,
        breaker: CircuitBreaker | None = None,
        base_url: str = BASE_URL,
        allowance: ProviderAllowance | None = None,
    ) -> None:
        """No cache: a route starts where the worker stands, and that is never kept."""
        http = http or httpx.Client(timeout=ROUTE_TIMEOUT_SECONDS)
        self._api = _GraphHopper(
            api_key, "route", "the route", "routing", http, breaker, base_url, allowance
        )

    def route(self, start: GeoPoint, end: GeoPoint) -> Route:
        params = {
            "point": [f"{start.lat},{start.lng}", f"{end.lat},{end.lng}"],
            "profile": CAR,
            "points_encoded": "false",
            "instructions": "false",
        }
        resp = self._api.call(ROUTE, params, attempts=2)
        try:
            body = resp.json()
            if resp.status_code == 400:
                kinds = [str(h.get("details") or "") for h in body.get("hints") or []]
                if any(k.endswith(NO_ROAD) for k in kinds):
                    raise NoRoute("no way by road was found")
                raise self._api.rejected(resp)
            path = body["paths"][0]
            line = [(float(p[0]), float(p[1])) for p in path["points"]["coordinates"]]
            return Route(round(path["distance"]), round(path["time"] / 1000), line)
        except (ValueError, KeyError, IndexError, TypeError, AttributeError):
            raise self._api.unreadable() from None


def _address(hit: dict[str, Any], at_pin: bool) -> Address | None:
    """``at_pin``: the hit is only the nearest known thing to a pin, not what the person chose."""
    if str(hit.get("countrycode") or "").upper() != INDIA:
        return None
    point = GeoPoint(float(hit["point"]["lat"]), float(hit["point"]["lng"]))

    def part(key: str) -> str:
        return " ".join(str(hit.get(key) or "").split())  # also turns odd spaces into plain ones

    kind, value = part("osm_key"), part("osm_value")
    is_area = (kind == "place" and value in AREA_PLACES) or (
        kind == "boundary" and value == "administrative"
    )
    name, number = part("name"), part("housenumber")
    if at_pin:
        number = ""  # the neighbour's door number would send the worker next door
        if not is_area and kind != "highway":
            name = ""  # the shop on the corner is not the client's address
    street = " ".join(p for p in (number, part("street")) if p)
    parts = [name, street, part("locality"), part("district"), part("city")]
    parts += [part("state"), part("postcode")]
    label = ", ".join(dict.fromkeys(p for p in parts if p))
    if not label:
        return None
    # Everyone sees the area, so only place names qualify; a street or house never does.
    places = [name if is_area else "", part("locality"), part("district"), part("city")]
    area = next((p for p in places if p and not WARD.search(p)), None)
    return Address(label=label, area=area, point=point)
