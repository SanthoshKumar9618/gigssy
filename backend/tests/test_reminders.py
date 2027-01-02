"""Reminders people write themselves in the calendar."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from gigssy.modules.notifications.infra.reminders import MAX_UPCOMING, Reminders
from gigssy.shared.months import month_of
from tests.test_ratings_noshows import _client, _sql, _user, pytestmark  # noqa: F401


def _at(hours: float) -> datetime:
    return (datetime.now(UTC) + timedelta(hours=hours)).replace(second=0, microsecond=0)


def _put(
    client: Any, who: dict[str, Any], at: datetime, rid: str | None = None, **more: Any
) -> Any:
    rid = rid or str(uuid.uuid4())
    body = {"text": "Buy cleaning materials", "at": at.isoformat(), **more}
    return rid, client.put(f"/v1/me/reminders/{rid}", json=body, headers=who["auth"])


def _mine(client: Any, who: dict[str, Any], at: datetime) -> list[dict[str, Any]]:
    r = client.get("/v1/me/reminders", params={"month": month_of(at)}, headers=who["auth"])
    assert r.status_code == 200, r.text
    items: list[dict[str, Any]] = r.json()["items"]
    return items


class _Later:
    def __init__(self, now: datetime) -> None:
        self._now = now

    def now(self) -> datetime:
        return self._now


class _Phone:
    def __init__(self) -> None:
        self.got: list[tuple[uuid.UUID, str, str]] = []

    def try_send(self, user_id: uuid.UUID, title: str, body: str, data: Any = None) -> bool:
        assert data["type"] == "reminder" and data["day"]  # a tap opens the calendar there
        self.got.append((user_id, title, body))
        return True


def _send(client: Any, now: datetime) -> _Phone:
    """The worker at ``now``."""
    svc, phone = client.app.state.notifications, _Phone()
    job = Reminders(svc.session_factory, svc.store, phone, _Later(now))  # type: ignore[arg-type]
    while job.send_due():
        pass
    return phone


def _told(client: Any, who: dict[str, Any]) -> list[dict[str, Any]]:
    items = client.get("/v1/inbox", headers=who["auth"]).json()["items"]
    return [i for i in items if i["type"] == "reminder"]


def test_only_the_owner_sees_changes_and_deletes_it() -> None:
    with _client() as client:
        me, other = _user(client, "Kavya"), _user(client, "Ravi")
        at = _at(30)
        rid, r = _put(client, me, at, text="  Buy soap  ")
        assert r.status_code == 204, r.text
        assert (
            _put(client, me, at, rid, text="Buy soap")[1].status_code == 204
        )  # a retry: still one
        [mine] = _mine(client, me, at)
        assert (mine["reminder_id"], mine["text"], mine["minutes_before"]) == (rid, "Buy soap", 0)
        assert datetime.fromisoformat(mine["at"]) == at
        assert _mine(client, other, at) == []
        assert _put(client, other, at, rid, text="Mine now")[1].status_code == 404
        assert client.delete(f"/v1/me/reminders/{rid}", headers=other["auth"]).status_code == 204
        assert [i["text"] for i in _mine(client, me, at)] == ["Buy soap"]
        assert client.delete(f"/v1/me/reminders/{rid}", headers=me["auth"]).status_code == 204
        assert _mine(client, me, at) == []
        assert client.get("/v1/me/reminders").status_code == 401


def test_months_are_indian_and_bad_input_is_refused() -> None:
    with _client() as client:
        me = _user(client, "Kavya")
        rid, _ = _put(client, me, _at(30))
        _sql(
            "update notify.reminders set at = '2031-05-31 18:30+00', "
            "remind_at = '2031-05-31 18:30+00' where id = $1",
            uuid.UUID(rid),
        )  # midnight, 1 June in India
        r = client.get("/v1/me/reminders", params={"month": "2031-06"}, headers=me["auth"]).json()
        assert (len(r["items"]), r["first_month"]) == (1, "2031-06")
        r = client.get("/v1/me/reminders", params={"month": "2031-05"}, headers=me["auth"]).json()
        assert r["items"] == []
        for bad in ({"text": "   "}, {"text": "x" * 121}, {"minutes_before": 5}):
            assert _put(client, me, _at(30), **bad)[1].status_code == 422
        assert _put(client, me, _at(24 * 500))[1].status_code == 422
        naive = {"text": "Soap", "at": "2031-05-01T10:00:00"}
        r = client.put(f"/v1/me/reminders/{uuid.uuid4()}", json=naive, headers=me["auth"])
        assert r.status_code == 422


def test_a_time_that_has_passed_is_refused_but_its_words_can_change() -> None:
    with _client() as client:
        me = _user(client, "Kavya")
        for at, before in ((_at(-1), 0), (_at(0.5), 60), (_at(20), 1440)):
            r = _put(client, me, at, minutes_before=before)[1]
            assert (r.status_code, r.json()["code"]) == (422, "REMINDER_PAST")
        at = _at(30)
        rid, _ = _put(client, me, at, minutes_before=1440)
        _send(client, at - timedelta(hours=23))
        assert len(_told(client, me)) == 1
        moved = at - timedelta(hours=10)  # its "one day before" is over now
        _sql(
            "update notify.reminders set at = $2::timestamptz, "
            "remind_at = $2::timestamptz - interval '1 day' where id = $1",
            uuid.UUID(rid),
            moved,
        )
        assert _put(client, me, moved, rid, text="Soap", minutes_before=1440)[1].status_code == 204
        assert _mine(client, me, moved)[0]["text"] == "Soap"


def test_it_is_told_once_at_the_chosen_time_and_again_if_moved() -> None:
    with _client() as client:
        me = _user(client, "Kavya")
        at = _at(30)
        rid, _ = _put(client, me, at, minutes_before=60)
        mine = uuid.UUID(me["user_id"])

        def buzzed(now: datetime) -> list[tuple[str, str]]:
            return [(t, b) for u, t, b in _send(client, now).got if u == mine]

        assert buzzed(at - timedelta(minutes=61)) == [] and _told(client, me) == []
        [(title, body)] = buzzed(at - timedelta(minutes=60))
        assert title == "Buy cleaning materials" and body.startswith("Your reminder for ")
        assert buzzed(at) == []  # once
        [note] = _told(client, me)
        ist = at + timedelta(hours=5, minutes=30)
        assert note["data"] == {"day": f"{ist:%Y-%m-%d}"}
        assert (note["title"], note["body"]) == (title, body)

        assert _put(client, me, at, rid, text="Other words", minutes_before=60)[1].is_success
        assert buzzed(at) == []
        assert _put(client, me, at + timedelta(hours=1), rid)[1].is_success
        assert len(buzzed(at + timedelta(hours=1))) == 1
        assert len(_told(client, me)) == 2


def test_quiet_hours_do_not_hold_it_but_the_main_switch_does() -> None:
    with _client() as client:
        quiet, off = _user(client, "Kavya"), _user(client, "Ravi")
        prefs = {"quiet_from": "00:00", "quiet_to": "23:59"}
        for who, body in ((quiet, prefs), (off, {"push_enabled": False})):
            r = client.put("/v1/me/notification-prefs", json=body, headers=who["auth"])
            assert r.status_code == 200, r.text
            assert _put(client, who, _at(30))[1].is_success
        got = {u for u, _, _ in _send(client, _at(31)).got}
        assert uuid.UUID(quiet["user_id"]) in got and uuid.UUID(off["user_id"]) not in got
        assert len(_told(client, off)) == 1  # the inbox always has it


def test_a_hundred_at_most_and_all_of_it_leaves_with_the_account() -> None:
    with _client() as client:
        me = _user(client, "Kavya")
        uid, at = uuid.UUID(me["user_id"]), _at(30)
        _sql(
            "insert into notify.reminders (id, user_id, body, at, minutes_before, remind_at) "
            "select gen_random_uuid(), $1, 'x', $2, 0, $2 from generate_series(1, $3::int)",
            uid,
            at,
            MAX_UPCOMING,
        )
        r = _put(client, me, at)[1]
        assert (r.status_code, r.json()["code"]) == (409, "REMINDERS_FULL")
        one = _mine(client, me, at)[0]["reminder_id"]
        assert _put(client, me, at, one)[1].status_code == 204  # changing one is fine
        svc = client.app.state.notifications
        assert len(svc.export_for(uid)["reminders"]) == MAX_UPCOMING
        svc.erase_user(uid)
        assert _mine(client, me, at) == []
