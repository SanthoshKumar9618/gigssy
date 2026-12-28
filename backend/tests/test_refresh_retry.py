"""A refresh whose answer got lost must not sign the person out (audit 26 Dec 2026, bug 6)."""

from __future__ import annotations

import uuid
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from tests.test_identity import _app, _login, needs_db, random_phone
from tests.test_unlocks import _sql


def _refresh(client: Any, token: str) -> Any:
    return client.post("/v1/auth/refresh", json={"refresh_token": token})


@needs_db
def test_asking_again_after_a_lost_answer_keeps_the_person_signed_in() -> None:
    with _app() as client:
        first = _login(client, random_phone())["refresh_token"]
        assert _refresh(client, first).status_code == 200  # this answer never arrives ...
        assert _refresh(client, first).status_code == 200  # ... nor does this one
        got = _refresh(client, first)
        assert got.status_code == 200
        assert _refresh(client, got.json()["refresh_token"]).status_code == 200


@needs_db
def test_the_replaced_token_is_dead_once_the_newer_one_was_used() -> None:
    with _app() as client:
        first = _login(client, random_phone())["refresh_token"]
        lost = _refresh(client, first).json()["refresh_token"]
        got = _refresh(client, first).json()["refresh_token"]
        newest = _refresh(client, got).json()["refresh_token"]
        stolen = _refresh(client, lost)
        assert (stolen.status_code, stolen.json()["code"]) == (403, "SESSION_REVOKED")
        assert _refresh(client, newest).status_code == 403  # the whole family is out


@needs_db
def test_after_ten_minutes_an_old_token_counts_as_stolen() -> None:
    with _app() as client:
        me = _login(client, random_phone())
        newer = _refresh(client, me["refresh_token"]).json()["refresh_token"]
        _sql(
            "update identity.sessions set revoked_at = revoked_at - interval '11 minutes' "
            "where user_id = $1 and revoked_at is not null",
            uuid.UUID(me["user_id"]),
        )
        assert _refresh(client, me["refresh_token"]).status_code == 403
        assert _refresh(client, newer).status_code == 403


@needs_db
def test_signing_out_ends_it_even_right_after_a_refresh() -> None:
    with _app() as client:
        first = _login(client, random_phone())["refresh_token"]
        newer = _refresh(client, first).json()["refresh_token"]
        client.post("/v1/auth/logout", json={"refresh_token": newer})
        assert _refresh(client, first).status_code == 403


@needs_db
def test_two_at_the_same_moment_leave_one_live_token() -> None:
    with _app() as client:
        me = _login(client, random_phone())
        with ThreadPoolExecutor(2) as pool:
            codes = list(
                pool.map(lambda _: _refresh(client, me["refresh_token"]).status_code, range(2))
            )
        assert codes == [200, 200]
        live = _sql(
            "select count(*) as n from identity.sessions where user_id = $1 and revoked_at is null",
            uuid.UUID(me["user_id"]),
        )
        assert live[0]["n"] == 1
