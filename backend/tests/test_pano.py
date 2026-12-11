"""Phase 3d: the 360° photo: upload, attach to a job, view only after unlock (BR-06).

* Client uploads (signed PUT), completes, attaches it to their job.
* Everyone sees ``has_pano``; only the client and an UNLOCKED freelancer get a signed URL.
* Others' uploads, wrong purpose, someone else's job, closed jobs: refused.
"""

from __future__ import annotations

import asyncio
import random
import uuid
from collections.abc import Iterator
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from gigssy.config import get_settings
from tests.legal_helper import accept_terms


def _dsn() -> str:
    return get_settings().database_url.replace("postgresql+asyncpg://", "postgresql://")


def _sql(query: str, *args: object) -> Any:
    import asyncpg

    async def run() -> Any:
        conn = await asyncpg.connect(_dsn(), timeout=3)
        try:
            return await conn.fetch(query, *args)
        finally:
            await conn.close()

    return asyncio.run(run())


def _db_ready() -> bool:
    try:
        return bool(_sql("select to_regclass('chat.presence') is not null as ok")[0]["ok"])
    except Exception:
        return False


pytestmark = pytest.mark.skipif(not _db_ready(), reason="no Postgres at migration 0007")


@pytest.fixture(autouse=True)
def _price_in_force() -> Iterator[None]:
    _sql(
        "insert into payments.price_book (kind, category_code, amount_paise, valid_from, "
        "valid_to) values ('unlock', 'delivery', 2900, '2026-01-01', '2026-12-01') "
        "on conflict do nothing"
    )
    yield
    _sql(
        "delete from payments.price_book where kind = 'unlock' and category_code = 'delivery' "
        "and valid_from = '2026-01-01' and valid_to = '2026-12-01'"
    )


def _client() -> Any:
    from fastapi.testclient import TestClient

    from gigssy.main import create_app

    return TestClient(create_app(replace(get_settings(), app_env="test")))


def _user(client: Any, name: str) -> dict[str, Any]:
    phone = f"+9190{random.randint(0, 99_999_999):08d}"
    client.post("/v1/auth/otp/request", json={"phone_e164": phone})
    _, code = client.app.state.identity.sender.sent[-1]
    body: dict[str, Any] = client.post(
        "/v1/auth/otp/verify", json={"phone_e164": phone, "code": code, "display_name": name}
    ).json()
    accept_terms(client, body)
    _sql(
        "update identity.users set kyc_status = 'verified' where id = $1",
        uuid.UUID(body["user_id"]),
    )
    body["auth"] = {"Authorization": f"Bearer {body['access_token']}"}
    return body


def _upload(client: Any, who: dict[str, Any], purpose: str = "job_360") -> str:
    r = client.post(
        "/v1/media/upload-url",
        json={"purpose": purpose, "content_type": "image/jpeg", "size_bytes": 3_000_000},
        headers=who["auth"],
    )
    assert r.status_code == 201, r.text
    media_id: str = r.json()["media_id"]
    assert client.post(f"/v1/media/{media_id}/complete", headers=who["auth"]).status_code == 204
    return media_id


def _job(client: Any, owner: dict[str, Any]) -> str:
    start = datetime.now(UTC) + timedelta(days=1)
    r = client.post(
        "/v1/jobs",
        json={
            "category_code": "delivery",
            "title": "Shift furniture upstairs",
            "description": "Sofa and two chairs to the 2nd floor.",
            "pay_amount_paise": 90000,
            "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(hours=2)).isoformat(),
            "lat": -22.5,
            "lng": 63.5,
            "area_label": "Whitefield",
            "address": "#22, ITPL Main Road, Whitefield, Bengaluru 560066",
        },
        headers=owner["auth"],
    )
    assert r.status_code == 201, r.text
    job_id: str = r.json()["job_id"]
    return job_id


def test_pano_only_for_client_and_unlocked_freelancer() -> None:
    with _client() as client:
        owner, worker, stranger = (
            _user(client, "Client Usha"),
            _user(client, "Worker Imran"),
            _user(client, "Stranger Tom"),
        )
        job_id = _job(client, owner)
        media_id = _upload(client, owner)
        assert (
            client.put(
                f"/v1/jobs/{job_id}/pano", json={"media_id": media_id}, headers=owner["auth"]
            ).status_code
            == 204
        )

        detail = client.get(f"/v1/jobs/{job_id}", headers=stranger["auth"]).json()
        assert detail["has_pano"] is True and detail["address_revealed"] is False
        locked = client.get(f"/v1/jobs/{job_id}/pano", headers=stranger["auth"])
        assert locked.status_code == 403 and locked.json()["code"] == "PANO_LOCKED"

        mine = client.get(f"/v1/jobs/{job_id}/pano", headers=owner["auth"]).json()
        assert media_id in mine["url"] and mine["expires_in_seconds"] == 300

        # Accepted but not paid: still locked
        app = client.post(f"/v1/jobs/{job_id}/applications", json={}, headers=worker["auth"]).json()
        client.post(f"/v1/applications/{app['application_id']}/accept", headers=owner["auth"])
        assert client.get(f"/v1/jobs/{job_id}/pano", headers=worker["auth"]).status_code == 403

        order = client.post(
            "/v1/unlocks", json={"application_id": app["application_id"]}, headers=worker["auth"]
        ).json()
        gw = client.app.state.payments.gateways.get("fake")
        body, sig = gw.capture(order["gateway_order_id"], order["amount_paise"])
        client.post("/v1/webhooks/fake", content=body, headers={"X-Razorpay-Signature": sig})
        client.app.state.container.relay.drain()  # ContactUnlocked -> application 'unlocked'
        opened = client.get(f"/v1/jobs/{job_id}/pano", headers=worker["auth"])
        assert opened.status_code == 200 and "ttl=300" in opened.json()["url"]


def test_only_the_client_can_attach_their_own_job_360_upload() -> None:
    with _client() as client:
        owner, other = _user(client, "Client Vani"), _user(client, "Other Om")
        job_id = _job(client, owner)
        foreign = _upload(client, other)
        wrong_purpose = _upload(client, owner, purpose="avatar")
        good = _upload(client, owner)

        def attach(who: dict[str, Any], media: str) -> Any:
            return client.put(
                f"/v1/jobs/{job_id}/pano", json={"media_id": media}, headers=who["auth"]
            )

        assert attach(owner, foreign).status_code == 404  # someone else's file
        assert attach(owner, wrong_purpose).status_code == 422
        assert attach(other, good).status_code == 403  # someone else's job
        assert attach(owner, good).status_code == 204
        assert client.get(f"/v1/jobs/{job_id}/pano", headers=other["auth"]).status_code == 403

        assert client.delete(f"/v1/jobs/{job_id}/pano", headers=owner["auth"]).status_code == 204
        gone = client.get(f"/v1/jobs/{job_id}/pano", headers=owner["auth"])
        assert gone.status_code == 404
        # Completing someone else's upload is refused too
        assert client.post(f"/v1/media/{good}/complete", headers=other["auth"]).status_code == 404


def test_closed_job_photo_cannot_change() -> None:
    with _client() as client:
        owner = _user(client, "Client Wasim")
        job_id = _job(client, owner)
        client.post(
            f"/v1/jobs/{job_id}/cancel", json={"reason": "not needed"}, headers=owner["auth"]
        )
        r = client.put(
            f"/v1/jobs/{job_id}/pano",
            json={"media_id": _upload(client, owner)},
            headers=owner["auth"],
        )
        assert r.status_code == 409
