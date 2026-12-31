"""A8: an admin asks the payment company about one order now."""

from __future__ import annotations

import json
import uuid
from typing import Any

import pytest

from gigssy.modules.payments.domain.models import GatewayUnavailable
from tests.old_fee import fee_order
from tests.test_disputes import _staff
from tests.test_unlocks import (
    _accepted,
    _client,
    _db_ready,
    _expire,
    _gateway,
    _order_status,
    _refunds_of_order,
    _sql,
    _webhook,
)

pytestmark = pytest.mark.skipif(not _db_ready(), reason="needs the local database")


def _check(client: Any, who: dict[str, Any], order_id: str) -> Any:
    return client.post(f"/admin/v1/orders/{order_id}/check", headers=who["auth"])


def _open_order(client: Any) -> tuple[dict[str, Any], dict[str, Any]]:
    _, worker, _, app_id = _accepted(client)
    return worker, fee_order(client, worker, app_id)


def test_a_payment_whose_webhook_was_lost_counts_at_once_and_only_once() -> None:
    with _client() as client:
        worker, order = _open_order(client)
        admin = _staff(client)
        r = _check(client, admin, order["order_id"])
        assert (r.status_code, r.json()["outcome"]) == (200, "not_paid"), r.text
        assert _order_status(order["order_id"]) == "created"

        body, sig = _gateway(client).capture(order["gateway_order_id"], 2900)
        assert _check(client, admin, order["order_id"]).json()["outcome"] == "unlocked"
        got = client.get(f"/v1/unlocks/{order['order_id']}", headers=worker["auth"]).json()
        assert got["unlocked"] is True
        # The webhook arrives after all; asking again has nothing left to do.
        assert _webhook(client, body, sig).json()["status"] == "duplicate"
        assert _check(client, admin, order["order_id"]).status_code == 409
        paid = _sql(
            "select count(*) as n from payments.payments where order_id = $1",
            uuid.UUID(order["order_id"]),
        )
        assert paid[0]["n"] == 1

        log = _sql(
            "select data::text as d from ops.audit_log where action = 'order.check' "
            "and entity_id = $1 order by id",
            uuid.UUID(order["order_id"]),
        )
        assert [json.loads(x["d"])["outcome"] for x in log] == ["not_paid", "unlocked"]


def test_an_order_the_background_check_gave_up_on_can_still_be_found_paid() -> None:
    with _client() as client:
        _, order = _open_order(client)
        admin = _staff(client)
        _expire(order["order_id"])
        assert _check(client, admin, order["order_id"]).json()["outcome"] == "not_paid"
        assert _order_status(order["order_id"]) == "expired"
        _gateway(client).capture(order["gateway_order_id"], 2900)
        assert _check(client, admin, order["order_id"]).json()["outcome"] == "unlocked"
        assert _order_status(order["order_id"]) == "paid"


def test_a_wrong_amount_goes_back() -> None:
    with _client() as client:
        _, order = _open_order(client)
        _gateway(client).capture(order["gateway_order_id"], 100)
        r = _check(client, _staff(client), order["order_id"])
        assert r.json()["outcome"] == "amount_mismatch"
        assert [x["amount_paise"] for x in _refunds_of_order(order["order_id"])] == [100]


def test_no_answer_changes_nothing(monkeypatch: pytest.MonkeyPatch) -> None:
    with _client() as client:
        _, order = _open_order(client)

        def down(_order_id: str) -> None:
            raise GatewayUnavailable("down")

        monkeypatch.setattr(_gateway(client), "fetch_capture", down)
        r = _check(client, _staff(client), order["order_id"])
        assert r.status_code == 503
        assert _order_status(order["order_id"]) == "created"


def test_who_may_ask() -> None:
    with _client() as client:
        worker, order = _open_order(client)
        assert _check(client, worker, order["order_id"]).status_code == 403
        assert _check(client, _staff(client, "reviewer"), order["order_id"]).status_code == 403
        assert _check(client, _staff(client), str(uuid.uuid4())).status_code == 404
