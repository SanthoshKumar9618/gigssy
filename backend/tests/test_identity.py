"""Phase 1 Identity: unit tests (in-memory) and end-to-end tests (real Postgres).

The end-to-end tests drive the HTTP API exactly as the mobile app will, and then look at the
rows in Postgres to prove that data is persisted, encrypted and survives an API restart.
They are skipped automatically when no database with the Gigssy schema is reachable.
"""

from __future__ import annotations

import asyncio
import random
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from gigssy.config import Settings, get_settings
from gigssy.modules.identity.application.use_cases import RequestOtp, RequestOtpCmd
from gigssy.modules.identity.domain.models import OtpRateLimited
from gigssy.modules.identity.infra.adapters import (
    AesGcmPhoneCipher,
    ConsoleOtpSender,
    InMemoryIdentityUoW,
    JwtAccessTokens,
)
from gigssy.shared.kernel import Unauthorized

T0 = datetime(2026, 12, 6, 3, 30, tzinfo=UTC)
KEY = "dGVzdC1vbmx5LXBpaS1rZXktMzItYnl0ZXMtbG9uZyE="


class Clock:
    def __init__(self, now: datetime = T0) -> None:
        self.t = now

    def now(self) -> datetime:
        return self.t


def random_phone() -> str:
    return f"+9198{random.randint(0, 99_999_999):08d}"


# ================================================================ unit tests (no DB)
def test_otp_rate_limit_per_phone_is_3_per_10_minutes() -> None:
    clock, sender = Clock(), ConsoleOtpSender(echo=False)
    request = RequestOtp(InMemoryIdentityUoW(), sender, clock, b"pepper")
    for _ in range(3):
        request(RequestOtpCmd("+919876543210"))
    with pytest.raises(OtpRateLimited):
        request(RequestOtpCmd("+919876543210"))
    assert len(sender.sent) == 3  # the 4th code was never sent
    clock.t += timedelta(minutes=10, seconds=1)  # window passed -> allowed again
    request(RequestOtpCmd("+919876543210"))


def test_otp_rate_limit_per_ip_is_10_per_hour() -> None:
    request = RequestOtp(InMemoryIdentityUoW(), ConsoleOtpSender(echo=False), Clock(), b"p")
    for i in range(10):
        request(RequestOtpCmd(f"+91987654{i:04d}", request_ip="203.0.113.7"))
    with pytest.raises(OtpRateLimited):
        request(RequestOtpCmd("+919999999999", request_ip="203.0.113.7"))
    request(RequestOtpCmd("+919999999999", request_ip="203.0.113.8"))  # other IP is fine


def test_phone_cipher_round_trips_and_is_randomised() -> None:
    cipher = AesGcmPhoneCipher(KEY)
    a, b = cipher.encrypt("+919876543210"), cipher.encrypt("+919876543210")
    assert a != b  # fresh nonce each time: equal phones do not produce equal ciphertexts
    assert b"9876543210" not in a
    assert cipher.decrypt(a) == "+919876543210"


def test_phone_cipher_rejects_wrong_key_size() -> None:
    with pytest.raises(ValueError):
        AesGcmPhoneCipher("c2hvcnQ=")  # 5 bytes


SECRET_A = "test-secret-a-at-least-32-bytes-long!!"
SECRET_B = "test-secret-b-at-least-32-bytes-long!!"


def test_jwt_round_trip_and_rejections() -> None:
    import uuid

    uid = uuid.uuid4()
    tok = JwtAccessTokens(SECRET_A).issue(uid, frozenset({"client"}))
    assert JwtAccessTokens(SECRET_A).verify(tok) == (uid, frozenset({"client"}))
    with pytest.raises(Unauthorized):
        JwtAccessTokens(SECRET_B).verify(tok)  # wrong signature
    with pytest.raises(Unauthorized):
        JwtAccessTokens(SECRET_A, audience="gigssy-admin").verify(tok)  # app token != admin
    issued_an_hour_ago = JwtAccessTokens(SECRET_A, Clock(datetime.now(UTC) - timedelta(hours=1)))
    with pytest.raises(Unauthorized):  # 15-minute TTL has passed
        JwtAccessTokens(SECRET_A).verify(issued_an_hour_ago.issue(uid, frozenset()))


def test_jwt_refuses_short_secret() -> None:
    with pytest.raises(ValueError):
        JwtAccessTokens("too-short")


def test_config_refuses_dev_secrets_outside_local() -> None:
    from dataclasses import replace

    from gigssy.config import InsecureConfiguration

    prod = replace(get_settings(), app_env="production")
    with pytest.raises(InsecureConfiguration):
        prod.assert_safe_for_environment()


# ================================================================ end-to-end (real Postgres)
def _db_has_schema() -> bool:
    try:
        import asyncpg

        async def probe() -> bool:
            dsn = get_settings().database_url.replace("postgresql+asyncpg://", "postgresql://")
            conn = await asyncpg.connect(dsn, timeout=15)
            try:
                return bool(await conn.fetchval("select to_regclass('identity.users') is not null"))
            finally:
                await conn.close()

        return asyncio.run(probe())
    except Exception:
        return False


needs_db = pytest.mark.skipif(not _db_has_schema(), reason="no Postgres with the Gigssy schema")


def _app(settings: Settings | None = None) -> Any:
    from dataclasses import replace

    from fastapi.testclient import TestClient

    from gigssy.main import create_app

    cfg = replace(settings or get_settings(), app_env="test")
    return TestClient(create_app(cfg))


def _login(client: Any, phone: str, name: str = "Arjun Test") -> dict[str, Any]:
    assert client.post("/v1/auth/otp/request", json={"phone_e164": phone}).status_code == 202
    _, code = client.app.state.identity.sender.sent[-1]
    resp = client.post(
        "/v1/auth/otp/verify", json={"phone_e164": phone, "code": code, "display_name": name}
    )
    assert resp.status_code == 200, resp.text
    body: dict[str, Any] = resp.json()
    return body


def _row(sql: str, *args: object) -> Any:
    import asyncpg

    async def q() -> Any:
        dsn = get_settings().database_url.replace("postgresql+asyncpg://", "postgresql://")
        conn = await asyncpg.connect(dsn, timeout=15)
        try:
            return await conn.fetchrow(sql, *args)
        finally:
            await conn.close()

    return asyncio.run(q())


@needs_db
def test_signup_creates_encrypted_user_and_outbox_event() -> None:
    phone = random_phone()
    with _app() as client:
        tokens = _login(client, phone)
        me = client.get("/v1/me", headers={"Authorization": f"Bearer {tokens['access_token']}"})
    assert me.status_code == 200
    assert me.json()["display_name"] == "Arjun Test"
    assert me.json()["phone_last4"] == phone[-4:]
    assert me.json()["roles"] == ["client", "freelancer"]

    user = _row("select phone_enc, kyc_status from identity.users where id = $1", tokens["user_id"])
    assert phone.encode() not in bytes(user["phone_enc"])  # stored encrypted, not plaintext
    assert user["kyc_status"] == "none"
    event = _row(
        "select event_type, aggregate_type from ops.outbox where aggregate_id = $1",
        tokens["user_id"],
    )
    assert (event["event_type"], event["aggregate_type"]) == ("UserRegistered", "UserAccount")


@needs_db
def test_user_survives_api_restart_and_second_login_is_same_account() -> None:
    phone = random_phone()
    with _app() as first:
        tokens = _login(first, phone)
    with _app() as restarted:  # brand-new app: nothing in memory
        me = restarted.get("/v1/me", headers={"Authorization": f"Bearer {tokens['access_token']}"})
        again = _login(restarted, phone, name="Ignored On Second Login")
    assert me.status_code == 200
    assert again["user_id"] == tokens["user_id"]


@needs_db
def test_refresh_rotation_and_reuse_revokes_family() -> None:
    with _app() as client:
        first = _login(client, random_phone())
        second = client.post("/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
        assert second.status_code == 200
        assert second.json()["refresh_token"] != first["refresh_token"]

        third = client.post(
            "/v1/auth/refresh", json={"refresh_token": second.json()["refresh_token"]}
        )
        assert third.status_code == 200  # so the second token was really used

        # The first token is replayed (e.g. stolen): the whole family is revoked ...
        replay = client.post("/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
        assert replay.status_code == 403
        assert replay.json()["code"] == "SESSION_REVOKED"
        # ... so even the newest legitimate token no longer works.
        newest = client.post(
            "/v1/auth/refresh", json={"refresh_token": third.json()["refresh_token"]}
        )
        assert newest.status_code == 403


@needs_db
def test_logout_revokes_refresh_token() -> None:
    with _app() as client:
        tokens = _login(client, random_phone())
        assert (
            client.post(
                "/v1/auth/logout", json={"refresh_token": tokens["refresh_token"]}
            ).status_code
            == 204
        )
        after = client.post("/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert after.status_code == 403


@needs_db
def test_wrong_otp_is_rejected_and_attempts_are_counted() -> None:
    phone = random_phone()
    with _app() as client:
        assert client.post("/v1/auth/otp/request", json={"phone_e164": phone}).status_code == 202
        bad = client.post("/v1/auth/otp/verify", json={"phone_e164": phone, "code": "000000"})
    assert bad.status_code == 401 and bad.json()["code"] == "INVALID_OTP"
    row = _row(
        "select attempts from identity.otp_challenges where phone_hash = "
        "(select phone_hash from identity.otp_challenges order by created_at desc limit 1)"
    )
    assert row["attempts"] >= 1


@needs_db
def test_fourth_otp_request_in_10_minutes_is_429() -> None:
    phone = random_phone()
    with _app() as client:
        codes = [
            client.post("/v1/auth/otp/request", json={"phone_e164": phone}).status_code
            for _ in range(4)
        ]
    assert codes == [202, 202, 202, 429]


@needs_db
def test_role_toggle_and_auth_required() -> None:
    with _app() as client:
        tokens = _login(client, random_phone())
        auth = {"Authorization": f"Bearer {tokens['access_token']}"}
        resp = client.put("/v1/me/roles", json={"roles": ["freelancer"]}, headers=auth)
        assert resp.status_code == 200 and resp.json()["roles"] == ["freelancer"]
        assert client.get("/v1/me", headers=auth).json()["roles"] == ["freelancer"]
        assert client.get("/v1/me").status_code == 401
        assert client.get("/v1/me", headers={"Authorization": "Bearer junk"}).status_code == 401


@needs_db
def test_public_profile_never_exposes_phone() -> None:
    with _app() as client:
        tokens = _login(client, random_phone(), name="Priya Public")
        url = f"/v1/users/{tokens['user_id']}/public"
        assert client.get(url).status_code == 401  # signed in only
        auth = {"Authorization": f"Bearer {tokens['access_token']}"}
        resp = client.get(url, headers=auth)
    assert resp.status_code == 200
    body = resp.json()
    assert body["display_name"] == "Priya Public" and body["id_verified"] is False
    assert not {"phone", "phone_e164", "phone_enc", "phone_last4"} & body.keys()
