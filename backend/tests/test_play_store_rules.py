"""Google Play rules end to end, on the local Docker database (11 Dec 2026):

- user-generated content: no posting or applying until the current Terms + Privacy are
  accepted, and the acceptance is stored with its version;
- /v1/meta gives the app the documents and the no-app deletion page;
- sign out on every phone;
- account deletion WITHOUT the app (phone + texted code), visible to admins.
"""

from __future__ import annotations

import random
import uuid
from typing import Any

import pytest

from gigssy.modules.identity.application.use_cases import LEGAL_VERSION, hash_phone
from tests.legal_helper import accept_terms
from tests.test_admin_jobs import _user as _staff_user
from tests.test_jobs import _client, _db_ready, _job_body, _spot, _sql
from tests.test_jobs import _user as _ready_user

pytestmark = pytest.mark.skipif(not _db_ready(), reason="no Postgres with the Gigssy schema")


def _phone() -> str:
    return f"+9193{random.randint(0, 99_999_999):08d}"


def _code(client: Any, phone: str) -> str:
    assert client.post("/v1/auth/otp/request", json={"phone_e164": phone}).status_code == 202
    sent_to, code = client.app.state.identity.sender.sent[-1]
    assert sent_to == phone
    return str(code)


def _new_account(client: Any, *, kyc: bool = True) -> dict[str, Any]:
    """A brand-new account that has NOT accepted the terms yet (what the app sees first)."""
    phone = _phone()
    body: dict[str, Any] = client.post(
        "/v1/auth/otp/verify",
        json={"phone_e164": phone, "code": _code(client, phone), "display_name": "New Person"},
    ).json()
    if kyc:
        _sql(
            "update identity.users set kyc_status = 'verified' where id = $1",
            uuid.UUID(body["user_id"]),
        )
    body["auth"] = {"Authorization": f"Bearer {body['access_token']}"}
    body["phone"] = phone
    return body


# ---------------------------------------------------------------- terms gate
def test_no_posting_or_applying_until_the_current_terms_are_accepted() -> None:
    lat, lng = _spot()
    with _client() as client:
        newbie = _new_account(client)
        me = client.get("/v1/me", headers=newbie["auth"]).json()
        assert me["terms_accepted"] is False

        resp = client.post("/v1/jobs", json=_job_body(lat, lng), headers=newbie["auth"])
        assert resp.status_code == 403 and resp.json()["code"] == "TERMS_REQUIRED"

        poster = _ready_user(client, "Poster Priya")
        job = client.post("/v1/jobs", json=_job_body(lat, lng), headers=poster["auth"]).json()
        resp = client.post(
            f"/v1/jobs/{job['job_id']}/applications", json={}, headers=newbie["auth"]
        )
        assert resp.status_code == 403 and resp.json()["code"] == "TERMS_REQUIRED"

        old = client.post("/v1/me/legal", json={"version": "2020-01"}, headers=newbie["auth"])
        assert old.status_code == 409 and old.json()["code"] == "TERMS_OUTDATED"

        ok = client.post("/v1/me/legal", json={"version": LEGAL_VERSION}, headers=newbie["auth"])
        assert ok.status_code == 200 and ok.json()["terms_accepted"] is True
        again = client.post("/v1/me/legal", json={"version": LEGAL_VERSION}, headers=newbie["auth"])
        assert again.status_code == 200

        rows = _sql(
            "select purpose, version, withdrawn_at from identity.consents where user_id = $1 "
            "order by purpose",
            uuid.UUID(newbie["user_id"]),
        )
        # Proof of what was accepted, once each (accepting twice adds nothing)
        assert [(r["purpose"], r["version"], r["withdrawn_at"]) for r in rows] == [
            ("privacy", LEGAL_VERSION, None),
            ("terms", LEGAL_VERSION, None),
        ]
        withdraw = client.delete("/v1/me/consents/terms", headers=newbie["auth"])
        assert withdraw.status_code in (400, 409, 422)

        applied = client.post(
            f"/v1/jobs/{job['job_id']}/applications", json={}, headers=newbie["auth"]
        )
        assert applied.status_code == 201, applied.text
        posted = client.post("/v1/jobs", json=_job_body(lat, lng), headers=newbie["auth"])
        assert posted.status_code == 201, posted.text


def test_an_older_acceptance_asks_again_after_the_terms_change() -> None:
    with _client() as client:
        who = _new_account(client)
        uid = uuid.UUID(who["user_id"])
        for purpose in ("terms", "privacy"):
            _sql(
                "insert into identity.consents (id, user_id, purpose, version) "
                "values (gen_random_uuid(), $1, $2, '2025-01')",
                uid,
                purpose,
            )
        assert client.get("/v1/me", headers=who["auth"]).json()["terms_accepted"] is False
        accept_terms(client, who)
        assert client.get("/v1/me", headers=who["auth"]).json()["terms_accepted"] is True
        history = _sql(
            "select version, withdrawn_at is null as active from identity.consents "
            "where user_id = $1 and purpose = 'terms' order by granted_at",
            uid,
        )
        # the old acceptance is kept as history, closed; the new one is active
        assert [(h["version"], h["active"]) for h in history] == [
            ("2025-01", False),
            (LEGAL_VERSION, True),
        ]


def test_meta_gives_the_app_the_documents_and_the_deletion_page() -> None:
    with _client() as client:
        legal = client.get("/v1/meta").json()["legal"]
    assert legal["version"] == LEGAL_VERSION
    for key, path in (
        ("terms_url", "/terms"),
        ("privacy_url", "/privacy"),
        ("delete_account_url", "/delete-account"),
    ):
        assert legal[key].startswith("https://") and legal[key].endswith(path)


# ---------------------------------------------------------------- sign out
def test_sign_out_on_one_phone_and_on_every_phone() -> None:
    with _client() as client:
        first = _new_account(client)
        second: dict[str, Any] = client.post(
            "/v1/auth/otp/verify",
            json={"phone_e164": first["phone"], "code": _code(client, first["phone"])},
        ).json()
        third: dict[str, Any] = client.post(
            "/v1/auth/otp/verify",
            json={"phone_e164": first["phone"], "code": _code(client, first["phone"])},
        ).json()
        assert first["user_id"] == second["user_id"] == third["user_id"]

        # Normal sign-out: only this phone
        assert (
            client.post(
                "/v1/auth/logout", json={"refresh_token": third["refresh_token"]}
            ).status_code
            == 204
        )
        gone = client.post("/v1/auth/refresh", json={"refresh_token": third["refresh_token"]})
        assert gone.status_code == 403 and gone.json()["code"] == "SESSION_REVOKED"
        still = client.post("/v1/auth/refresh", json={"refresh_token": second["refresh_token"]})
        assert still.status_code == 200
        second["refresh_token"] = still.json()["refresh_token"]

        # Lost phone: every phone
        assert client.post("/v1/auth/logout-all", headers=first["auth"]).status_code == 204
        for token in (first["refresh_token"], second["refresh_token"]):
            dead = client.post("/v1/auth/refresh", json={"refresh_token": token})
            assert dead.status_code == 403 and dead.json()["code"] == "SESSION_REVOKED"
        assert client.post("/v1/auth/logout-all").status_code == 401  # needs a signed-in user


# ---------------------------------------------------------------- deletion without the app
def test_deletion_from_the_website_with_a_texted_code() -> None:
    with _client() as client:
        who = _new_account(client)
        admin = _staff_user(client, "Admin Ada", "admin")
        url = "/v1/account/deletion-request"

        wrong = client.post(url, json={"phone_e164": who["phone"], "code": "000000"})
        assert wrong.status_code == 401
        assert (
            client.get("/v1/me", headers=who["auth"]).json()["status"] == "active"
        )  # nothing happened

        resp = client.post(
            url, json={"phone_e164": who["phone"], "code": _code(client, who["phone"])}
        )
        assert resp.status_code == 202, resp.text
        assert resp.json()["status"] == "deletion_pending"
        assert resp.json()["undo_window_days"] == 7
        assert client.get("/v1/me", headers=who["auth"]).json()["status"] == "deletion_pending"

        # Asking again (e.g. a double click) gives the same request, not a second one
        again = client.post(
            url, json={"phone_e164": who["phone"], "code": _code(client, who["phone"])}
        )
        assert again.status_code == 202
        assert again.json()["erase_after"] == resp.json()["erase_after"]

        # Admins see it in the deletion tracker, linked to the account
        tracker = client.get("/admin/v1/deletion-requests", headers=admin["auth"]).json()
        rows = [r for r in tracker if r["user_id"] == who["user_id"]]
        assert len(rows) == 1 and rows[0]["status"] == "requested"

        # The 7-day undo works the same as for an in-app request
        assert client.post("/v1/me/deletion-request/cancel", headers=who["auth"]).status_code == 204
        assert client.get("/v1/me", headers=who["auth"]).json()["status"] == "active"


def test_website_deletion_for_a_number_without_an_account_creates_nothing() -> None:
    with _client() as client:
        phone = _phone()
        resp = client.post(
            "/v1/account/deletion-request",
            json={"phone_e164": phone, "code": _code(client, phone)},
        )
        assert resp.status_code == 404
        pepper = client.app.state.identity.pepper
        found = _sql(
            "select count(*) as n from identity.users where phone_hash = $1",
            hash_phone(phone, pepper),
        )
        assert found[0]["n"] == 0  # unlike sign-in, this never creates an account
