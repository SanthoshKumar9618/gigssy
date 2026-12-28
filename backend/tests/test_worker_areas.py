"""Workers per map area (maps M4): a client learns how many are around, never where one is."""

from __future__ import annotations

import math
import random
import uuid
from collections.abc import Iterator
from typing import Any

import pytest

from gigssy.modules.identity.application.use_cases import LEGAL_VERSION
from gigssy.modules.maps.application.use_cases import Categories, WorkerAreas
from gigssy.modules.maps.domain.models import (
    MAX_SIDE,
    BoundingBox,
    CellCount,
    InvalidMapPoint,
    MapAreaTooLarge,
    cells_in,
    worker_area,
    worker_cell_size,
)
from gigssy.modules.maps.infra.postgres import WORKER_COUNTS_SQL, worker_counts_params
from gigssy.shared.map_grid import CellRange
from tests.test_notifications import _alerts_at, _client, _sql, _user, needs_db


# ---------------------------------------------------------------- grid rules
def test_squares_halve_with_zoom_and_never_get_smaller_than_2_km() -> None:
    assert [worker_cell_size(z) for z in (9, 10.9, 11, 12, 13, 18, 24)] == [
        0.16, 0.08, 0.04, 0.02, 0.02, 0.02, 0.02,
    ]  # fmt: skip
    for zoom in (0, 8.99, math.nan):
        with pytest.raises(MapAreaTooLarge):
            worker_cell_size(zoom)


def test_too_large_areas_are_refused() -> None:
    cells_in(BoundingBox(77.401, 12.801, 77.78, 13.18), 0.02)  # 19 x 19
    with pytest.raises(MapAreaTooLarge):
        cells_in(BoundingBox(77.4, 12.8, 77.9, 13.3), 0.02)  # more than 400 squares
    with pytest.raises(MapAreaTooLarge):  # few squares, but too wide
        cells_in(BoundingBox(70, 12.801, 70 + 0.02 * (MAX_SIDE + 1), 12.802), 0.02)


@pytest.mark.parametrize(
    "box",
    [
        (77.7, 12.9, 77.5, 13.0), (77.5, 13.0, 77.7, 12.9), (77.5, 12.9, 77.5, 13.0),
        (-181, 0, 1, 1), (0, 0, 1, 86), (math.nan, 0, 1, 1), (0, 0, math.inf, 1),
    ],
)  # fmt: skip
def test_bad_boxes(box: tuple[float, float, float, float]) -> None:
    with pytest.raises(InvalidMapPoint):
        BoundingBox(*box)


def test_bands_hide_small_groups_and_exact_numbers() -> None:
    def band(n: int) -> str | None:
        area = worker_area(CellCount(0, 0, n), 0.02)
        return area and area.count_band

    assert [band(n) for n in (0, 1, 2)] == [None, None, None]
    assert [band(n) for n in (3, 4, 5, 9, 10, 19, 20, 49, 50, 4000)] == [
        "3+", "3+", "5+", "5+", "10+", "10+", "20+", "20+", "50+", "50+",
    ]  # fmt: skip


# ---------------------------------------------------------------- shared answers
class _Counts:
    def __init__(self, own_view: bool) -> None:
        self.own_view = own_view
        self.calls = 0

    def count(self, cells: CellRange, viewer: uuid.UUID, categories: Categories) -> list[CellCount]:
        self.calls += 1
        return [CellCount(cells.row_from, cells.col_from, 7)]

    def sees_own_view(self, viewer: uuid.UUID) -> bool:
        return self.own_view


class _Cache(dict[str, Any]):
    def set(self, key: str, value: Any, ttl: int) -> None:
        self[key] = value


BLR = BoundingBox(77.5, 12.9, 77.6, 13.0)


def test_answers_are_shared_between_viewers_and_keep_filters_apart() -> None:
    counts, cache = _Counts(own_view=False), _Cache()
    areas = WorkerAreas(counts, cache)
    first = areas.find(BLR, 12, uuid.uuid4(), None)
    assert first == areas.find(BLR, 12, uuid.uuid4(), None)
    assert counts.calls == 1
    areas.find(BLR, 12, uuid.uuid4(), ("delivery",))
    areas.find(BLR, 11, uuid.uuid4(), None)
    assert counts.calls == 3


def test_a_viewer_with_a_spot_never_uses_or_fills_the_shared_copy() -> None:
    counts, cache = _Counts(own_view=True), _Cache()
    areas = WorkerAreas(counts, cache)
    areas.find(BLR, 12, uuid.uuid4(), None)
    areas.find(BLR, 12, uuid.uuid4(), None)
    assert counts.calls == 2
    assert cache == {}


# ---------------------------------------------------------------- endpoint, real database
_workers: list[uuid.UUID] = []


@pytest.fixture(autouse=True)
def _nobody_left_active() -> Iterator[None]:
    """Rows stay in the local database: a later run must not count today's workers."""
    yield
    if _workers:
        _sql("delete from chat.presence where user_id = any($1::uuid[])", _workers)
        _workers.clear()


def _square() -> tuple[float, float]:
    """South-west corner of a random 0.16 degree square in the sea, so all sizes line up."""
    return random.randint(300, 420) * 0.16 - 90, random.randint(1490, 1540) * 0.16 - 180


def _seen(who: dict[str, Any], days_ago: float = 0) -> None:
    _sql(
        "insert into chat.presence (user_id, last_seen_at) "
        "values ($1, now() - make_interval(secs => $2)) "
        "on conflict (user_id) do update set last_seen_at = excluded.last_seen_at",
        uuid.UUID(who["user_id"]),
        days_ago * 86400,
    )


def _worker(client: Any, lat: float, lng: float) -> dict[str, Any]:
    who = _user(client, "Ravi Worker")
    r = client.put("/v1/me/roles", json={"roles": ["freelancer"]}, headers=who["auth"])
    assert r.status_code == 200, r.text
    _alerts_at(client, who, lat, lng)
    _seen(who)
    _workers.append(uuid.UUID(who["user_id"]))
    return who


def _ask(client: Any, who: dict[str, Any], box: tuple[float, ...], **params: Any) -> Any:
    query = {"kind": "workers", "bbox": ",".join(map(str, box)), "zoom": 12, **params}
    return client.get("/v1/maps/clusters", params=query, headers=who["auth"])


def _cells(client: Any, who: dict[str, Any], box: tuple[float, ...], **params: Any) -> Any:
    r = _ask(client, who, box, **params)
    assert r.status_code == 200, r.text
    return r.json()["cells"]


@needs_db
def test_two_workers_stay_hidden_and_the_third_shows_a_band_at_the_middle() -> None:
    with _client() as client:
        lat, lng = _square()
        viewer = _user(client, "Asha Client")
        box = (lng, lat, lng + 0.15, lat + 0.15)
        _worker(client, lat + 0.001, lng + 0.001)
        _worker(client, lat + 0.002, lng + 0.003)
        assert _cells(client, viewer, box) == []
        _worker(client, lat + 0.004, lng + 0.001)
        middle = {
            "lat": round(lat + 0.01, 5),
            "lng": round(lng + 0.01, 5),
            "count_band": "3+",
            "count": None,
        }
        assert _cells(client, viewer, box) == [middle]
        # Zoomed all the way in the square stays as wide.
        assert _cells(client, viewer, (lng, lat, lng + 0.002, lat + 0.002), zoom=20) == [middle]


@needs_db
def test_moving_the_box_never_changes_a_square() -> None:
    """The attack: slide the edge of the box past a worker and see which count drops."""
    with _client() as client:
        lat, lng = _square()
        viewer = _user(client, "Asha Client")
        # Spread to the corners of one 0.02 square, where a cut box would lose them.
        for dy, dx in ((0.0002, 0.0002), (0.0198, 0.0198), (0.0002, 0.0198), (0.0198, 0.0002)):
            _worker(client, lat + dy, lng + dx)
        _worker(client, lat + 0.01, lng + 0.01)
        want = [
            {
                "lat": round(lat + 0.01, 5),
                "lng": round(lng + 0.01, 5),
                "count_band": "5+",
                "count": None,
            }
        ]
        for step in range(1, 10):
            cut = step * 0.002
            for box in (
                (lng + cut, lat + 0.001, lng + 0.03, lat + 0.03),
                (lng - 0.03, lat - 0.03, lng + cut, lat + cut),
                (lng + cut, lat + cut, lng + cut + 0.0001, lat + cut + 0.0001),
            ):
                assert _cells(client, viewer, box) == want, box


@needs_db
def test_workers_at_the_curved_edge_of_a_wide_box_are_counted() -> None:
    """A geography box has great-circle edges: its south edge bulges by more than a square's
    corner here. Without the margin these three would be missing."""
    with _client() as client:
        lat, lng = _square()
        viewer = _user(client, "Asha Client")
        width = 0.16 * (MAX_SIDE - 1)
        for i in range(3):
            _worker(client, lat + 0.001, lng + width / 2 + i * 0.001)
            _worker(client, lat + 0.159, lng + width / 2 + i * 0.001)
        box = (lng + 0.01, lat + 0.01, lng + width, lat + 0.15)
        assert [c["count_band"] for c in _cells(client, viewer, box, zoom=9)] == ["5+"]


@needs_db
def test_only_people_a_client_could_hire_now_are_counted() -> None:
    with _client() as client:
        lat, lng = _square()
        viewer = _user(client, "Asha Client")
        at = (lat + 0.01, lng + 0.01)
        workers = [_worker(client, *at) for _ in range(3)]
        box = (lng, lat, lng + 0.019, lat + 0.019)
        third = uuid.UUID(workers[2]["user_id"])

        def shown(who: dict[str, Any] = viewer) -> bool:
            return bool(_cells(client, who, box))

        def without(change: str, back: str, *args: object) -> None:
            assert shown(), change
            _sql(change, third, *args)
            assert not shown(), change
            _sql(back, third, *args)
            assert shown(), back

        users = "update identity.users set {} where id = $1"
        without(users.format("kyc_status = 'none'"), users.format("kyc_status = 'verified'"))
        without(users.format("status = 'suspended'"), users.format("status = 'active'"))
        without(
            "delete from identity.user_roles where user_id = $1 and role = 'freelancer'",
            "insert into identity.user_roles (user_id, role) values ($1, 'freelancer')",
        )
        consent = (
            "update identity.consents set version = {} where user_id = $1 and purpose = 'privacy'"
        )
        without(consent.format("'2026-12'"), consent.format(f"'{LEGAL_VERSION}'"))
        _seen(workers[2], days_ago=7.1)
        assert not shown()
        _seen(workers[2], days_ago=6.9)
        assert shown()

        assert not shown(workers[0])  # nobody counts themselves

        r = client.put(
            "/v1/me/notification-prefs",
            json={"alert_lat": None, "alert_lng": None},
            headers=workers[2]["auth"],
        )
        assert r.status_code == 200, r.text
        assert not shown()  # spot removed = not counted


@needs_db
def test_blocking_someone_tells_nothing_about_where_they_are() -> None:
    """The attack: block a worker and see which square drops. With exactly 3, one less hides it."""
    with _client() as client:
        lat, lng = _square()
        viewer = _user(client, "Asha Client")
        workers = [_worker(client, lat + 0.01, lng + 0.01) for _ in range(3)]
        box = (lng, lat, lng + 0.019, lat + 0.019)
        before = _cells(client, viewer, box)
        assert [c["count_band"] for c in before] == ["3+"]
        for who, whom in ((viewer, workers[0]), (workers[1], viewer)):  # either way round
            r = client.post(
                "/v1/blocks", json={"blocked_user_id": whom["user_id"]}, headers=who["auth"]
            )
            assert r.status_code < 300, r.text
            assert _cells(client, viewer, box) == before


@needs_db
def test_category_counts_matching_workers_and_those_open_to_all() -> None:
    with _client() as client:
        lat, lng = _square()
        viewer = _user(client, "Asha Client")
        workers = [_worker(client, lat + 0.01, lng + 0.01) for _ in range(3)]
        skill = "insert into identity.user_skills (user_id, category_code) values ($1, $2)"
        _sql(skill, uuid.UUID(workers[0]["user_id"]), "delivery")
        box = (lng, lat, lng + 0.019, lat + 0.019)
        assert _cells(client, viewer, box, category="delivery") != []
        assert _cells(client, viewer, box, category="tuition") == []
        assert _cells(client, viewer, box, category="tuition,delivery") != []


@needs_db
def test_answer_holds_nothing_about_a_person_and_needs_sign_in() -> None:
    with _client() as client:
        lat, lng = _square()
        viewer = _user(client, "Asha Client")
        for _ in range(3):
            _worker(client, lat + 0.0123, lng + 0.0123)
        r = _ask(client, viewer, (lng, lat, lng + 0.019, lat + 0.019))
        assert (r.json()["jobs"], r.json()["more_jobs"]) == ([], False)
        assert set(r.json()["cells"][0]) == {"lat", "lng", "count_band", "count"}
        assert r.json()["cells"][0]["count"] is None
        for word in ("Ravi", "user", str(round(lat + 0.0123, 4))):
            assert word not in r.text
        nobody = {"auth": {}}
        assert _ask(client, nobody, (lng, lat, lng + 0.01, lat + 0.01)).status_code == 401


@needs_db
def test_requests_the_app_must_correct() -> None:
    with _client() as client:
        viewer = _user(client, "Asha Client")
        good = (77.5, 12.9, 77.6, 13.0)
        for box, zoom in ((good, 8), ((70.0, 10.0, 80.0, 20.0), 12)):
            r = _ask(client, viewer, box, zoom=zoom)
            assert (r.status_code, r.json()["code"]) == (422, "MAP_AREA_TOO_LARGE")
        for text in ("1,2,3", "a,b,c,d", "nan,1,2,3", "77.6,12.9,77.5,13.0"):
            r = _ask(client, viewer, (text,))
            assert (r.status_code, r.json()["code"]) == (422, "INVALID_MAP_POINT"), text
        assert _ask(client, viewer, good, kind="people").status_code == 422
        assert _ask(client, viewer, good, category="x' or 1=1").status_code == 422


@needs_db
def test_the_query_can_use_the_spatial_index() -> None:
    from sqlalchemy import text

    from gigssy.config import get_settings
    from gigssy.shared.db import create_sync_db_engine

    params = worker_counts_params(cells_in(BLR, 0.02), uuid.uuid4(), None, LEGAL_VERSION)
    engine = create_sync_db_engine(get_settings().database_url)
    try:
        with engine.connect() as conn:
            conn.execute(text("SET LOCAL enable_seqscan = off"))  # a test table is tiny
            plan = conn.execute(text("EXPLAIN " + WORKER_COUNTS_SQL), params).scalars().all()
            conn.rollback()
    finally:
        engine.dispose()
    assert "preferences_alert_geo" in "\n".join(plan)
