"""Excel downloads, contacts in full for admins, and police verification switched off
(owner, 29 Dec 2026).

What must never happen: a reviewer getting a full number or a file, a download without a line
in the audit log, a filter ignored in silence, or a name that runs as a formula in Excel.
"""

from __future__ import annotations

import io
import re
import uuid
import zipfile
from dataclasses import replace
from datetime import UTC, date, datetime
from typing import Any
from xml.etree import ElementTree

import pytest

from gigssy.config import Settings, get_settings
from gigssy.modules.admin.infra.excel import Decrypt, build_workbook
from gigssy.modules.admin.infra.excel_data import (
    MONTHLY,
    REPORT_SHEETS,
    USERS,
    Column,
    ExportFilter,
    Sheet,
    query,
    sheets_for,
)
from tests.test_refunds import _db_ready, _sql, _user

needs_db = pytest.mark.skipif(not _db_ready(), reason="no Postgres with the Gigssy schema")
_NS = {"x": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
PLAIN = Decrypt(lambda b: b.decode(), lambda b: b.decode())


def read_xlsx(content: bytes) -> dict[str, list[dict[str, str]]]:
    """Sheet title -> rows as {column title: raw value}. Fails if any cell is a formula."""
    z = zipfile.ZipFile(io.BytesIO(content))
    shared = [
        "".join(t.text or "" for t in si.iterfind(".//x:t", _NS))
        for si in ElementTree.fromstring(z.read("xl/sharedStrings.xml")).iterfind("x:si", _NS)
    ]
    names = [
        str(s.get("name"))
        for s in ElementTree.fromstring(z.read("xl/workbook.xml")).iterfind(".//x:sheet", _NS)
    ]
    out: dict[str, list[dict[str, str]]] = {}
    for i, name in enumerate(names, start=1):
        root = ElementTree.fromstring(z.read(f"xl/worksheets/sheet{i}.xml"))
        assert root.find(".//x:f", _NS) is None, "a formula in the file"
        rows: list[dict[str, str]] = []
        for row in root.iterfind(".//x:row", _NS):
            cells = {}
            for c in row.iterfind("x:c", _NS):
                raw = c.findtext("x:v", "", _NS)
                column = re.sub(r"\d", "", str(c.get("r")))
                cells[column] = shared[int(raw)] if c.get("t") == "s" else raw
            rows.append(cells)
        head = rows[0] if rows else {}
        out[name] = [{head.get(k, k): v for k, v in r.items()} for r in rows[1:]]
    return out


# ---------------------------------------------------------------- no database needed
def test_cells_are_real_excel_values_and_never_formulas() -> None:
    sheet = Sheet(
        "t",
        "Test",
        [
            Column("Name"),
            Column("Mobile", "phone"),
            Column("Email", "email"),
            Column("Paid", "rupees"),
            Column("At", "time"),
            Column("Month", "month"),
        ],
        "",
        "",
        "",
    )
    late = datetime(2026, 12, 28, 20, 0, tzinfo=UTC)  # already the 29th in India
    rows = [
        ('=HYPERLINK("http://evil")', b"+919876543210", b"a@b.in", 5950, late, date(2026, 12, 1)),
        ("ಆಶಾ", b"", None, None, None, date(2026, 12, 1)),
    ]
    got = read_xlsx(build_workbook("t", ExportFilter(), [(sheet, rows)], PLAIN, "Admin"))
    first, second = got["Test"]
    assert first["Name"] == '=HYPERLINK("http://evil")'
    assert (first["Mobile"], first["Email"], float(first["Paid"])) == (
        "+919876543210",
        "a@b.in",
        59.5,
    )
    assert float(first["At"]) == pytest.approx(46385 + 1.5 / 24, abs=1e-6)  # 29 Dec 2026, 01:30
    assert second["Name"] == "ಆಶಾ" and second["Mobile"] == "(erased)" and "Email" not in second
    assert "About this file" in got


def test_a_filter_is_applied_or_refused_never_dropped() -> None:
    sql, values = query(USERS, ExportFilter(date(2026, 12, 1), date(2026, 12, 31), "active"))
    assert "u.status = :status" in sql and "u.created_at >=" in sql and "u.created_at <" in sql
    assert set(values) == {"first_day", "last_day", "status"}
    with pytest.raises(ValueError, match="city"):
        query(MONTHLY, ExportFilter(city="BLR"))


def test_one_persons_file_has_only_records_about_them() -> None:
    one = sheets_for("all", ExportFilter(user_id=uuid.uuid4()))
    assert "users" in {s.key for s in one} and "monthly" not in {s.key for s in one}
    assert all("user_id" in s.where for s in one)


def test_police_checks_are_off_unless_switched_on() -> None:
    assert Settings.__dataclass_fields__["police_checks_enabled"].default is False


# ---------------------------------------------------------------- with the database
def _client(**changes: Any) -> Any:
    from fastapi.testclient import TestClient

    from gigssy.main import create_app

    return TestClient(create_app(replace(get_settings(), app_env="test", **changes)))


def _download(client: Any, who: dict[str, Any], kind: str, **params: Any) -> Any:
    return client.post(f"/admin/v1/excel/{kind}", params=params, headers=who["auth"])


def _log(actor: str, action: str) -> list[Any]:
    return list(
        _sql(
            "select entity_type, entity_id, data::text as data from ops.audit_log "
            "where actor_id = $1 and action = $2 order by id",
            uuid.UUID(actor),
            action,
        )
    )


def _give_email(client: Any, who: dict[str, Any], email: str) -> None:
    from gigssy.modules.identity.application.passwords import hash_email

    identity = client.app.state.identity
    _sql(
        "insert into identity.credentials (user_id, email_hash, email_enc) values ($1, $2, $3)",
        uuid.UUID(who["user_id"]),
        hash_email(email, identity.pepper),
        identity.email_cipher.encrypt(email),
    )


def _gig(client_id: str, title: str, days_ago: int = 0) -> uuid.UUID:
    job = uuid.uuid4()
    _sql(
        "insert into jobs.jobs (id, client_id, category_code, city_code, title, description, "
        "pay_amount_paise, pay_unit, starts_at, ends_at, location, area_label, address_enc, "
        "created_at) values ($1, $2, 'delivery', 'BLR', $3, 'Carry a few boxes', 80000, 'day', "
        "now() + interval '1 day', now() + interval '2 days', "
        "st_setsrid(st_makepoint(77.6, 12.9), 4326)::geography, 'Indiranagar', '\\x00', "
        "now() - make_interval(days => $4))",
        job,
        uuid.UUID(client_id),
        title,
        days_ago,
    )
    return job


@needs_db
def test_every_report_runs_and_is_logged() -> None:
    client = _client()
    admin = _user(client, "Excel Admin", "admin")
    listed = client.get("/admin/v1/excel", headers=admin["auth"]).json()
    assert [r["kind"] for r in listed] == list(REPORT_SHEETS)
    for r in listed:
        kind = r["kind"]
        params: dict[str, Any] = {"first_day": "2026-01-01", "last_day": "2030-01-01"}
        values = {"city": "BLR", "category": "delivery", "user_id": admin["user_id"]}
        params |= {n: v for n, v in values.items() if n in r["filters"]}
        if r["statuses"] and "status" in r["filters"]:
            params["status"] = r["statuses"][0]
        got = _download(client, admin, kind, **params)
        assert got.status_code == 200, f"{kind}: {got.text}"
        sheets = read_xlsx(got.content)
        assert "About this file" in sheets and got.headers["x-export-rows"].isdigit()
        assert ".xlsx" in got.headers["content-disposition"]
    assert len(_log(admin["user_id"], "export.excel")) == len(listed)


@needs_db
def test_users_and_jobs_carry_names_numbers_and_emails() -> None:
    client = _client()
    admin, person = _user(client, "Excel Admin", "admin"), _user(client, "=Asha Rao")
    email = f"asha.{uuid.uuid4().hex[:8]}@example.com"
    _give_email(client, person, email)
    title = f"Boxes {uuid.uuid4().hex[:8]}"
    _gig(person["user_id"], title)
    _gig(person["user_id"], title + " old", days_ago=400)

    r = _download(client, admin, "all", user_id=person["user_id"])
    assert r.status_code == 200, r.text
    got = read_xlsx(r.content)
    [row] = got["Users"]
    assert (row["Name"], row["Email"], row["Gigs posted"]) == ("=Asha Rao", email, "2")
    assert row["Mobile"].startswith("+91") and row["ID"] == person["user_id"]
    assert {j["Title"] for j in got["Jobs"]} == {title, title + " old"}
    assert "Month by month" not in got
    [entry] = _log(admin["user_id"], "export.excel")
    assert (entry["entity_type"], str(entry["entity_id"])) == ("user", person["user_id"])

    # The days filter leaves the old one out.
    today = date.today().isoformat()
    recent = _download(client, admin, "jobs", user_id=person["user_id"], first_day=today[:8] + "01")
    assert title + " old" not in {j["Title"] for j in read_xlsx(recent.content)["Jobs"]}


@needs_db
def test_month_by_month_counts_new_jobs() -> None:
    client = _client()
    admin, person = _user(client, "Excel Admin", "admin"), _user(client, "Month Mala")

    def posted() -> int:
        r = _download(client, admin, "monthly")
        assert r.status_code == 200, r.text
        rows = read_xlsx(r.content)
        by_category = sum(int(float(x["Posted"])) for x in rows["Jobs by month and category"])
        assert by_category == sum(int(float(x["Jobs posted"])) for x in rows["Month by month"])
        return int(float(rows["Month by month"][0]["Jobs posted"]))

    before = posted()
    _gig(person["user_id"], "Monthly boxes")
    assert posted() == before + 1


@needs_db
def test_who_may_download_and_what_is_refused() -> None:
    client = _client()
    admin, reviewer = _user(client, "Excel Admin", "admin"), _user(client, "Rev", "reviewer")
    plain = _user(client, "Plain Pari")
    for who in (reviewer, plain):
        assert _download(client, who, "users").status_code == 403
        assert client.get("/admin/v1/excel", headers=who["auth"]).status_code == 403
    for kind, params in (
        ("payments", {"city": "BLR"}),
        ("monthly", {"city": "BLR"}),
        ("jobs", {"status": "active"}),
        ("jobs", {"first_day": "2026-12-02", "last_day": "2026-12-01"}),
    ):
        r = _download(client, admin, kind, **params)
        assert (r.status_code, r.json()["code"]) == (422, "EXPORT_FILTER"), r.text
    assert _log(admin["user_id"], "export.excel") == []


@needs_db
def test_only_admins_see_phone_and_email_and_it_is_logged() -> None:
    client = _client()
    admin, reviewer = _user(client, "Contact Admin", "admin"), _user(client, "Rev", "reviewer")
    person = _user(client, "Contact Chitra")
    email = f"chitra.{uuid.uuid4().hex[:8]}@example.com"
    _give_email(client, person, email)
    path = f"/admin/v1/users/{person['user_id']}"

    full = client.get(path, headers=admin["auth"]).json()
    assert full["email"] == email and full["phone"][-4:] == full["phone_masked"][-4:]
    assert len(full["phone"]) == 13
    [found] = client.get("/admin/v1/users", params={"q": email}, headers=admin["auth"]).json()
    assert (found["user_id"], found["phone"]) == (person["user_id"], full["phone"])

    masked = client.get(path, headers=reviewer["auth"]).json()
    assert (masked["phone"], masked["email"]) == (None, None)
    assert "•" in masked["phone_masked"]
    log = _log(admin["user_id"], "pii.contact")
    assert [e["entity_type"] for e in log] == ["user", "user_list"]
    assert email not in str(log) and full["phone"] not in str(log)
    assert _log(reviewer["user_id"], "pii.contact") == []


@needs_db
def test_with_police_checks_off_no_gig_asks_for_one() -> None:
    off = _client(police_checks_enabled=False)
    person = _user(off, "Driver Dev")
    assert not any(c["requires_police_check"] for c in off.get("/v1/meta").json()["categories"])
    rules = off.app.state.container.jobs.rules
    assert rules.requires_police_check("driving") is False
    r = off.post(
        "/v1/police-checks",
        json={"certificate_media_id": str(uuid.uuid4())},
        headers=person["auth"],
    )
    assert (r.status_code, r.json()["code"]) == (409, "POLICE_CHECKS_OFF")
    on = _client(police_checks_enabled=True)
    assert on.app.state.container.jobs.rules.requires_police_check("driving") is True
