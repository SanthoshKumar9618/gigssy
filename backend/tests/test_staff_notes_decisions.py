"""A10: staff notes on a person, and one list of everything that waits for a decision."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

import pytest

from tests.test_disputes import _staff
from tests.test_ratings_noshows import _client, _db_ready, _sql, _user


def _ready() -> bool:
    return _db_ready() and bool(
        _sql("select to_regclass('identity.staff_notes') is not null as ok")[0]["ok"]
    )


pytestmark = pytest.mark.skipif(not _ready(), reason="needs migration 0045")


def _note(client: Any, staff: dict[str, Any], who: str, body: str = "Calls every week") -> int:
    url = f"/admin/v1/users/{who}/notes"
    return int(client.post(url, json={"body": body}, headers=staff["auth"]).status_code)


def _list(client: Any, staff: dict[str, Any]) -> list[dict[str, Any]]:
    r = client.get("/admin/v1/decisions", headers=staff["auth"])
    assert r.status_code == 200, r.text
    rows: list[dict[str, Any]] = r.json()
    return rows


def _report(client: Any) -> tuple[dict[str, Any], str]:
    """An open report that is the oldest of all, so the list's limit can't cut it off."""
    by, about = _user(client, "Reporter"), _user(client, "Reported Rao")
    report = uuid.uuid4()
    _sql(
        "insert into safety.reports (id, reporter_id, reported_user_id, reason, created_at) "
        "values ($1, $2, $3, 'fraud', now() - interval '20 years')",
        report,
        uuid.UUID(by["user_id"]),
        uuid.UUID(about["user_id"]),
    )
    return about, str(report)


# ---------------------------------------------------------------- notes
def test_a_note_is_for_staff_and_says_who_wrote_it() -> None:
    with _client() as client:
        who, admin, reviewer = _user(client, "Ravi"), _staff(client), _staff(client, "reviewer")
        assert _note(client, admin, who["user_id"]) == 204
        assert _note(client, reviewer, who["user_id"], "ID was hard to read") == 204
        url = f"/admin/v1/users/{who['user_id']}/notes"
        notes = client.get(url, headers=reviewer["auth"]).json()
        assert [n["body"] for n in notes] == ["ID was hard to read", "Calls every week"]
        assert notes[1]["author_name"] == "Staff Asha"
        log = _sql(
            "select data::text as d from ops.audit_log where action = 'note.add' "
            "and entity_id = $1",
            uuid.UUID(who["user_id"]),
        )
        assert len(log) == 2 and not any("week" in x["d"] for x in log)


def test_nobody_reads_notes_about_themselves() -> None:
    with _client() as client:
        who, admin, other = _user(client, "Ravi"), _staff(client), _staff(client)
        assert _note(client, other, admin["user_id"]) == 204
        assert _note(client, admin, admin["user_id"]) == 403
        own = f"/admin/v1/users/{admin['user_id']}/notes"
        assert client.get(own, headers=admin["auth"]).status_code == 403
        assert client.get(own, headers=who["auth"]).status_code == 403
        assert _note(client, admin, str(uuid.uuid4())) == 404
        assert _note(client, admin, who["user_id"], "   ") == 422


def test_notes_go_with_the_account() -> None:
    from gigssy.modules.identity.infra.deletion import SqlDeletions

    with _client() as client:
        who, admin = _user(client, "Leaving"), _staff(client)
        assert _note(client, admin, who["user_id"]) == 204
        with client.app.state.identity.session_factory.begin() as s:
            SqlDeletions(s).wipe_satellites(uuid.UUID(who["user_id"]), datetime.now(UTC))
        assert (
            _sql(
                "select count(*) as n from identity.staff_notes where user_id = $1",
                uuid.UUID(who["user_id"]),
            )[0]["n"]
            == 0
        )


# ---------------------------------------------------------------- the list
def test_the_list_shows_what_waits_and_who_has_it() -> None:
    with _client() as client:
        about, report = _report(client)
        admin, colleague = _staff(client), _staff(client)
        rows = _list(client, admin)
        assert [r["since"] for r in rows] == sorted(r["since"] for r in rows)
        row = next(r for r in rows if r["item_id"] == report)
        assert (row["queue"], row["person_name"], row["about"], row["owner_id"]) == (
            "report",
            "Reported Rao",
            "fraud",
            None,
        )
        assert row["person_id"] == about["user_id"]

        url = f"/admin/v1/decisions/report/{report}/owner"
        assert client.put(url, headers=admin["auth"]).status_code == 204
        assert client.put(url, headers=admin["auth"]).status_code == 204  # a double click
        assert client.put(url, headers=colleague["auth"]).status_code == 409
        row = next(r for r in _list(client, colleague) if r["item_id"] == report)
        assert (row["owner_id"], row["owner_name"]) == (admin["user_id"], "Staff Asha")
        assert client.delete(url, headers=colleague["auth"]).status_code == 204
        assert client.put(url, headers=colleague["auth"]).status_code == 204

        _sql("update safety.reports set status = 'dismissed' where id = $1", uuid.UUID(report))
        assert report not in [r["item_id"] for r in _list(client, admin)]
        assert client.put(url, headers=admin["auth"]).status_code == 404


def test_a_reviewer_sees_and_takes_only_id_checks() -> None:
    with _client() as client:
        _, report = _report(client)
        reviewer, who = _staff(client, "reviewer"), _user(client, "Nobody")
        assert {r["queue"] for r in _list(client, reviewer)} <= {"kyc"}
        url = f"/admin/v1/decisions/report/{report}/owner"
        assert client.put(url, headers=reviewer["auth"]).status_code == 403
        assert client.delete(url, headers=reviewer["auth"]).status_code == 403
        assert client.get("/admin/v1/decisions", headers=who["auth"]).status_code == 403
        _sql("delete from safety.reports where id = $1", uuid.UUID(report))
