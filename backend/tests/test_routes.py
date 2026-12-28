"""The way from a worker to a gig (maps M6b). No real network: GraphHopper is a mock transport,
with answers copied in shape from the live service (22 Dec 2026)."""

from __future__ import annotations

import logging
import uuid
from collections.abc import Callable
from dataclasses import replace
from typing import Any

import httpx
import pytest

from gigssy.config import InsecureConfiguration, get_settings
from gigssy.modules.maps.application.use_cases import NoRouting
from gigssy.modules.maps.domain.models import MapsBusy, MapsUnavailable, NoRoute, Route, rough_km
from gigssy.modules.maps.infra.graphhopper import GraphHopperRouter
from gigssy.modules.maps.infra.wiring import build_maps
from gigssy.shared.kernel import GeoPoint
from gigssy.shared.rate_limit import ROUTES, pick_rule
from gigssy.shared.resilience import CircuitBreaker
from tests.test_address_access import _open_client, _views
from tests.test_jobs import _apply, _client, _post, _spot, _sql, _user
from tests.test_notifications import needs_db

KEY = "test-key-never-logged"
START, END = GeoPoint(12.9756, 77.6066), GeoPoint(12.9345, 77.6113)
ROAD = [[77.60658, 12.975522], [77.608078, 12.975154], [77.611516, 12.934227]]
PATH = {"distance": 5605.897, "time": 855585, "points": {"type": "LineString", "coordinates": ROAD}}

type Answer = Callable[[httpx.Request], httpx.Response]


def _router(
    answer: Answer, breaker: CircuitBreaker | None = None
) -> tuple[GraphHopperRouter, list[httpx.Request]]:
    seen: list[httpx.Request] = []

    def handle(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return answer(request)

    http = httpx.Client(transport=httpx.MockTransport(handle))
    return GraphHopperRouter(KEY, http=http, breaker=breaker), seen


def _says(status: int, body: Any) -> Answer:
    return lambda _r: httpx.Response(status, json=body)


def _refusal(kind: str) -> dict[str, Any]:
    hint = {"message": "x", "details": f"com.graphhopper.util.exceptions.{kind}"}
    return {"message": "x", "hints": [hint]}


# ---------------------------------------------------------------- the vendor
def test_asks_lat_lng_and_reads_metres_seconds_and_lng_lat() -> None:
    router, seen = _router(_says(200, {"paths": [PATH]}))
    route = router.route(START, END)
    sent = seen[0].url.params
    assert seen[0].url.path == "/api/1/route"
    assert sent.get_list("point") == ["12.9756,77.6066", "12.9345,77.6113"]
    assert (sent["profile"], sent["points_encoded"]) == ("car", "false")
    assert (route.distance_m, route.duration_s) == (5606, 856)  # the vendor sends milliseconds
    assert route.line[0] == (77.60658, 12.975522) and len(route.line) == 3


@pytest.mark.parametrize(
    "kind", ["PointNotFoundException", "ConnectionNotFoundException", "PointOutOfBoundsException"]
)
def test_no_road_there_is_an_answer_not_a_breakdown(kind: str) -> None:
    router, seen = _router(_says(400, _refusal(kind)))
    for _ in range(8):  # more than the breaker allows failures
        with pytest.raises(NoRoute):
            router.route(START, END)
    assert len(seen) == 8  # asked each time, and never retried


@pytest.mark.parametrize(
    ("answer", "error", "calls"),
    [
        (_says(400, {"message": "For your account the profile can only be ..."}), None, 1),
        (_says(401, {"message": "Wrong credentials"}), None, 1),
        (_says(500, {}), None, 2),
        (_says(200, {"paths": []}), None, 1),
        (_says(200, {"paths": [{"distance": 1}]}), None, 1),
        (lambda _r: httpx.Response(200, text="<html>"), None, 1),
        (_says(429, {}), MapsBusy, 1),
    ],
)
def test_every_other_answer_is_maps_unavailable_or_busy(
    answer: Answer, error: type[Exception] | None, calls: int
) -> None:
    router, seen = _router(answer)
    with pytest.raises(error or MapsUnavailable):
        router.route(START, END)
    assert len(seen) == calls


def test_after_five_failures_it_stops_asking_and_logs_no_key_or_position(
    caplog: pytest.LogCaptureFixture,
) -> None:
    def dead(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout(f"timed out: {request.url}", request=request)

    router, seen = _router(dead, CircuitBreaker("t"))
    with caplog.at_level(logging.DEBUG, logger="gigssy"):
        for _ in range(6):
            with pytest.raises(MapsUnavailable) as err:
                router.route(START, END)
            assert KEY not in str(err.value)
    assert len(seen) == 5
    logged = " ".join(str(r.__dict__) for r in caplog.records if r.name.startswith("gigssy"))
    assert "routing_unavailable" in logged
    assert KEY not in logged and "12.97" not in logged and "77.6" not in logged


# ---------------------------------------------------------------- settings
def test_off_by_default_and_refuses_a_half_filled_setup(monkeypatch: pytest.MonkeyPatch) -> None:
    no_db: Any = None
    off = build_maps(replace(get_settings(), map_routing_provider="none"), no_db, "v", no_db)
    assert isinstance(off.router, NoRouting)
    with pytest.raises(MapsUnavailable):
        off.router.route(START, END)
    half = replace(
        get_settings(),
        map_geocoding_provider="none",
        map_routing_provider="graphhopper",
        graphhopper_api_key="",
    )
    with pytest.raises(ValueError, match="GRAPHHOPPER_API_KEY"):
        build_maps(half, no_db, "v", no_db)
    with pytest.raises(InsecureConfiguration, match="GRAPHHOPPER_API_KEY"):
        replace(half, app_env="staging").assert_safe_for_environment()
    try:
        monkeypatch.setenv("MAP_ROUTING_PROVIDER", "gogle")
        get_settings.cache_clear()
        with pytest.raises(ValueError, match="MAP_ROUTING_PROVIDER"):
            get_settings()
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()


def test_ten_routes_a_minute() -> None:
    assert pick_rule("POST", "/v1/maps/routes", signed_in=True) is ROUTES and ROUTES.limit == 10


# ---------------------------------------------------------------- the endpoint
class _Road:
    """Stand-in provider that remembers what it was asked."""

    def __init__(self) -> None:
        self.asked: list[tuple[GeoPoint, GeoPoint]] = []

    def route(self, start: GeoPoint, end: GeoPoint) -> Route:
        self.asked.append((start, end))
        return Route(5606, 856, [(start.lng, start.lat), (end.lng, end.lat)])


def _way(client: Any, who: dict[str, Any], job_id: str, lat: float, lng: float) -> Any:
    body = {"job_id": job_id, "lat": lat, "lng": lng}
    return client.post("/v1/maps/routes", json=body, headers=who["auth"])


@needs_db
def test_a_worker_who_sees_the_address_gets_the_way_to_it() -> None:
    lat, lng = _spot()
    with _open_client() as client:
        road = client.app.state.maps.router = _Road()
        worker = _user(client, "Worker")
        job_id = _post(client, _user(client, "Client"), lat, lng)
        r = _way(client, worker, job_id, lat + 0.03, lng)
        assert r.status_code == 200, r.text
        got = r.json()
        assert (got["distance_m"], got["duration_s"], len(got["line"])) == (5606, 856, 2)
        assert (got["lat"], got["lng"]) == (pytest.approx(lat), pytest.approx(lng))
        assert "GraphHopper" in got["attribution"] and "OpenStreetMap" in got["attribution"]
        assert len(_views(worker)) == 1  # a route shows the place, so it counts as a view

        # From another city: nobody travels that for a same-day gig, and a call costs money.
        far = _way(client, worker, job_id, lat + 1.6, lng)
        assert (far.status_code, far.json()["code"]) == (422, "NO_ROUTE")
        gone = _way(client, worker, str(uuid.uuid4()), lat, lng)
        assert gone.status_code == 404
        anonymous = client.post("/v1/maps/routes", json={"job_id": job_id, "lat": 1, "lng": 1})
        assert anonymous.status_code == 401
        assert len(road.asked) == 1


@needs_db
def test_whoever_may_not_see_the_address_gets_no_route_and_costs_nothing() -> None:
    lat, lng = _spot()
    with _open_client() as client:
        road = client.app.state.maps.router = _Road()
        owner, blocked = _user(client, "Client"), _user(client, "Blocked")
        job_id = _post(client, owner, lat, lng)
        client.post(
            "/v1/blocks", json={"blocked_user_id": blocked["user_id"]}, headers=owner["auth"]
        )
        for who in (_user(client, "New", kyc=False), blocked):
            r = _way(client, who, job_id, lat + 0.03, lng)
            assert (r.status_code, r.json()["code"]) == (403, "ADDRESS_LOCKED")
            # The refusal must not help to find the place either.
            assert str(round(lat, 2)) not in r.text and str(round(lng, 2)) not in r.text
    assert road.asked == []


@needs_db
def test_switched_off_the_way_opens_with_the_unlock() -> None:
    lat, lng = _spot()
    with _client() as client:
        road = client.app.state.maps.router = _Road()
        owner, worker = _user(client, "Client"), _user(client, "Worker")
        job_id = _post(client, owner, lat, lng)
        app_id = _apply(client, worker, job_id).json()["application_id"]
        client.post(f"/v1/applications/{app_id}/accept", headers=owner["auth"])
        locked = _way(client, worker, job_id, lat + 0.03, lng)
        assert (locked.status_code, locked.json()["code"]) == (403, "ADDRESS_LOCKED")
        assert road.asked == []
        _sql("update jobs.applications set status='unlocked' where id=$1", uuid.UUID(app_id))
        assert _way(client, worker, job_id, lat + 0.03, lng).status_code == 200


def test_rough_distance() -> None:
    assert rough_km(START, END) == pytest.approx(4.6, abs=0.1)
