"""A9: staff write to one person, and announcements that a second admin approves."""

from __future__ import annotations

import uuid
from typing import Any

import pytest

from tests.test_disputes import _staff
from tests.test_ratings_noshows import _client, _db_ready, _sql, _user


def _ready() -> bool:
    return _db_ready() and bool(
        _sql("select to_regclass('notify.announcements') is not null as ok")[0]["ok"]
    )


pytestmark = pytest.mark.skipif(not _ready(), reason="needs migration 0044")

TEXT = {"title": "Power cut today", "body": "The app was slow this morning. It works again."}
CITY = "IXL"  # nobody else in the test database lives there


@pytest.fixture(autouse=True)
def _clean() -> None:
    _sql("delete from notify.announcements")
    _sql("update identity.users set home_city_code = null where home_city_code = $1", CITY)


def _lives_there(*people: dict[str, Any]) -> None:
    for p in people:
        _sql(
            "update identity.users set home_city_code = $2 where id = $1",
            uuid.UUID(p["user_id"]),
            CITY,
        )


def _items(client: Any, who: dict[str, Any], kind: str) -> list[dict[str, Any]]:
    items = client.get("/v1/inbox", headers=who["auth"]).json()["items"]
    return [i for i in items if i["type"] == kind]


def _ask(client: Any, staff: dict[str, Any], **more: Any) -> str:
    body = TEXT | {"city_code": CITY} | more
    r = client.post("/admin/v1/announcements", json=body, headers=staff["auth"])
    assert r.status_code == 201, r.text
    return str(r.json()["announcement_id"])


def _decide(client: Any, staff: dict[str, Any], which: str, approve: bool = True) -> Any:
    return client.post(
        f"/admin/v1/announcements/{which}/decision",
        json={"approve": approve},
        headers=staff["auth"],
    )


def _send(client: Any) -> int:
    return int(client.app.state.notifications.staff_messages().send_due())


def _row(client: Any, staff: dict[str, Any], which: str) -> dict[str, Any]:
    rows = client.get("/admin/v1/announcements", headers=staff["auth"]).json()
    return next(r for r in rows if r["announcement_id"] == which)


# ---------------------------------------------------------------- one person
def test_a_message_to_one_person_reaches_only_them() -> None:
    with _client() as client:
        who, other, admin = _user(client, "Ravi"), _user(client, "Else"), _staff(client)
        url = f"/admin/v1/users/{who['user_id']}/messages"
        r = client.post(url, json=TEXT, headers=admin["auth"])
        assert r.status_code == 204, r.text
        got = _items(client, who, "staff_message")
        assert [(i["title"], i["body"]) for i in got] == [(TEXT["title"], TEXT["body"])]
        assert _items(client, other, "staff_message") == []
        sent = client.get(url, headers=admin["auth"]).json()
        assert [(m["title"], m["read_at"]) for m in sent] == [(TEXT["title"], None)]
        log = _sql(
            "select data::text as d from ops.audit_log where action = 'message.send' "
            "and entity_id = $1",
            uuid.UUID(who["user_id"]),
        )
        assert len(log) == 1 and "works again" not in log[0]["d"]


def test_who_may_write_and_to_whom() -> None:
    with _client() as client:
        who, admin, reviewer = _user(client, "Ravi"), _staff(client), _staff(client, "reviewer")

        def write(staff: dict[str, Any], to: str, body: dict[str, str] = TEXT) -> int:
            return int(
                client.post(
                    f"/admin/v1/users/{to}/messages", json=body, headers=staff["auth"]
                ).status_code
            )

        assert write(reviewer, who["user_id"]) == 403
        assert write(who, who["user_id"]) == 403
        assert write(admin, admin["user_id"]) == 403
        assert write(admin, str(uuid.uuid4())) == 404
        assert write(admin, who["user_id"], {"title": "Hi  ", "body": "           "}) == 422
        for method, path in (
            ("get", "/admin/v1/announcements"),
            ("get", "/admin/v1/announcements/audience"),
            ("get", f"/admin/v1/users/{who['user_id']}/messages"),
        ):
            assert client.request(method, path, headers=reviewer["auth"]).status_code == 403


# ---------------------------------------------------------------- announcements
def test_an_announcement_needs_a_second_admin_and_reaches_the_city_once() -> None:
    with _client() as client:
        a, b, elsewhere = (_user(client, n) for n in ("Asha", "Bala", "Far away"))
        _lives_there(a, b)
        writer, second = _staff(client), _staff(client)
        size = client.get(
            "/admin/v1/announcements/audience", params={"city_code": CITY}, headers=writer["auth"]
        )
        assert size.json() == {"people": 2}

        which = _ask(client, writer)
        assert _send(client) == 0  # waits
        assert _decide(client, writer, which).status_code == 403
        assert _decide(client, second, which).status_code == 204
        assert _decide(client, second, which).status_code == 409
        assert _send(client) == 2
        assert _send(client) == 0  # finished
        for person in (a, b):
            assert len(_items(client, person, "announcement")) == 1
        assert _items(client, elsewhere, "announcement") == []
        row = _row(client, writer, which)
        assert (row["status"], row["people"], row["city_name"]) == ("sent", 2, "Leh")


def test_only_the_chosen_role_and_only_active_accounts() -> None:
    with _client() as client:
        worker, client_only, gone = (_user(client, n) for n in ("Work", "Hire", "Paused"))
        _lives_there(worker, client_only, gone)
        _sql(
            "delete from identity.user_roles where user_id = $1 and role = 'freelancer'",
            uuid.UUID(client_only["user_id"]),
        )
        _sql(
            "update identity.users set status = 'suspended' where id = $1",
            uuid.UUID(gone["user_id"]),
        )
        writer, second = _staff(client), _staff(client)
        assert _decide(client, second, _ask(client, writer, role="freelancer")).is_success
        assert _send(client) == 1
        assert len(_items(client, worker, "announcement")) == 1
        assert _items(client, client_only, "announcement") == []


def test_batches_go_on_where_they_stopped_and_can_be_stopped(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from gigssy.modules.notifications.infra import staff_messages

    monkeypatch.setattr(staff_messages, "QUIET_BATCH", 2)
    with _client() as client:
        people = [_user(client, f"P{i}") for i in range(5)]
        _lives_there(*people)
        writer, second = _staff(client), _staff(client)
        which = _ask(client, writer)
        assert _decide(client, second, which).is_success
        assert [_send(client) for _ in range(4)] == [2, 2, 1, 0]
        assert [len(_items(client, p, "announcement")) for p in people] == [1] * 5

        which = _ask(client, writer)
        assert _decide(client, second, which).is_success
        assert _send(client) == 2
        stop = f"/admin/v1/announcements/{which}/stop"
        assert client.post(stop, headers=writer["auth"]).status_code == 204
        assert _send(client) == 0
        assert client.post(stop, headers=writer["auth"]).status_code == 409
        row = _row(client, writer, which)
        assert (row["status"], row["people"]) == ("stopped", 2)


def test_two_a_day_is_the_limit_and_a_rejected_one_does_not_count() -> None:
    with _client() as client:
        writer, second = _staff(client), _staff(client)
        assert _decide(client, writer, _ask(client, writer), approve=False).status_code == 204
        for _ in range(2):
            assert _decide(client, second, _ask(client, writer)).status_code == 204
        late = _ask(client, writer)
        r = _decide(client, second, late)
        assert r.status_code == 409 and "2 announcements a day" in r.text
        assert _row(client, writer, late)["status"] == "requested"
        assert (
            client.get("/admin/v1/kpis", headers=writer["auth"]).json()["announcements_waiting"]
            == 1
        )


def test_a_push_respects_the_switch_and_quiet_hours(monkeypatch: pytest.MonkeyPatch) -> None:
    with _client() as client:
        yes, off, quiet = (_user(client, n) for n in ("Yes", "Off", "Quiet"))
        _lives_there(yes, off, quiet)
        put = client.put
        assert put(
            "/v1/me/notification-prefs", json={"push_enabled": False}, headers=off["auth"]
        ).is_success
        assert put(
            "/v1/me/notification-prefs",
            json={"quiet_from": "00:00", "quiet_to": "23:59:59"},
            headers=quiet["auth"],
        ).is_success
        buzzed: list[str] = []
        push = client.app.state.notifications.push
        monkeypatch.setattr(
            push.channel, "send", lambda user_id, _t, _b, _data: buzzed.append(str(user_id))
        )
        writer, second = _staff(client), _staff(client)
        assert _decide(client, second, _ask(client, writer, push=True)).is_success
        assert _send(client) == 3
        assert buzzed == [yes["user_id"]]
        assert len(_items(client, quiet, "announcement")) == 1


def test_an_unknown_city_is_refused() -> None:
    with _client() as client:
        r = client.post(
            "/admin/v1/announcements",
            json=TEXT | {"city_code": "ZZZ"},
            headers=_staff(client)["auth"],
        )
        assert r.status_code in (400, 422)
