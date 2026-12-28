"""B5: admins set boost prices (no code change, no migration).

Uses a throw-away category, so the real price book that other tests rely on is untouched
(except the "every category" test, which schedules far ahead and cleans up after itself).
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


@pytest.fixture
def cat() -> Iterator[str]:
    code = "zz_price_" + "".join(random.choices("abcdefghijklmnopqrstuvwxyz", k=8))
    _sql(
        "insert into kernel.categories (code, name, sort_order) values ($1, 'Pricing test', 999)",
        code,
    )
    _sql(
        "insert into payments.price_book (kind, category_code, amount_paise, valid_from) "
        "values ('boost_urgent', $1, 2900, now() - interval '1 day')",
        code,
    )
    yield code
    _sql("delete from payments.price_book where category_code = $1", code)
    _sql("delete from kernel.categories where code = $1", code)


def _row(listing: list[dict[str, Any]], kind: str, cat: str) -> dict[str, Any]:
    return next(i for i in listing if i["kind"] == kind and i["category"] == cat)


def _change(client: Any, who: dict[str, Any], **body: Any) -> Any:
    body.setdefault("reason", "pilot price test")
    return client.post("/admin/v1/prices", json=body, headers=who["auth"])


def test_admin_changes_a_price_now_and_old_orders_keep_theirs(cat: str) -> None:
    with _client() as client:
        admin = _user(client, "Price Admin", "admin")
        reviewer = _user(client, "Price Reviewer", "reviewer")
        nobody = _user(client, "Plain User")

        listing = client.get("/admin/v1/prices", headers=reviewer["auth"]).json()
        assert _row(listing, "boost_urgent", cat)["current"]["amount_paise"] == 2900
        assert client.get("/admin/v1/prices", headers=nobody["auth"]).status_code == 403

        denied = _change(
            client, reviewer, kind="boost_urgent", category_code=cat, amount_paise=3900
        )
        assert denied.status_code == 403  # viewing is staff, changing money is admin

        r = _change(client, admin, kind="boost_urgent", category_code=cat, amount_paise=3900)
        assert r.status_code == 201, r.text
        assert r.json()["categories"] == [cat]

        # the price the app charges from now on
        prices = client.app.state.payments.prices
        assert prices.current("boost_urgent", cat, datetime.now(UTC)).paise == 3900
        # ...while the old row is ended, not edited: an order from yesterday is still ₹29
        yesterday = datetime.now(UTC) - timedelta(hours=12)
        assert prices.current("boost_urgent", cat, yesterday).paise == 2900
        rows = _sql(
            "select amount_paise, valid_to from payments.price_book "
            "where kind = 'boost_urgent' and category_code = $1 order by valid_from",
            cat,
        )
        assert [x["amount_paise"] for x in rows] == [2900, 3900]
        assert rows[0]["valid_to"] is not None and rows[1]["valid_to"] is None

        audit = _sql(
            "select data from ops.audit_log where action = 'price.change' "
            "and data->>'reason' = 'pilot price test' and data::text like $1 "
            "order by created_at desc limit 1",
            f"%{cat}%",
        )
        assert audit, "every price change is audited"


def test_scheduled_change_can_be_cancelled_and_blocks_a_second_one(cat: str) -> None:
    with _client() as client:
        admin = _user(client, "Sched Admin", "admin")
        when = (datetime.now(UTC) + timedelta(days=7)).isoformat()

        r = _change(
            client, admin, kind="boost_urgent", category_code=cat, amount_paise=1900, starts_at=when
        )
        assert r.status_code == 201, r.text
        row = _row(
            client.get("/admin/v1/prices", headers=admin["auth"]).json(), "boost_urgent", cat
        )
        assert row["current"]["amount_paise"] == 2900
        assert row["scheduled"]["amount_paise"] == 1900

        again = _change(client, admin, kind="boost_urgent", category_code=cat, amount_paise=2500)
        assert again.status_code == 409 and again.json()["code"] == "PRICE_CHANGE_PENDING"

        cancel = client.post(
            "/admin/v1/prices/cancel-scheduled",
            json={"kind": "boost_urgent", "category_code": cat, "reason": "changed our mind"},
            headers=admin["auth"],
        )
        assert cancel.status_code == 204
        row = _row(
            client.get("/admin/v1/prices", headers=admin["auth"]).json(), "boost_urgent", cat
        )
        assert row["scheduled"] is None
        assert row["current"]["amount_paise"] == 2900 and row["current"]["valid_to"] is None
        # nothing left to cancel
        assert (
            client.post(
                "/admin/v1/prices/cancel-scheduled",
                json={"kind": "boost_urgent", "category_code": cat, "reason": "again please"},
                headers=admin["auth"],
            ).status_code
            == 404
        )


def test_price_change_rules(cat: str) -> None:
    with _client() as client:
        admin = _user(client, "Rules Admin", "admin")
        now = datetime.now(UTC)

        def code(**body: Any) -> tuple[int, str]:
            r = _change(client, admin, **body)
            return r.status_code, r.json().get("code", "")

        assert code(kind="boost_urgent", category_code=cat, amount_paise=2900) == (
            422,
            "INVALID_PRICE",
        )
        past = (now - timedelta(hours=1)).isoformat()
        assert (
            code(kind="boost_urgent", category_code=cat, amount_paise=3500, starts_at=past)[0]
            == 422
        )
        far = (now + timedelta(days=120)).isoformat()
        assert (
            code(kind="boost_urgent", category_code=cat, amount_paise=3500, starts_at=far)[0] == 422
        )
        assert code(kind="boost_urgent", category_code="no_such_cat", amount_paise=3500)[0] == 404
        assert code(kind="boost_urgent", category_code=cat, amount_paise=50)[0] == 422  # < ₹1
        assert code(kind="unlock", category_code=cat, amount_paise=3500)[0] == 422  # free now
        assert code(kind="free_stuff", category_code=cat, amount_paise=3500)[0] == 422
        short = _change(
            client, admin, kind="boost_urgent", category_code=cat, amount_paise=3500, reason="x"
        )
        assert short.status_code == 422  # a reason is required


def test_every_category_at_once_is_one_change(cat: str) -> None:
    when = datetime.now(UTC) + timedelta(days=80)
    with _client() as client:
        admin = _user(client, "All Admin", "admin")
        try:
            r = _change(
                client, admin, kind="boost_wide", amount_paise=1900, starts_at=when.isoformat()
            )
            assert r.status_code == 201, r.text
            categories = r.json()["categories"]
            assert "delivery" in categories and "event_staff" in categories
            listing = client.get("/admin/v1/prices", headers=admin["auth"]).json()
            assert _row(listing, "boost_wide", "delivery")["scheduled"]["amount_paise"] == 1900
        finally:
            # undo exactly what this test scheduled
            _sql(
                "delete from payments.price_book where kind = 'boost_wide' and valid_from > now() "
                "and amount_paise = 1900"
            )
            _sql(
                "update payments.price_book set valid_to = null where kind = 'boost_wide' "
                "and valid_to > now() + interval '70 days'"
            )
