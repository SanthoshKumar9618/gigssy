"""Online and last seen (31 Dec 2026): everybody sees it, unless the person switches it off; an
admin always sees it."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from gigssy.config import get_settings
from gigssy.main import create_app
from tests.test_dpdp import _sql, _uid, _user


def _db_ready() -> bool:
    try:
        return bool(
            _sql(
                "select 1 from information_schema.columns where table_schema = 'chat' "
                "and table_name = 'presence' and column_name = 'hidden'"
            )
        )
    except Exception:
        return False


pytestmark = pytest.mark.skipif(not _db_ready(), reason="no Postgres at migration 0042")


@pytest.fixture(scope="module")
def client() -> Iterator[TestClient]:
    with TestClient(create_app(get_settings())) as c:
        yield c


def _seen(client: Any, who: dict[str, Any], minutes_ago: int = 0) -> None:
    client.app.state.chat.presence.touch(_uid(who))
    if minutes_ago:
        _sql(
            "update chat.presence set last_seen_at = now() - make_interval(mins => $2) "
            "where user_id = $1",
            _uid(who),
            minutes_ago,
        )


def _look(client: Any, viewer: dict[str, Any], *people: dict[str, Any]) -> dict[str, bool]:
    r = client.get(
        "/v1/presence",
        params={"user_ids": [p["user_id"] for p in people]},
        headers=viewer["auth"],
    )
    assert r.status_code == 200, r.text
    return {p["user_id"]: p["online"] for p in r.json()}


def _switch(client: Any, who: dict[str, Any], visible: bool) -> None:
    r = client.put("/v1/me/presence", json={"visible": visible}, headers=who["auth"])
    assert r.status_code == 200 and r.json() == {"visible": visible}


def _staff(client: Any, role: str) -> dict[str, Any]:
    user = _user(client, f"Staff {role}")
    _sql("insert into identity.user_roles (user_id, role) values ($1, $2)", _uid(user), role)
    r = client.post("/v1/auth/refresh", json={"refresh_token": user["refresh_token"]})
    assert r.status_code == 200, r.text
    user["auth"] = {"Authorization": f"Bearer {r.json()['access_token']}"}
    return user


def _staff_look(client: Any, staff: dict[str, Any], who: dict[str, Any]) -> dict[str, Any]:
    r = client.get(
        "/admin/v1/presence", params={"user_ids": [who["user_id"]]}, headers=staff["auth"]
    )
    assert r.status_code == 200, r.text
    found: dict[str, Any] = r.json()["people"][0]
    return found


def test_other_people_see_online_and_last_seen(client: Any) -> None:
    me, here, gone, never = (_user(client, n) for n in ("Asha", "Ravi", "Meena", "Kiran"))
    _seen(client, here)
    _seen(client, gone, minutes_ago=10)
    # Never opened the app: left out, not "offline since ...".
    assert _look(client, me, here, gone, never) == {here["user_id"]: True, gone["user_id"]: False}
    assert client.get("/v1/presence", params={"user_ids": [here["user_id"]]}).status_code == 401
    assert client.get("/v1/presence", headers=me["auth"]).status_code == 422


def test_the_switch_hides_it(client: Any) -> None:
    me, ravi = _user(client, "Asha"), _user(client, "Ravi")
    assert client.get("/v1/me/presence", headers=ravi["auth"]).json() == {"visible": True}
    _seen(client, ravi)
    _switch(client, ravi, False)
    _seen(client, ravi)  # the next heartbeat must not switch it on again
    assert client.get("/v1/me/presence", headers=ravi["auth"]).json() == {"visible": False}
    assert _look(client, me, ravi) == {}
    assert _look(client, ravi, ravi) == {}  # their own page shows what others see
    # Pushes still know the truth: no push while the app is open.
    assert client.app.state.chat.is_online(_uid(ravi))
    _switch(client, ravi, True)
    assert _look(client, me, ravi) == {ravi["user_id"]: True}


def test_the_switch_works_before_the_app_was_ever_connected(client: Any) -> None:
    me, ravi = _user(client, "Asha"), _user(client, "Ravi")
    _switch(client, ravi, False)
    assert _look(client, me, ravi) == {}


def test_a_block_hides_it_both_ways(client: Any) -> None:
    me, ravi = _user(client, "Asha"), _user(client, "Ravi")
    _seen(client, me)
    _seen(client, ravi)
    r = client.post("/v1/blocks", json={"blocked_user_id": ravi["user_id"]}, headers=me["auth"])
    assert r.status_code in (200, 201, 204), r.text
    assert _look(client, me, ravi) == {}
    assert _look(client, ravi, me) == {}


def test_an_admin_always_sees_it_and_a_reviewer_does_not(client: Any) -> None:
    admin, reviewer, ravi = (
        _staff(client, "admin"),
        _staff(client, "reviewer"),
        _user(client, "Ravi"),
    )
    _seen(client, ravi)
    assert _staff_look(client, reviewer, ravi)["online"] is True
    _switch(client, ravi, False)
    seen = _staff_look(client, admin, ravi)
    assert (seen["online"], seen["hidden"]) == (True, True) and seen["last_seen_at"]
    seen = _staff_look(client, reviewer, ravi)
    assert (seen["online"], seen["last_seen_at"], seen["hidden"]) == (None, None, True)
    assert client.get("/admin/v1/presence", headers=ravi["auth"]).status_code == 403


def test_the_users_list_by_online_and_offline(client: Any) -> None:
    admin, reviewer = _staff(client, "admin"), _staff(client, "reviewer")
    name = f"Zz {uuid.uuid4().hex[:8]}"
    here, gone, never = (_user(client, name) for _ in range(3))
    _seen(client, here)
    _switch(client, here, False)  # hidden from people, not from an admin
    _seen(client, gone, minutes_ago=10)

    def listed(online: str) -> set[str]:
        r = client.get(
            "/admin/v1/users", params={"q": name, "online": online}, headers=admin["auth"]
        )
        assert r.status_code == 200, r.text
        return {u["user_id"] for u in r.json()}

    assert listed("true") == {here["user_id"]}
    assert listed("false") == {gone["user_id"], never["user_id"]}
    r = client.get("/admin/v1/users", params={"online": "true"}, headers=reviewer["auth"])
    assert r.status_code == 403
    assert client.get("/admin/v1/presence", headers=admin["auth"]).json()["online_now"] >= 1


def test_my_data_copy_has_it_and_erasing_removes_it(client: Any) -> None:
    ravi = _user(client, "Ravi")
    _seen(client, ravi)
    _switch(client, ravi, False)
    copy = client.app.state.chat.export_for(_uid(ravi))
    assert copy["last_seen"]["last_seen_at"] and copy["last_seen"]["shown_to_others"] is False
    client.app.state.chat.erase_user(_uid(ravi), keep_bodies=False)
    assert client.app.state.chat.presence_for_staff([_uid(ravi)]) == []
