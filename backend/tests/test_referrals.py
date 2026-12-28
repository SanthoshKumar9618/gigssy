"""F5.5 referral codes, end to end on Postgres (owner's rules, 10 and 24 Dec 2026).

* Everyone gets a code; a new person enters one code, once, within 7 days of joining and
  before their first finished gig. Own code / unknown code / second code are refused.
* The referral counts when the new person's ID is approved, or at once if it already was:
  both get 30 days of plan access. Once per friend, at most 12 rewards per person a year.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta
from typing import Any

import pytest

from gigssy.modules.payments.application.referrals import (
    CODE_ALPHABET,
    CODE_LENGTH,
    new_code,
    normalise_code,
)
from gigssy.shared.kernel import DomainEvent
from tests.test_unlocks import _client, _db_ready, _sql, _user


def _tables_ready() -> bool:
    try:
        return bool(_sql("select to_regclass('payments.plan_options') is not null as ok")[0]["ok"])
    except Exception:
        return False


pytestmark = pytest.mark.skipif(
    not (_db_ready() and _tables_ready()), reason="run `alembic upgrade head` (0032)"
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


def _until(client: Any, who: dict[str, Any]) -> datetime:
    r = client.get("/v1/me/plan", headers=who["auth"])
    return datetime.fromisoformat(r.json()["access_until"])


def _new(client: Any, name: str) -> dict[str, Any]:
    """Someone whose ID isn't checked yet."""
    who = _user(client, name)
    _sql("update identity.users set kyc_status = 'none' where id = $1", uuid.UUID(who["user_id"]))
    return who


def _id_decided(client: Any, who: dict[str, Any], outcome: str = "approved") -> int:
    event = DomainEvent("KycDecided", uuid.uuid4(), {"user_id": who["user_id"], "outcome": outcome})
    given: int = client.app.state.payments.referrals().on_kyc_decided(event)
    return given


def test_code_entry_rules() -> None:
    with _client() as client:
        asha, ravi, old = (
            _user(client, "Asha Ref"),
            _user(client, "Ravi New"),
            _user(client, "Old Olga"),
        )
        mine = _ref(client, asha)
        assert len(mine["code"]) == CODE_LENGTH and _ref(client, asha)["code"] == mine["code"]
        assert mine["can_enter_code"] is True and mine["reward_days"] == 30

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


def test_an_approved_id_gives_both_30_days_once() -> None:
    with _client() as client:
        asha, ravi = _user(client, "Asha Ref"), _new(client, "Ravi New")
        a0, r0 = _until(client, asha), _until(client, ravi)
        assert _enter(client, ravi, _ref(client, asha)["code"]).status_code == 200
        assert _until(client, asha) == a0  # typing a code earns nothing yet
        assert _id_decided(client, ravi, "rejected") == 0

        assert _id_decided(client, ravi) == 2
        assert _id_decided(client, ravi) == 0  # redelivered
        assert _until(client, asha) == a0 + timedelta(days=30)
        assert _until(client, ravi) == r0 + timedelta(days=30)
        mine = _ref(client, asha)
        assert (mine["invited"], mine["qualified"], mine["plan_days_earned"]) == (1, 1, 30)

        stranger = _new(client, "No Code")
        assert _id_decided(client, stranger) == 0


def test_the_event_bus_runs_the_reward() -> None:
    with _client() as client:
        asha, ravi = _user(client, "Asha Ref"), _new(client, "Ravi New")
        before = _until(client, asha)
        _enter(client, ravi, _ref(client, asha)["code"])
        event = DomainEvent(
            "KycDecided", uuid.uuid4(), {"user_id": ravi["user_id"], "outcome": "approved"}
        )
        failed = [f.handler for f in client.app.state.container.bus.deliver(event)]
        assert "payments.referral_on_id" not in failed
        assert _until(client, asha) == before + timedelta(days=30)


def test_an_id_approved_before_the_code_counts_at_once() -> None:
    with _client() as client:
        asha, ravi = _user(client, "Asha Ref"), _user(client, "Ravi Checked")
        a0, r0 = _until(client, asha), _until(client, ravi)
        done = _enter(client, ravi, _ref(client, asha)["code"])
        assert done.status_code == 200 and done.json()["plan_days_earned"] == 30
        assert _until(client, asha) == a0 + timedelta(days=30)
        assert _until(client, ravi) == r0 + timedelta(days=30)
        assert _id_decided(client, ravi) == 0  # already counted


def test_a_finished_gig_counts_only_with_an_approved_id() -> None:
    """Covers people whose ID was approved after their code but before this rule was live."""
    with _client() as client:
        asha, ravi = _user(client, "Asha Ref"), _new(client, "Ravi Old")
        _enter(client, ravi, _ref(client, asha)["code"])
        event = DomainEvent(
            "GigCompleted",
            uuid.uuid4(),
            {"client_id": str(uuid.uuid4()), "freelancer_ids": ravi["user_id"]},
        )
        rid = uuid.UUID(ravi["user_id"])
        payments = client.app.state.payments
        payments.id_approved = lambda who: False
        assert payments.referrals().on_gig_completed(event) == 0
        payments.id_approved = lambda who: who == rid
        assert payments.referrals().on_gig_completed(event) == 2
        assert payments.referrals().on_gig_completed(event) == 0


def test_twelve_rewards_a_year_and_the_friend_still_gets_theirs() -> None:
    with _client() as client:
        asha, ravi = _user(client, "Asha Popular"), _new(client, "Ravi Thirteenth")
        aid = uuid.UUID(asha["user_id"])
        code = _ref(client, asha)["code"]
        _until(client, asha)
        for n in range(12):
            friend = _user(client, f"Friend {n}")
            fid = uuid.UUID(friend["user_id"])
            _sql(
                "insert into payments.referrals (referee_id, referrer_id, code, qualified_at) "
                "values ($1, $2, $3, now())",
                fid,
                aid,
                code,
            )
            _sql(
                "insert into payments.plan_grants (id, user_id, source, days, starts_at, ends_at, "
                "referee_id) values ($1, $2, 'referral', 30, now() - interval '31 days', "
                "now() - interval '1 day', $3)",
                uuid.uuid4(),
                aid,
                fid,
            )
        a0, r0 = _until(client, asha), _until(client, ravi)
        _enter(client, ravi, code)
        assert _id_decided(client, ravi) == 1
        assert _until(client, asha) == a0
        assert _until(client, ravi) == r0 + timedelta(days=30)

        # a year later the oldest no longer counts
        _sql(
            "update payments.plan_grants set created_at = now() - interval '366 days' "
            "where user_id = $1 and source = 'referral'",
            aid,
        )
        again = _new(client, "Ravi Next Year")
        _enter(client, again, code)
        assert _id_decided(client, again) == 2
