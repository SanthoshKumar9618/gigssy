"""Admin-managed categories (11 Dec 2026): 21 seeded pilot categories, created with their
prices, turned on/off by admins, and read by the app from ``GET /v1/meta``.

Categories made here get a ``zz_cat_`` code. One that a gig was posted in can't be deleted
(the gig points at it), so it is turned off instead and stays out of the app's list.
"""

from __future__ import annotations

import random
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from tests.test_refunds import _user
from tests.test_unlocks import _client, _db_ready, _sql

pytestmark = pytest.mark.skipif(not _db_ready(), reason="no Postgres with the Gigssy schema")

SEEDED = {  # code -> needs a police check (sql/gigssy_schema.sql + migration 0015)
    "driving": True, "tuition": True, "event_staff": False, "delivery": False,
    "senior_tech": True, "dog_walking": False, "other": False,
    "catering": False, "lifeguard": True, "security_guard": True, "house_cleaning": True,
    "home_cook": True, "movers_helper": False, "warehouse": False, "promoter": False,
    "retail_staff": False, "office_help": False, "photo_video": False, "decoration": False,
    "handyman": True, "gardening": False,
}  # fmt: skip


def _suffix() -> str:
    return "".join(random.choices("abcdefghijklmnopqrstuvwxyz", k=8))


@pytest.fixture
def made() -> Iterator[list[str]]:
    """Codes created by a test. Deleted afterwards, or turned off if a gig uses them."""
    codes: list[str] = []
    yield codes
    for code in codes:
        if _sql("select 1 from jobs.jobs where category_code = $1 limit 1", code):
            _sql("update kernel.categories set is_active = false where code = $1", code)
            continue
        _sql("delete from payments.price_book where category_code = $1", code)
        _sql("delete from kernel.categories where code = $1", code)


def _create(client: Any, who: dict[str, Any], made: list[str], **body: Any) -> Any:
    code = body.setdefault("code", f"zz_cat_{_suffix()}")
    body.setdefault("name", f"Test category {code[-8:]}")
    body.setdefault("reason", "category test")
    made.append(code)
    return client.post("/admin/v1/categories", json=body, headers=who["auth"])


def _post_gig(client: Any, who: dict[str, Any], category: str) -> Any:
    start = datetime.now(UTC) + timedelta(days=1)
    return client.post(
        "/v1/jobs",
        json={
            "category_code": category,
            "title": "Weekend pool duty",
            "description": "Watch the pool from 7 am to 1 pm.",
            "pay_amount_paise": 120000,
            "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(hours=6)).isoformat(),
            "lat": -25.5,
            "lng": 60.5,
            "area_label": "Whitefield",
            "address": "Clubhouse, Palm Meadows, Whitefield",
        },
        headers=who["auth"],
    )


def test_meta_lists_the_21_seeded_categories_with_their_unlock_price() -> None:
    with _client() as client:
        meta = client.get("/v1/meta").json()
    by_code = {c["code"]: c for c in meta["categories"]}
    assert set(SEEDED) <= set(by_code)
    for code, police in SEEDED.items():
        assert by_code[code]["requires_police_check"] is police, code
        assert by_code[code]["unlock_paise"] == (4900 if police else 2900), code
    seeded_order = [c["code"] for c in meta["categories"] if c["code"] in SEEDED]
    assert seeded_order[:3] == ["driving", "tuition", "event_staff"]
    assert seeded_order[-1] == "other"  # the fallback stays last
    assert by_code["lifeguard"]["name"] == "Lifeguard (swimming pools)"
    assert "baby_care" not in by_code  # owner: no child care on the platform
    # every seeded category is fully priced, boosts too
    unpriced = _sql(
        "select c.code, k.kind from kernel.categories c cross join "
        "(values ('unlock'), ('boost_urgent'), ('boost_wide')) k(kind) "
        "where c.code = any($1::text[]) and not exists (select 1 from payments.price_book p "
        "where p.category_code = c.code and p.kind = k.kind)",
        list(SEEDED),
    )
    assert unpriced == []


def test_admin_adds_a_category_with_prices_and_it_works_at_once(made: list[str]) -> None:
    with _client() as client:
        admin = _user(client, "Cat Admin", "admin")
        reviewer = _user(client, "Cat Reviewer", "reviewer")
        client_user = _user(client, "Pool Owner")

        assert _create(client, reviewer, made).status_code == 403  # staff may look, not change
        assert client.get("/admin/v1/categories", headers=client_user["auth"]).status_code == 403

        r = _create(client, admin, made, requires_police_check=True, sort_order=76)
        assert r.status_code == 201, r.text
        c = r.json()
        code = c["code"]
        assert (c["unlock_paise"], c["boost_urgent_paise"], c["boost_wide_paise"]) == (
            4900,
            4900,
            2900,
        )
        assert c["is_active"] and c["open_jobs"] == 0

        # in the app's list right away, with its price
        meta = {x["code"]: x for x in client.get("/v1/meta").json()["categories"]}
        assert meta[code]["unlock_paise"] == 4900

        # a gig can be posted in it right away (the 5-minute cache refreshes on a miss)
        posted = _post_gig(client, client_user, code)
        assert posted.status_code == 201, posted.text

        listed = next(
            x
            for x in client.get("/admin/v1/categories", headers=reviewer["auth"]).json()
            if x["code"] == code
        )
        assert listed["open_jobs"] == 1

        again = _create(client, admin, made, code=code, name="Another name entirely")
        assert again.status_code == 409 and again.json()["code"] == "CATEGORY_EXISTS"
        same_name = _create(client, admin, made, name=c["name"].upper())
        assert same_name.status_code == 409 and same_name.json()["code"] == "CATEGORY_EXISTS"

        audit = _sql(
            "select data from ops.audit_log where action = 'category.create' "
            "and data->>'code' = $1",
            code,
        )
        assert len(audit) == 1


def test_given_prices_are_used(made: list[str]) -> None:
    with _client() as client:
        admin = _user(client, "Cat Admin Two", "admin")
        r = _create(
            client, admin, made, unlock_paise=3900, boost_urgent_paise=5900, boost_wide_paise=1900
        )
        assert r.status_code == 201, r.text
        c = r.json()
        assert (c["unlock_paise"], c["boost_urgent_paise"], c["boost_wide_paise"]) == (
            3900,
            5900,
            1900,
        )
        bad = _create(client, admin, made, unlock_paise=50)
        assert bad.status_code == 422


def test_turned_off_category_leaves_the_app_and_takes_no_new_gigs(made: list[str]) -> None:
    with _client() as client:
        admin = _user(client, "Cat Admin Three", "admin")
        poster = _user(client, "Gig Poster")
        code = _create(client, admin, made).json()["code"]
        assert _post_gig(client, poster, code).status_code == 201

        off = client.patch(
            f"/admin/v1/categories/{code}",
            json={"is_active": False, "reason": "pausing it"},
            headers=admin["auth"],
        )
        assert off.status_code == 200, off.text
        assert off.json()["is_active"] is False and off.json()["open_jobs"] == 1

        assert code not in {x["code"] for x in client.get("/v1/meta").json()["categories"]}
        refused = _post_gig(client, poster, code)
        assert refused.status_code == 422 and refused.json()["code"] == "CATEGORY_CLOSED"

        nothing = client.patch(
            f"/admin/v1/categories/{code}",
            json={"is_active": False, "reason": "again"},
            headers=admin["auth"],
        )
        assert nothing.status_code == 422 and nothing.json()["code"] == "INVALID_CATEGORY"

        audit = _sql(
            "select data from ops.audit_log where action = 'category.update' "
            "and data->>'code' = $1",
            code,
        )
        assert len(audit) == 1
        assert audit[0]["data"] is not None


def test_rename_police_rule_and_the_fallback_stays_on(made: list[str]) -> None:
    with _client() as client:
        admin = _user(client, "Cat Admin Four", "admin")
        code = _create(client, admin, made).json()["code"]
        new_name = f"Renamed {code[-8:]}"
        r = client.patch(
            f"/admin/v1/categories/{code}",
            json={"name": new_name, "requires_police_check": True, "reason": "clearer name"},
            headers=admin["auth"],
        )
        assert r.status_code == 200, r.text
        assert (r.json()["name"], r.json()["requires_police_check"]) == (new_name, True)

        other = client.patch(
            "/admin/v1/categories/other",
            json={"is_active": False, "reason": "try to hide other"},
            headers=admin["auth"],
        )
        assert other.status_code == 422
        missing = client.patch(
            "/admin/v1/categories/zz_no_such_category",
            json={"is_active": False, "reason": "not there"},
            headers=admin["auth"],
        )
        assert missing.status_code == 404
