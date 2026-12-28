"""Redesign 6.3: the audit log page and staff roles.

* Only admins read or export the log; an export is itself logged.
* Paging never skips or repeats; filters: who, kind, action, person, days in India.
* An admin adds and removes reviewers in the console. The admin role is only changed with
  ``python -m gigssy.staff_role``, and the last admin stays.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import pytest

from gigssy import staff_role
from tests.test_identity import random_phone
from tests.test_refunds import _client, _db_ready, _login, _sql, _user

pytestmark = pytest.mark.skipif(not _db_ready(), reason="no Postgres with the Gigssy schema")


def _audit(client: Any, who: dict[str, Any], **params: Any) -> dict[str, Any]:
    r = client.get("/admin/v1/audit", params=params, headers=who["auth"])
    assert r.status_code == 200, r.text
    body: dict[str, Any] = r.json()
    return body


def _entry(actor: str, action: str, about: str, days_ago: int = 0, kind: str = "staff") -> None:
    _sql(
        "insert into ops.audit_log (actor_id, actor_kind, action, entity_type, entity_id, data, "
        "ip, created_at) values ($1, $2, $3, 'user', $4, '{\"note\": \"why\"}', '10.1.2.3', "
        "now() - make_interval(days => $5))",
        uuid.UUID(actor),
        kind,
        action,
        uuid.UUID(about),
        days_ago,
    )


def _reviewer(
    client: Any, who: dict[str, Any], user_id: str, on: bool, why: str = "New hire"
) -> Any:
    return client.put(
        f"/admin/v1/staff/{user_id}/reviewer", json={"on": on, "reason": why}, headers=who["auth"]
    )


def test_pages_and_filters() -> None:
    with _client() as client:
        admin, person = _user(client, "Audit Admin", "admin"), _user(client, "Audited Ravi")
        me, them = admin["user_id"], person["user_id"]
        for action in ("user.suspend", "user.unsuspend", "report.warn", "userx.other"):
            _entry(me, action, them)
        _entry(them, "data.export", them, kind="user")

        first = _audit(client, admin, about_id=them, limit=2)
        second = _audit(client, admin, about_id=them, limit=2, before=first["next_before"])
        third = _audit(client, admin, about_id=them, limit=2, before=second["next_before"])
        got = [i["action"] for page in (first, second, third) for i in page["items"]]
        assert got == [
            "data.export",
            "userx.other",
            "report.warn",
            "user.unsuspend",
            "user.suspend",
        ]
        assert third["next_before"] is None

        staff_only = _audit(client, admin, actor_id=me, kind="staff", group="user")["items"]
        assert [i["action"] for i in staff_only] == ["user.unsuspend", "user.suspend"]
        row = staff_only[0]
        assert (row["actor_name"], row["about_name"], row["data"], row["ip"]) == (
            "Audit Admin",
            "Audited Ravi",
            {"note": "why"},
            "10.1.2.3",
        )
        # Where an app user was is nobody's business here.
        assert _audit(client, admin, about_id=them, kind="user")["items"][0]["ip"] is None


def test_days_are_indian_days() -> None:
    with _client() as client:
        admin, person = _user(client, "Audit Admin", "admin"), _user(client, "Day Diya")
        _entry(admin["user_id"], "user.suspend", person["user_id"])
        today = datetime.now(ZoneInfo("Asia/Kolkata")).date()
        yesterday = today - timedelta(days=1)

        def count(**days: Any) -> int:
            return len(_audit(client, admin, about_id=person["user_id"], **days)["items"])

        assert count(first_day=today, last_day=today) == 1
        assert count(last_day=yesterday) == 0
        assert count(first_day=today + timedelta(days=1)) == 0
        # 00:10 in India is still the day before in UTC
        at = datetime(today.year, today.month, today.day, 0, 10, tzinfo=ZoneInfo("Asia/Kolkata"))
        night = _user(client, "Night Nila")
        _sql(
            "insert into ops.audit_log (actor_kind, action, entity_type, entity_id, created_at) "
            "values ('system', 'user.suspend', 'user', $1, $2)",
            uuid.UUID(night["user_id"]),
            at,
        )
        got = _audit(client, admin, about_id=night["user_id"], first_day=today, last_day=today)
        assert len(got["items"]) == 1


def test_names_the_person_behind_a_check() -> None:
    with _client() as client:
        admin, person = _user(client, "Audit Admin", "admin"), _user(client, "Checked Chitra")
        check = uuid.uuid4()
        _sql(
            "insert into trust.police_checks (id, user_id, status) values ($1, $2, 'requested')",
            check,
            uuid.UUID(person["user_id"]),
        )
        _sql(
            "insert into ops.audit_log (actor_id, actor_kind, action, entity_type, entity_id) "
            "values ($1, 'staff', 'police.reject', 'police_check', $2)",
            uuid.UUID(admin["user_id"]),
            check,
        )
        [row] = _audit(client, admin, about_id=person["user_id"])["items"]
        assert (row["action"], row["about_name"]) == ("police.reject", "Checked Chitra")


def test_an_export_is_logged_and_only_admins_get_in() -> None:
    with _client() as client:
        admin, reviewer = _user(client, "Audit Admin", "admin"), _user(client, "Rev", "reviewer")
        plain = _user(client, "Plain Pari")
        _entry(admin["user_id"], "user.suspend", plain["user_id"])
        for who in (reviewer, plain):
            assert client.get("/admin/v1/audit", headers=who["auth"]).status_code == 403
            assert client.post("/admin/v1/audit/export", headers=who["auth"]).status_code == 403
            assert client.get("/admin/v1/staff", headers=who["auth"]).status_code == 403
            assert _reviewer(client, who, plain["user_id"], True).status_code == 403

        r = client.post(
            "/admin/v1/audit/export", params={"about_id": plain["user_id"]}, headers=admin["auth"]
        )
        assert r.status_code == 200, r.text
        assert ([i["action"] for i in r.json()["items"]], r.json()["more"]) == (
            ["user.suspend"],
            False,
        )
        [row] = _audit(client, admin, actor_id=admin["user_id"], group="audit")["items"]
        assert row["action"] == "audit.export"
        assert row["data"] == {"rows": 1, "filters": {"about_id": plain["user_id"]}}


def test_an_admin_adds_and_removes_a_reviewer() -> None:
    with _client() as client:
        admin = _user(client, "Boss Asha", "admin")
        phone = random_phone()
        person = _login(client, phone, "New Reviewer")
        uid = person["user_id"]

        assert _reviewer(client, admin, uid, True, "x").status_code == 422  # a real reason
        r = _reviewer(client, admin, uid, True)
        assert (r.status_code, r.json()["changed"]) == (200, True)
        assert _reviewer(client, admin, uid, True).json()["changed"] is False  # and no audit row

        # It counts from the next token refresh, without signing in again.
        pair = client.post(
            "/v1/auth/refresh", json={"refresh_token": person["refresh_token"]}
        ).json()
        as_reviewer = {"Authorization": f"Bearer {pair['access_token']}"}
        assert client.get("/admin/v1/kpis", headers=as_reviewer).status_code == 200

        rows = client.get("/admin/v1/staff", headers=admin["auth"]).json()
        row = next(m for m in rows if m["user_id"] == uid)
        assert row["roles"] == ["reviewer"]
        assert row["last_active"] is not None
        assert phone not in str(rows)

        assert _reviewer(client, admin, uid, False, "Left the team").json()["changed"] is True
        pair = client.post("/v1/auth/refresh", json={"refresh_token": pair["refresh_token"]}).json()
        after = {"Authorization": f"Bearer {pair['access_token']}"}
        assert client.get("/admin/v1/kpis", headers=after).status_code == 403
        assert client.get("/v1/me", headers=after).status_code == 200  # still a normal user

        log = _audit(client, admin, about_id=uid, group="staff")["items"]
        assert [(i["action"], i["data"]["reason"]) for i in log] == [
            ("staff.role_removed", "Left the team"),
            ("staff.role_granted", "New hire"),
        ]


def test_the_console_never_touches_an_admin_or_a_closed_account() -> None:
    with _client() as client:
        a, b = _user(client, "Boss One", "admin"), _user(client, "Boss Two", "admin")
        for on in (True, False):
            assert _reviewer(client, a, b["user_id"], on).status_code == 409
        gone = _user(client, "Gone Gita")
        _sql(
            "update identity.users set status = 'suspended' where id = $1",
            uuid.UUID(gone["user_id"]),
        )
        assert _reviewer(client, a, gone["user_id"], True).status_code == 409
        assert _reviewer(client, a, str(uuid.uuid4()), True).status_code == 404


def _roles(user_id: str) -> set[str]:
    rows = _sql("select role from identity.user_roles where user_id = $1", uuid.UUID(user_id))
    return {r["role"] for r in rows} & {"reviewer", "admin"}


def test_the_command_line_makes_and_removes_admins(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("builtins.input", lambda _p="": "yes")
    with _client() as client:
        _user(client, "Other Admin", "admin")  # so this one is never the last
        phone = random_phone()
        uid = _login(client, phone, "Cli Admin")["user_id"]
    staff_role.main(["--phone", phone, "--give", "admin"])
    assert _roles(uid) == {"reviewer", "admin"}
    with pytest.raises(SystemExit, match="already"):
        staff_role.main(["--phone", phone, "--give", "admin"])
    with pytest.raises(SystemExit, match="--take admin"):
        staff_role.main(["--phone", phone, "--take", "reviewer"])

    monkeypatch.setattr(staff_role, "_OTHER_ADMINS", "select 0 where cast(:id as uuid) is not null")
    with pytest.raises(SystemExit, match="last admin"):
        staff_role.main(["--phone", phone, "--take", "admin"])
    assert _roles(uid) == {"reviewer", "admin"}
    monkeypatch.undo()

    monkeypatch.setattr("builtins.input", lambda _p="": "no")
    with pytest.raises(SystemExit, match="Cancelled"):
        staff_role.main(["--phone", phone, "--take", "admin"])
    monkeypatch.setattr("builtins.input", lambda _p="": "yes")
    staff_role.main(["--phone", phone, "--take", "admin"])
    assert _roles(uid) == set()
    log = _sql(
        "select action, data->>'via' as via from ops.audit_log where entity_id = $1 order by id",
        uuid.UUID(uid),
    )
    assert [(r["action"], r["via"]) for r in log] == [
        ("staff.role_granted", "cli"),
        ("staff.role_removed", "cli"),
    ]
