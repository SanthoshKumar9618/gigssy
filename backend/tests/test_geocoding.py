"""Maps M3 (API part): address suggestions and the address at a point.

No network and no database: GraphHopper is an httpx mock transport, and the endpoint tests put a
stand-in provider on the app. Invented addresses live only in this file.
"""

from __future__ import annotations

import logging
import threading
import uuid
from collections.abc import Callable
from dataclasses import replace
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from gigssy.config import InsecureConfiguration, get_settings
from gigssy.main import create_app
from gigssy.modules.maps.application.use_cases import (
    CallSlots,
    JobMap,
    MapsServices,
    NoGeocoding,
    WorkerAreas,
)
from gigssy.modules.maps.domain.models import Address, MapsBusy, MapsUnavailable
from gigssy.modules.maps.infra.graphhopper import INDIA_BOX, GraphHopperGeocoder
from gigssy.modules.maps.infra.wiring import build_maps
from gigssy.shared.kernel import GeoPoint
from gigssy.shared.resilience import CircuitBreaker

KEY = "test-key-never-logged"
HERE = GeoPoint(12.9352, 77.6245)
NO_DB: Any = None  # address search never touches the database
NO_WORKERS = WorkerAreas(NO_DB)
NO_JOBS = JobMap(NO_DB)
MALL = {
    "point": {"lat": 12.9345, "lng": 77.6113},
    "name": "Forum Mall",
    "osm_key": "shop",
    "street": "Hosur Road",
    "housenumber": "21",
    "locality": "Koramangala 7th Block",
    "district": "Koramangala",
    "city": "Bengaluru",
    "state": "Karnataka",
    "postcode": "560095",
    "countrycode": "IN",
}


def _geocoder(
    answer: Callable[[httpx.Request], httpx.Response], breaker: CircuitBreaker | None = None
) -> tuple[GraphHopperGeocoder, list[httpx.Request]]:
    seen: list[httpx.Request] = []

    def handle(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return answer(request)

    http = httpx.Client(transport=httpx.MockTransport(handle))
    return GraphHopperGeocoder(KEY, http=http, breaker=breaker), seen


def _hits(*hits: dict[str, Any]) -> Callable[[httpx.Request], httpx.Response]:
    return lambda _r: httpx.Response(200, json={"hits": list(hits)})


# ---------------------------------------------------------------- what we ask, what we read
def test_search_asks_for_india_and_prefers_nearby() -> None:
    geo, seen = _geocoder(_hits(MALL))
    [found] = geo.search("Forum Mall", HERE, 5)
    sent = seen[0].url.params
    assert seen[0].url.path == "/api/1/geocode"
    assert (sent["q"], sent["bbox"], sent["point"]) == ("Forum Mall", INDIA_BOX, "12.9352,77.6245")
    assert "reverse" not in sent
    assert found.label == (
        "Forum Mall, 21 Hosur Road, Koramangala 7th Block, Koramangala, Bengaluru, "
        "Karnataka, 560095"
    )
    assert found.area == "Koramangala 7th Block"
    assert found.point == GeoPoint(12.9345, 77.6113)


def test_reverse_sends_the_point_without_the_box_the_vendor_refuses() -> None:
    geo, seen = _geocoder(_hits(MALL))
    assert geo.reverse(HERE) is not None
    sent = seen[0].url.params
    assert (sent["reverse"], sent["point"]) == ("true", "12.9352,77.6245")
    assert "bbox" not in sent and "q" not in sent


def test_nothing_found_is_an_empty_answer_not_an_error() -> None:
    geo, _ = _geocoder(_hits())
    assert geo.search("zzzz", None, 5) == [] and geo.reverse(HERE) is None


def test_addresses_outside_india_are_dropped() -> None:
    geo, _ = _geocoder(_hits({**MALL, "countrycode": "NP"}, {**MALL, "countrycode": None}, MALL))
    assert len(geo.search("mall", None, 5)) == 1


@pytest.mark.parametrize(
    ("hit", "area"),
    [
        ({"name": "12, 5th Cross", "osm_key": "building", "city": "Bengaluru"}, "Bengaluru"),
        ({"name": "Hosur Road", "osm_key": "highway"}, None),
        ({"name": "Indiranagar", "osm_key": "place", "osm_value": "suburb"}, "Indiranagar"),
        (
            {
                "name": "Indiranagar",
                "osm_key": "boundary",
                "osm_value": "administrative",
                "city": "Bengaluru",
            },
            "Indiranagar",
        ),
        ({"name": "No. 7", "osm_key": "place", "osm_value": "house"}, None),
        ({"name": "Mall", "locality": "Ward 174", "district": "Adyar"}, "Adyar"),
        ({"name": "Mall", "district": "L Ward", "city": "Mumbai"}, "Mumbai"),
    ],
)
def test_the_public_area_is_never_a_street_or_a_house(hit: dict[str, Any], area: str) -> None:
    geo, _ = _geocoder(_hits({"point": MALL["point"], "countrycode": "IN", **hit}))
    assert geo.search("abc", None, 5)[0].area == area


def test_a_pin_is_not_given_the_name_of_the_shop_next_door() -> None:
    geo, _ = _geocoder(_hits(MALL))
    at_pin = geo.reverse(HERE)
    assert at_pin is not None
    assert at_pin.label.startswith("Hosur Road, Koramangala 7th Block")  # no mall, no door number
    road = {**MALL, "name": "8th Main Road", "osm_key": "highway", "street": ""}
    geo, _ = _geocoder(_hits(road))
    on_road = geo.reverse(HERE)
    assert on_road is not None and on_road.label.startswith("8th Main Road, Koramangala")


def test_places_in_this_city_come_before_famous_ones_far_away() -> None:
    mumbai = {**MALL, "name": "Mumbai Mall", "point": {"lat": 19.08, "lng": 72.88}}
    second = {**MALL, "name": "Second Mall"}
    geo, _ = _geocoder(_hits(mumbai, MALL, second))

    def names(near: GeoPoint | None) -> list[str]:
        return [a.label.split(",")[0] for a in geo.search("mall", near, 5)]

    assert names(HERE) == ["Forum Mall", "Second Mall", "Mumbai Mall"]
    assert names(None) == ["Mumbai Mall", "Forum Mall", "Second Mall"]  # the vendor's order


def test_odd_spaces_in_map_data_do_not_make_an_address_repeat_itself() -> None:
    odd = {**MALL, "locality": "Koramangala\u00a07th  Block", "district": "Koramangala 7th Block"}
    geo, _ = _geocoder(_hits(odd))
    assert geo.search("mall", None, 5)[0].label.count("Koramangala 7th Block") == 1


# ---------------------------------------------------------------- when the vendor misbehaves
def _status(code: int) -> Callable[[httpx.Request], httpx.Response]:
    return lambda _r: httpx.Response(code, json={"message": "no"})


def _timeout(request: httpx.Request) -> httpx.Response:
    raise httpx.ReadTimeout(f"timed out: {request.url}", request=request)


@pytest.mark.parametrize(
    ("answer", "error", "reverse_tries"),
    [
        (_timeout, MapsUnavailable, 2),
        (_status(500), MapsUnavailable, 2),
        (_status(401), MapsUnavailable, 1),  # a bad key: asking again can't help
        (_status(429), MapsBusy, 1),  # credits used up: asking again costs more
        (lambda _r: httpx.Response(200, text="<html>"), MapsUnavailable, 1),
        (lambda _r: httpx.Response(200, json=[]), MapsUnavailable, 1),
        (_hits({"countrycode": "IN", "point": None}), MapsUnavailable, 1),
        (_hits({"countrycode": "IN", "point": {"lat": 999, "lng": 0}}), MapsUnavailable, 1),
    ],
)
def test_every_vendor_failure_becomes_our_error(
    answer: Any, error: type[Exception], reverse_tries: int
) -> None:
    geo, seen = _geocoder(answer)
    with pytest.raises(error):
        geo.reverse(HERE)
    assert len(seen) == reverse_tries
    seen.clear()
    with pytest.raises(error):
        geo.search("Forum Mall", None, 5)
    assert len(seen) == 1  # never retried: the next letter replaces it


def test_after_repeated_failures_the_vendor_is_left_alone_and_the_error_stays_ours() -> None:
    """An open breaker must not escape: the app would answer "payments are busy"."""
    geo, seen = _geocoder(_status(500), CircuitBreaker("t", failure_threshold=2))
    for _ in range(4):
        with pytest.raises(MapsUnavailable):
            geo.search("abc", None, 5)
    assert len(seen) == 2


@pytest.mark.parametrize("answer", [_timeout, _status(500), _status(401), _status(429)])
def test_key_text_and_position_never_reach_the_logs_or_the_error(
    answer: Any, caplog: pytest.LogCaptureFixture
) -> None:
    geo, _ = _geocoder(answer)
    with caplog.at_level(logging.WARNING), pytest.raises((MapsUnavailable, MapsBusy)) as err:
        geo.search("Forum Mall", HERE, 5)
    assert caplog.records  # it was logged ...
    written = " ".join(str(vars(r)) for r in caplog.records) + repr(err.value)
    for secret in (KEY, "Forum", "12.9352", "77.6245"):
        assert secret not in written  # ... without any of these
    assert err.value.__cause__ is None


# ---------------------------------------------------------------- settings
def test_without_a_provider_the_answer_is_clear_and_nothing_is_invented() -> None:
    maps = build_maps(replace(get_settings(), map_geocoding_provider="none"), NO_DB, "v", NO_DB)
    with pytest.raises(MapsUnavailable):
        maps.search_address("Forum Mall", None)
    with pytest.raises(MapsUnavailable):
        maps.address_at(HERE)


def test_graphhopper_without_a_key_stops_at_startup() -> None:
    cfg = replace(get_settings(), map_geocoding_provider="graphhopper", graphhopper_api_key=" ")
    with pytest.raises(ValueError, match="GRAPHHOPPER_API_KEY"):
        build_maps(cfg, NO_DB, "v", NO_DB)
    with pytest.raises(InsecureConfiguration, match="GRAPHHOPPER_API_KEY"):
        replace(cfg, app_env="staging").assert_safe_for_environment()


def test_an_unknown_provider_name_is_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("MAP_GEOCODING_PROVIDER", "gogle")
    get_settings.cache_clear()
    try:
        with pytest.raises(ValueError, match="MAP_GEOCODING_PROVIDER"):
            get_settings()
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()


# ---------------------------------------------------------------- slots
def test_a_slow_vendor_cannot_take_every_api_thread() -> None:
    slots = CallSlots(size=1, wait_seconds=0.01)
    started, finish = threading.Event(), threading.Event()

    def slow() -> None:
        started.set()
        finish.wait(5)

    holder = threading.Thread(target=lambda: slots.run(slow))
    holder.start()
    try:
        assert started.wait(5)
        with pytest.raises(MapsBusy):
            slots.run(lambda: None)
    finally:
        finish.set()
        holder.join(5)
    assert slots.run(lambda: "free again") == "free again"


def test_a_failed_call_gives_its_slot_back() -> None:
    maps = MapsServices(NoGeocoding(), NO_WORKERS, NO_JOBS, CallSlots(size=1, wait_seconds=0.01))
    for _ in range(3):
        with pytest.raises(MapsUnavailable):  # never MapsBusy
            maps.address_at(HERE)


# ---------------------------------------------------------------- endpoints
class StandIn:
    def __init__(self) -> None:
        self.asked: list[Any] = []
        self.found = [
            Address(f"Place {n}, Bengaluru", "Bengaluru", GeoPoint(12.9, 77.6))
            for n in (1, 1, 2, 3, 4, 5, 6)
        ]

    def search(self, text: str, near: GeoPoint | None, limit: int) -> list[Address]:
        self.asked.append((text, near))
        return self.found[:limit]

    def reverse(self, point: GeoPoint) -> Address | None:
        self.asked.append(point)
        return self.found[0] if self.found else None


class Tokens:
    def verify(self, token: str) -> tuple[uuid.UUID, frozenset[str]]:
        return uuid.uuid4(), frozenset()


@pytest.fixture
def api() -> tuple[TestClient, StandIn]:
    app = create_app(replace(get_settings(), app_env="test", redis_url=""))
    provider = StandIn()
    app.state.maps = MapsServices(provider, NO_WORKERS, NO_JOBS)
    app.state.token_verifier = Tokens()
    return TestClient(app, headers={"Authorization": "Bearer x"}), provider


def test_suggestions_are_at_most_five_different_rows(api: tuple[TestClient, StandIn]) -> None:
    client, provider = api
    r = client.get("/v1/geocoding/autocomplete", params={"q": "  place ", "lat": 12.9, "lng": 77.6})
    assert r.status_code == 200, r.text
    labels = [i["label"] for i in r.json()["items"]]
    assert labels == [f"Place {n}, Bengaluru" for n in (1, 2, 3, 4, 5)]
    assert provider.asked == [("place", GeoPoint(12.9, 77.6))]
    assert "OpenStreetMap" in r.json()["attribution"]


def test_address_at_a_point_and_at_an_empty_one(api: tuple[TestClient, StandIn]) -> None:
    client, provider = api
    where = {"lat": 12.9, "lng": 77.6}
    r = client.get("/v1/geocoding/reverse", params=where).json()
    assert (r["address"], r["area"]) == ("Place 1, Bengaluru", "Bengaluru")
    provider.found = []
    r = client.get("/v1/geocoding/reverse", params=where)
    assert r.status_code == 200 and r.json()["address"] is None and r.json()["area"] is None


@pytest.mark.parametrize(
    ("path", "params"),
    [
        ("autocomplete", {}),
        ("autocomplete", {"q": "ab"}),
        ("autocomplete", {"q": "  a  "}),  # spaces don't count
        ("autocomplete", {"q": "x" * 121}),
        ("autocomplete", {"q": "mall", "lat": 12.9}),
        ("autocomplete", {"q": "mall", "lat": 91, "lng": 0}),
        ("reverse", {"lat": 12.9}),
        ("reverse", {"lat": 12.9, "lng": 181}),
        ("reverse", {"lat": "nan", "lng": "nan"}),
    ],
)
def test_bad_input_costs_no_provider_call(
    api: tuple[TestClient, StandIn], path: str, params: dict[str, Any]
) -> None:
    client, provider = api
    assert client.get(f"/v1/geocoding/{path}", params=params).status_code == 422
    assert provider.asked == []


@pytest.mark.parametrize("path", ["autocomplete?q=mall", "reverse?lat=12.9&lng=77.6"])
def test_sign_in_is_required(api: tuple[TestClient, StandIn], path: str) -> None:
    client, provider = api
    r = client.get(f"/v1/geocoding/{path}", headers={"Authorization": ""})
    assert r.status_code == 401 and provider.asked == []


def test_an_outage_is_503_about_maps_not_payments(api: tuple[TestClient, StandIn]) -> None:
    client, _ = api
    geo, _seen = _geocoder(_status(500), CircuitBreaker("t", failure_threshold=1))
    client.app.state.maps = MapsServices(geo, NO_WORKERS, NO_JOBS)  # type: ignore[attr-defined]
    for _ in range(2):  # the failure itself, then the open breaker
        r = client.get("/v1/geocoding/autocomplete", params={"q": "mall"})
        assert (r.status_code, r.json()["code"]) == (503, "MAPS_UNAVAILABLE")
        assert r.headers["content-type"] == "application/problem+json"
