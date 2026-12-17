"""All-India cities (17 Dec 2026): the seed list, /v1/meta, and each gig's city from its pin."""

from __future__ import annotations

import importlib.util
import math
import uuid
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from gigssy.modules.jobs.application.use_cases import PostJob, PostJobCmd
from gigssy.shared.kernel import DomainError, GeoPoint
from tests.test_leftovers import _client, needs_db

_FILE = Path(__file__).parents[1] / "migrations" / "versions" / "0019_all_india_cities.py"
_spec = importlib.util.spec_from_file_location("m0019", _FILE)
assert _spec is not None and _spec.loader is not None
_m = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_m)
CITIES: list[tuple[str, str, str, float, float]] = _m.CITIES

POINTS = [
    (19.1197, 72.8468, "BOM"),  # Andheri
    (28.6315, 77.2167, "DEL"),  # Connaught Place
    (12.9784, 77.6408, "BLR"),  # Indiranagar
    (13.0418, 80.2341, "MAA"),  # T. Nagar
    (22.5529, 88.3542, "CCU"),  # Park Street
    (17.4401, 78.3489, "HYD"),  # Gachibowli
    (34.1526, 77.5771, "IXL"),
    (11.6234, 92.7265, "IXZ"),
]


def _km(a: tuple[float, float], b: tuple[float, float]) -> float:
    la1, lo1, la2, lo2 = map(math.radians, (*a, *b))
    h = (
        math.sin((la2 - la1) / 2) ** 2
        + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    )
    return 12742 * math.asin(math.sqrt(h))


def test_every_state_and_union_territory_has_a_city_and_rows_are_sane() -> None:
    codes = [c[0] for c in CITIES]
    assert len(set(codes)) == len(codes) and len({c[1] for c in CITIES}) == len(CITIES)
    assert len({c[2] for c in CITIES}) == 36  # 28 states + 8 union territories
    for code, name, state, lat, lng in CITIES:
        assert len(code) == 3 and code.isalpha() and code.isupper()
        assert "'" not in name + state  # formatted into SQL
        assert 6 < lat < 37 and 68 < lng < 98, name


@pytest.mark.parametrize(("lat", "lng", "code"), POINTS)
def test_well_known_places_fall_in_the_right_city(lat: float, lng: float, code: str) -> None:
    assert min(CITIES, key=lambda c: _km((lat, lng), (c[3], c[4])))[0] == code


def _cmd(city: str | None, location: GeoPoint | None) -> PostJobCmd:
    blank: Any = None
    return PostJobCmd(uuid.uuid4(), "delivery", city, "t", blank, 1, blank, blank, "Andheri",
                      location=location)  # fmt: skip


def test_gig_city_comes_from_the_pin_unless_given() -> None:
    post = PostJob(SimpleNamespace(), SimpleNamespace(), nearest_city=lambda lat, lng: "BOM")  # type: ignore[arg-type]
    pin = GeoPoint(19.12, 72.85)
    assert post._city(_cmd(None, pin)) == "BOM"
    assert post._city(_cmd("PNQ", pin)) == "PNQ"
    with pytest.raises(DomainError, match="map pin"):
        post._city(_cmd(None, None))


@needs_db
def test_meta_lists_the_cities_and_the_database_finds_the_nearest() -> None:
    from gigssy.shared.cities import SqlCities

    with _client() as client:
        listed = {c["code"]: c for c in client.get("/v1/meta").json()["cities"]}
        assert {c[0] for c in CITIES} <= set(listed)
        assert listed["COK"]["name"] == "Kochi" and listed["COK"]["state"] == "Kerala"
        cities = SqlCities(client.app.state.identity.session_factory)  # type: ignore[attr-defined]
        for lat, lng, code in POINTS:
            assert cities.nearest(lat, lng) == code
