"""Gigs on the worker's map, and no way to work out a gig's exact place (maps M5)."""

from __future__ import annotations

import math
import random
import uuid
from typing import Any

import pytest

from gigssy.modules.jobs.domain.models import APPROX_DEG, approximate
from gigssy.modules.maps.application.use_cases import JobMap
from gigssy.modules.maps.domain.models import (
    MAX_JOB_PINS,
    BoundingBox,
    CellCount,
    JobFilter,
    JobPin,
    MapAreaTooLarge,
    job_cell_size,
)
from gigssy.shared.kernel import GeoPoint
from gigssy.shared.map_grid import CellRange
from tests.test_jobs import _client, _post, _spot, _sql, _user
from tests.test_notifications import needs_db


# ---------------------------------------------------------------- the approximate point
def test_every_pin_in_a_square_gives_the_same_point_near_it() -> None:
    rnd = random.Random(5)
    for _ in range(300):
        pin = GeoPoint(rnd.uniform(8, 35), rnd.uniform(68, 97))
        spot = approximate(pin)
        dy = (spot.lat - pin.lat) * 111_320
        dx = (spot.lng - pin.lng) * 111_320 * math.cos(math.radians(pin.lat))
        assert math.hypot(dx, dy) < 394
        again = approximate(GeoPoint(spot.lat + 0.0024, spot.lng - 0.0024))
        assert (again.lat, again.lng) == (spot.lat, spot.lng)


def test_map_squares_hold_whole_approximation_squares() -> None:
    for zoom in range(9, 20):
        assert (job_cell_size(zoom) / APPROX_DEG).is_integer()
    assert [job_cell_size(z) for z in (9, 12, 13, 14, 18)] == [0.16, 0.02, 0.01, 0.01, 0.01]
    with pytest.raises(MapAreaTooLarge):
        job_cell_size(8.9)


class _Reader:
    def __init__(self, gigs: int) -> None:
        self.gigs = gigs

    def counts(self, cells: CellRange, viewer: uuid.UUID, only: JobFilter) -> list[CellCount]:
        return [CellCount(cells.row_from, cells.col_from, 1)]

    def pins(
        self, cells: CellRange, viewer: uuid.UUID, only: JobFilter, limit: int
    ) -> list[JobPin]:
        pin = JobPin(uuid.uuid4(), "Desk", "delivery", 1, "day", "normal", "X", GeoPoint(1, 1))
        return [pin] * min(self.gigs, limit)


def test_counts_from_afar_single_gigs_close_by_and_says_when_there_are_more() -> None:
    box, me, everything = BoundingBox(77.5, 12.9, 77.55, 12.95), uuid.uuid4(), JobFilter()
    far = JobMap(_Reader(5)).find(box, 13.9, me, everything)
    assert (len(far.areas), far.areas[0].count, far.pins) == (1, 1, [])
    near = JobMap(_Reader(MAX_JOB_PINS)).find(box, 14, me, everything)
    assert (near.areas, len(near.pins), near.more) == ([], MAX_JOB_PINS, False)
    full = JobMap(_Reader(MAX_JOB_PINS + 1)).find(box, 14, me, everything)
    assert (len(full.pins), full.more) == (MAX_JOB_PINS, True)


# ---------------------------------------------------------------- real database
def _corner() -> tuple[float, float]:
    """South-west corner of the approximation square at a random spot in the sea."""
    lat, lng = _spot()
    mid = approximate(GeoPoint(lat, lng))
    return mid.lat - APPROX_DEG / 2, mid.lng - APPROX_DEG / 2


def _map(client: Any, who: dict[str, Any], lat: float, lng: float, zoom: int, **kw: Any) -> Any:
    box = f"{lng - 0.02},{lat - 0.02},{lng + 0.02},{lat + 0.02}"
    r = client.get(
        "/v1/maps/clusters",
        params={"kind": "jobs", "bbox": box, "zoom": zoom, **kw},
        headers=who["auth"],
    )
    assert r.status_code == 200, r.text
    return r.json()


def _feed(client: Any, who: dict[str, Any], lat: float, lng: float, **kw: Any) -> Any:
    r = client.get("/v1/jobs", params={"lat": lat, "lng": lng, **kw}, headers=who["auth"])
    assert r.status_code == 200, r.text
    return r.json()


@needs_db
def test_nothing_a_stranger_can_ask_changes_when_the_pin_moves_inside_its_square() -> None:
    """The attack: ask for the feed from many places and work out where the circles cross. If every
    answer is the same for two pins in one square, no answer can tell them apart."""
    with _client() as client:
        lat, lng = _corner()
        owner = _user(client, "Kavya Client")
        gig = _post(client, owner, lat + 0.0003, lng + 0.0004)
        # The next page starts after `gig`, so its distance is inside the cursor.
        other = _post(client, owner, lat + 0.03, lng)
        viewer = _user(client, "Arun Freelancer")
        spy = random.Random(9)
        places = [
            (lat + spy.uniform(-0.015, 0.015), lng + spy.uniform(-0.015, 0.015)) for _ in range(12)
        ]

        def everything() -> list[Any]:
            answers: list[Any] = []
            for at in places:
                for radius in (1.0, 1.3, 5.0):
                    page = _feed(client, viewer, *at, radius_km=radius, limit=50)
                    answers.append(
                        [(i["job_id"], i["distance_km"]) for i in page["items"]
                         if i["job_id"] in (gig, other)]
                    )  # fmt: skip
                answers.append(_feed(client, viewer, *at, radius_km=5, limit=1)["next_cursor"])
            for zoom in (9, 12, 13, 14, 18):
                answers.append(_map(client, viewer, lat, lng, zoom))
            detail = client.get(f"/v1/jobs/{gig}", headers=viewer["auth"]).json()
            answers.append((detail["lat"], detail["lng"], detail["address"]))
            return answers

        before = everything()
        assert any(before) and before[-1] == (None, None, None)
        for dy, dx in ((0.0047, 0.0046), (0.0002, 0.0048), (0.0025, 0.0025)):
            _sql(
                "update jobs.jobs set location = "
                "ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography where id = $1",
                uuid.UUID(gig), lng + dx, lat + dy,
            )  # fmt: skip
            assert everything() == before


@needs_db
def test_pins_stand_on_the_approximate_point_and_say_so() -> None:
    with _client() as client:
        lat, lng = _corner()
        owner = _user(client, "Kavya Client")
        pin = GeoPoint(lat + 0.0011, lng + 0.0042)
        gig = _post(client, owner, pin.lat, pin.lng)
        found = _map(client, _user(client, "Arun"), lat, lng, 15)
        assert found["cells"] == [] and found["more_jobs"] is False
        mine = next(j for j in found["jobs"] if j["job_id"] == gig)
        spot = approximate(pin)  # Python and SQL agree
        assert (mine["lat"], mine["lng"]) == (round(spot.lat, 5), round(spot.lng, 5))
        assert mine["approximate"] is True
        assert set(mine) == {
            "job_id", "title", "category", "pay_paise", "pay_unit", "urgency", "area_label",
            "lat", "lng", "approximate",
        }  # fmt: skip


@needs_db
def test_list_and_map_show_the_same_gigs_for_the_same_filters() -> None:
    with _client() as client:
        lat, lng = _corner()
        owner, viewer = _user(client, "Kavya Client"), _user(client, "Arun")
        desk = _post(client, owner, lat, lng)
        sofa = _post(client, owner, lat, lng, title="Carry a sofa", category_code="delivery")
        closed = _post(client, owner, lat, lng)
        client.post(f"/v1/jobs/{closed}/cancel", json={}, headers=owner["auth"])
        _sql("update jobs.jobs set status='cancelled', cancelled_at=now() "
             "where id=$1 and status='open'", uuid.UUID(closed))  # fmt: skip
        blocked = _user(client, "Blocked Client")
        hidden = _post(client, blocked, lat, lng)
        client.post(
            "/v1/blocks", json={"blocked_user_id": blocked["user_id"]}, headers=viewer["auth"]
        )
        ours = {desk, sofa, closed, hidden}

        def both(**kw: Any) -> set[str]:
            listed = {i["job_id"] for i in _feed(client, viewer, lat, lng, limit=50, **kw)["items"]}
            mapped = {j["job_id"] for j in _map(client, viewer, lat, lng, 14, **kw)["jobs"]}
            assert listed & ours == mapped & ours
            return mapped & ours

        assert both() == {desk, sofa}
        assert both(category="delivery") == {sofa}
        assert both(q="sofa") == {sofa}
        several = _map(client, viewer, lat, lng, 14, category="delivery,event_staff")["jobs"]
        assert {desk, sofa} <= {j["job_id"] for j in several}


@needs_db
def test_counts_add_up_at_every_zoom() -> None:
    with _client() as client:
        lat, lng = _corner()
        owner, viewer = _user(client, "Kavya Client"), _user(client, "Arun")
        word = f"Zebra{uuid.uuid4().hex[:8]}"  # only this run's gigs
        for i in range(4):
            _post(client, owner, lat + 0.003 * i, lng + 0.003 * i, title=f"Desk {word}")
        for zoom in (9, 10, 11, 12, 13):
            cells = _map(client, viewer, lat, lng, zoom, q=word)["cells"]
            assert sum(c["count"] for c in cells) == 4, zoom
            assert all(c["count_band"] is None for c in cells)
        assert len(_map(client, viewer, lat, lng, 14, q=word)["jobs"]) == 4


@needs_db
def test_map_queries_can_use_the_spatial_index() -> None:
    from sqlalchemy import text

    from gigssy.config import get_settings
    from gigssy.modules.jobs.domain.models import GigFilter
    from gigssy.modules.jobs.infra.postgres import MAP_COUNTS_SQL, MAP_PINS_SQL, _map_params
    from gigssy.modules.maps.domain.models import cells_in
    from gigssy.shared.db import create_sync_db_engine

    cells = cells_in(BoundingBox(77.5, 12.9, 77.6, 13.0), 0.01)
    params = {**_map_params(cells, GigFilter(), frozenset()), "limit": 201}
    engine = create_sync_db_engine(get_settings().database_url)
    try:
        for sql in (MAP_COUNTS_SQL, MAP_PINS_SQL):
            with engine.connect() as conn:
                conn.execute(text("SET LOCAL enable_seqscan = off"))
                conn.execute(text("SET LOCAL enable_bitmapscan = on"))
                plan = conn.execute(text("EXPLAIN " + sql), params).scalars().all()
                conn.rollback()
            assert "jobs_open_geo" in "\n".join(plan)
    finally:
        engine.dispose()
