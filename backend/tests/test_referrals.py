"""F5.5 referral codes and free unlocks, end to end on Postgres (owner's rules, 10 Dec 2026).

* Everyone gets a code; a new person enters one code, once, within 7 days of joining and
  before their first finished gig. Own code / unknown code / second code are refused.
* The reward waits for the new person's first FINISHED gig (worker or client): then the
  referrer and the new person each get one free unlock. A redelivered event adds nothing.
* A free unlock unlocks at once, with no payment row and no ledger line (no money moved),
  and doesn't count as revenue. If the gig is cancelled, the credit comes back (BR-12).
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from gigssy.modules.payments.application.referrals import (
    CODE_ALPHABET,
    CODE_LENGTH,
    new_code,
    normalise_code,
)
from gigssy.shared.kernel import DomainEvent
from tests.test_unlocks import (  # noqa: F401  (_price_in_force is an autouse fixture)
    _client,
    _db_ready,
    _gateway,
    _order,
    _price_in_force,
    _sql,
    _user,
    _webhook,
)


def _tables_ready() -> bool:
    try:
        return bool(
            _sql("select to_regclass('payments.unlock_credits') is not null as ok")[0]["ok"]
        )
    except Exception:
        return False


pytestmark = pytest.mark.skipif(
    not (_db_ready() and _tables_ready()), reason="run `alembic upgrade head` (0014)"
)


def test_codes_are_readable_and_typing_is_forgiven() -> None:
    code = new_code()
    assert len(code) == CODE_LENGTH and set(code) <= set(CODE_ALPHABET)
    assert not set("01OI") & set(CODE_ALPHABET)  # nothing to misread over the phone
    assert normalise_code(" ab-cd 23 45 ") == "ABCD2345"


def _ref(client: Any, who: dict[str, Any]) -> dict[str, Any]:
    r = client.get("/v1/me/referral", headers=who["auth"])
    assert r.status_code == 200, r.text
    body: dict[str, Any] = r.json()
    return body


def _enter(client: Any, who: dict[str, Any], code: str) -> Any:
    return client.post("/v1/me/referral", json={"code": code}, headers=who["auth"])


def _accepted_on_new_job(
    client: Any, owner: dict[str, Any], worker: dict[str, Any]
) -> tuple[str, str]:
    start = datetime.now(UTC) + timedelta(days=1)
    job = client.post(
        "/v1/jobs",
        json={
            "category_code": "delivery",
            "title": "Deliver lunch boxes",
            "description": "Twelve tiffins to offices in Koramangala.",
            "pay_amount_paise": 70000,
            "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(hours=3)).isoformat(),
            "lat": -25.5,
            "lng": 60.5,
            "area_label": "Koramangala",
            "address": "#7, 5th Block, Koramangala, Bengaluru 560095",
        },
        headers=owner["auth"],
    ).json()
    app = client.post(
        f"/v1/jobs/{job['job_id']}/applications", json={"note": "Bike"}, headers=worker["auth"]
    ).json()
    assert client.post(
        f"/v1/applications/{app['application_id']}/accept", headers=owner["auth"]
    ).is_success
    return job["job_id"], app["application_id"]


def _pay_unlock(client: Any, worker: dict[str, Any], app_id: str) -> None:
    order = _order(client, worker, app_id).json()
    body, sig = _gateway(client).capture(order["gateway_order_id"], order["amount_paise"])
    assert _webhook(client, body, sig).json()["status"] == "unlocked"


def _credit_unlock(client: Any, worker: dict[str, Any], app_id: str) -> Any:
    return client.post(
        "/v1/unlocks/credit", json={"application_id": app_id}, headers=worker["auth"]
    )


def test_code_entry_rules() -> None:
    with _client() as client:
        asha, ravi, old = (
            _user(client, "Asha Ref"),
            _user(client, "Ravi New"),
            _user(client, "Old Olga"),
        )
        mine = _ref(client, asha)
        assert len(mine["code"]) == CODE_LENGTH and _ref(client, asha)["code"] == mine["code"]
        assert mine["can_enter_code"] is True and mine["credits_available"] == 0

        own = _enter(client, asha, mine["code"])
        assert own.status_code == 409 and own.json()["code"] == "REFERRAL_OWN_CODE"
        unknown = _enter(client, ravi, "ZZZZ2222")
        assert unknown.status_code == 404 and unknown.json()["code"] == "REFERRAL_CODE_UNKNOWN"

        # typed in lower case with a dash: still accepted
        typed = mine["code"][:4].lower() + "-" + mine["code"][4:].lower()
        ok = _enter(client, ravi, typed)
        assert ok.status_code == 200, ok.text
        assert (
            ok.json()["referred_by_code"] == mine["code"] and ok.json()["can_enter_code"] is False
        )
        again = _enter(client, ravi, mine["code"])
        assert again.status_code == 409 and again.json()["code"] == "REFERRAL_ALREADY_SET"
        assert _ref(client, asha)["invited"] == 1

        _sql(
            "update identity.users set created_at = now() - interval '8 days' where id = $1",
            uuid.UUID(old["user_id"]),
        )
        assert _ref(client, old)["can_enter_code"] is False
        late = _enter(client, old, mine["code"])
        assert late.status_code == 409 and late.json()["code"] == "REFERRAL_TOO_LATE"


def test_first_finished_gig_rewards_both_once_and_credit_unlocks_for_free() -> None:
    with _client() as client:
        asha, ravi, chitra = (
            _user(client, "Asha Ref"),
            _user(client, "Ravi New"),
            _user(client, "Client Chitra"),
        )
        assert _enter(client, ravi, _ref(client, asha)["code"]).status_code == 200

        # Ravi works his first gig (paid unlock), Chitra marks it done
        job_id, app_id = _accepted_on_new_job(client, chitra, ravi)
        _pay_unlock(client, ravi, app_id)
        client.app.state.container.relay.drain()
        assert _ref(client, asha)["credits_available"] == 0  # not until the gig is finished
        assert client.post(f"/v1/jobs/{job_id}/complete", headers=chitra["auth"]).is_success
        client.app.state.container.relay.drain()  # GigCompleted -> referral reward

        a, r = _ref(client, asha), _ref(client, ravi)
        assert (a["invited"], a["qualified"], a["credits_available"]) == (1, 1, 1)
        assert r["credits_available"] == 1

        # a redelivered GigCompleted gives nothing more
        event = DomainEvent(
            "GigCompleted",
            uuid.UUID(job_id),
            {"job_id": job_id, "client_id": chitra["user_id"], "freelancer_ids": ravi["user_id"]},
        )
        assert client.app.state.payments.referrals().on_gig_completed(event) == 0
        assert _ref(client, ravi)["credits_available"] == 1

        # Ravi spends his credit on the next gig: unlocked at once, no money involved
        job2, app2 = _accepted_on_new_job(client, chitra, ravi)
        res = _credit_unlock(client, ravi, app2)
        assert res.status_code == 201, res.text
        order = res.json()
        assert (order["gateway"], order["status"], order["unlocked"]) == ("credit", "paid", True)
        oid = uuid.UUID(order["order_id"])
        assert (
            _sql("select count(*) as n from payments.payments where order_id = $1", oid)[0]["n"]
            == 0
        )
        assert (
            _sql("select count(*) as n from payments.ledger_entries where order_id = $1", oid)[0][
                "n"
            ]
            == 0
        )
        client.app.state.container.relay.drain()  # ContactUnlocked -> Jobs reveals the address
        assert client.get(f"/v1/jobs/{job2}", headers=ravi["auth"]).json()["address_revealed"]
        assert (
            _ref(client, ravi)["credits_available"] == 0 and _ref(client, ravi)["credits_used"] == 1
        )

        # no credit left
        job3, app3 = _accepted_on_new_job(client, chitra, ravi)
        none_left = _credit_unlock(client, ravi, app3)
        assert none_left.status_code == 409 and none_left.json()["code"] == "NO_UNLOCK_CREDIT"

        # Chitra cancels gig 2 after the free unlock: the credit comes back (BR-12)
        assert client.post(
            f"/v1/jobs/{job2}/cancel", json={"reason": "plans changed"}, headers=chitra["auth"]
        ).is_success
        client.app.state.container.relay.drain()
        assert _ref(client, ravi)["credits_available"] == 1
        assert (
            _sql("select status from payments.orders where id = $1", oid)[0]["status"] == "refunded"
        )


def test_credit_waits_while_a_gateway_payment_is_open() -> None:
    with _client() as client:
        chitra, ravi = _user(client, "Client Chitra"), _user(client, "Worker Ravi")
        _, app_id = _accepted_on_new_job(client, chitra, ravi)
        _sql(
            "insert into payments.referrals (referee_id, referrer_id, code, qualified_at) "
            "values ($1, $2, 'TESTCODE', now())",
            uuid.UUID(ravi["user_id"]),
            uuid.UUID(chitra["user_id"]),
        )
        _sql(
            "insert into payments.unlock_credits (id, user_id, referee_id) values ($1, $2, $2)",
            uuid.uuid4(),
            uuid.UUID(ravi["user_id"]),
        )
        assert _order(client, ravi, app_id).status_code == 201  # checkout opened, not paid
        res = _credit_unlock(client, ravi, app_id)
        assert res.status_code == 409 and res.json()["code"] == "PAYMENT_PENDING"
        assert _ref(client, ravi)["credits_available"] == 1  # nothing spent
