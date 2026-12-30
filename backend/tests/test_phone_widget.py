"""MSG91 OTP widget (29 Dec 2026): the app checks the phone code with MSG91, the API confirms the
token with MSG91 and swaps it for one of our own codes, bound to that phone.

MSG91 itself is a mock HTTP transport here; no real call is made.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from dataclasses import replace
from typing import Any

import httpx
import pytest

from gigssy.config import get_settings
from gigssy.modules.identity.application.use_cases import SwapWidgetToken
from gigssy.modules.identity.domain.models import InvalidOtp, OtpRateLimited, SmsCodesOff
from gigssy.modules.identity.infra.adapters import (
    InMemoryIdentityUoW,
    Msg91WidgetVerifier,
    SmsUnavailable,
)
from tests.test_identity import Clock, _app, needs_db, random_phone

PHONE = "+919876543210"
TOKEN = "header.payload.signature-of-the-widget"
Handler = Callable[[httpx.Request], httpx.Response]


def _verifier(handler: Handler) -> Msg91WidgetVerifier:
    return Msg91WidgetVerifier(
        "test-auth-key", http=httpx.Client(transport=httpx.MockTransport(handler))
    )


def _answers(status: int = 200, **body: Any) -> Msg91WidgetVerifier:
    return _verifier(lambda _: httpx.Response(status, json=body))


def _swap(verifier: Msg91WidgetVerifier | None) -> SwapWidgetToken:
    return SwapWidgetToken(InMemoryIdentityUoW(), verifier, Clock(), b"pepper")


# ---------------------------------------------------------------- the MSG91 call
def test_it_asks_msg91_with_our_key_and_returns_the_number() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"type": "success", "message": "919876543210"})

    assert _verifier(handler).verified_number(TOKEN) == "919876543210"
    (req,) = seen
    assert req.method == "POST"
    assert str(req.url) == "https://control.msg91.com/api/v5/widget/verifyAccessToken"
    assert req.headers["authkey"] == "test-auth-key"
    assert json.loads(req.content) == {"access-token": TOKEN}


def test_a_bad_or_used_token_is_a_wrong_code() -> None:
    for text in ("invalid access token", "access token already verified"):
        with pytest.raises(InvalidOtp):
            _answers(type="error", message=text).verified_number(TOKEN)


def test_a_verified_email_proves_no_phone() -> None:
    with pytest.raises(InvalidOtp):
        _answers(type="success", message="asha@example.com").verified_number(TOKEN)


@pytest.mark.parametrize(
    ("status", "body"),
    [
        (401, {"type": "error", "message": "Unauthorized"}),
        (500, {}),
        (200, {}),
        (200, {"type": "error", "code": "418"}),  # our IP is not whitelisted
        (200, {"type": "error", "apiError": "201"}),  # wrong auth key
    ],
)
def test_our_own_setup_problem_is_not_called_a_wrong_code(
    status: int, body: dict[str, str]
) -> None:
    with pytest.raises(SmsUnavailable):
        _answers(status, **body).verified_number(TOKEN)


def test_no_connection_is_a_clear_503_and_is_not_retried() -> None:
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        raise httpx.ReadTimeout("slow", request=request)

    with pytest.raises(SmsUnavailable):
        _verifier(handler).verified_number(TOKEN)
    assert calls == 1  # the token works once: a second try could only fail


def test_token_and_number_are_never_logged(caplog: pytest.LogCaptureFixture) -> None:
    with pytest.raises(InvalidOtp):
        _answers(type="error", message=f"{TOKEN} for 919876543210").verified_number(TOKEN)
    logged = " ".join(str(r.__dict__) for r in caplog.records if r.name.startswith("gigssy"))
    assert "widget_check_refused" in logged
    assert TOKEN not in logged and "9876543210" not in logged


def test_it_needs_the_auth_key() -> None:
    with pytest.raises(ValueError, match="MSG91_AUTH_KEY"):
        Msg91WidgetVerifier("")


# ---------------------------------------------------------------- the swap
def test_a_token_for_another_phone_gets_no_code() -> None:
    swap = _swap(_answers(type="success", message="919000000001"))
    with pytest.raises(InvalidOtp):
        swap(PHONE, TOKEN, None)


def test_switched_off_it_refuses_honestly() -> None:
    with pytest.raises(SmsCodesOff):
        _swap(None)(PHONE, TOKEN, None)


def test_swaps_share_the_limit_of_3_codes_per_10_minutes() -> None:
    swap = _swap(_answers(type="success", message="919876543210"))
    for _ in range(3):
        assert len(swap(PHONE, TOKEN, None)) == 6
    with pytest.raises(OtpRateLimited):
        swap(PHONE, TOKEN, None)


# ---------------------------------------------------------------- end to end (Postgres)
class _FakeMsg91:
    """Stands in for MSG91: answers with the number it "verified"."""

    number = ""

    def verified_number(self, access_token: str) -> str:
        return self.number


def _widget_app() -> Any:
    settings = replace(
        get_settings(),
        otp_channel="email", email_provider="console",
        msg91_widget=True, msg91_auth_key="test-auth-key",
    )  # fmt: skip
    client = _app(settings)
    client.app.state.identity.widget_verifier = _FakeMsg91()
    return client


def _code(client: Any, phone: str) -> str:
    client.app.state.identity.widget_verifier.number = phone.removeprefix("+")
    resp = client.post("/v1/auth/otp/widget", json={"phone_e164": phone, "access_token": TOKEN})
    assert resp.status_code == 200, resp.text
    return str(resp.json()["code"])


def _sign_up(client: Any, phone: str, code: str, **extra: str) -> Any:
    return client.post(
        "/v1/auth/signup",
        json={
            "phone_e164": phone,
            "code": code,
            "password": "Monsoon@Kite42",
            "display_name": "Asha Test",
            "email": f"w{phone.removeprefix('+')}@example.com",
            **extra,
        },
    )


@needs_db
def test_api_sign_up_and_sign_in_with_the_widget() -> None:
    phone = random_phone()
    with _widget_app() as client:
        assert client.get("/v1/meta").json()["auth"] == {
            "code_channel": "email",
            "phone_widget": True,
        }
        made = _sign_up(client, phone, _code(client, phone), code_channel="sms")
        assert made.status_code == 201, made.text
        auth = {"Authorization": f"Bearer {made.json()['access_token']}"}
        assert client.get("/v1/me", headers=auth).json()["phone_verified"] is True

        code = _code(client, phone)
        body = {"phone_e164": phone, "code": code}
        back = client.post("/v1/auth/otp/verify", json=body)
        assert back.status_code == 200 and back.json()["user_id"] == made.json()["user_id"]
        assert client.post("/v1/auth/otp/verify", json=body).status_code == 401  # works once


@needs_db
def test_api_a_token_for_my_phone_does_not_open_yours() -> None:
    yours, mine = random_phone(), random_phone()
    with _widget_app() as client:
        _sign_up(client, yours, _code(client, yours), code_channel="sms")
        client.app.state.identity.widget_verifier.number = mine.removeprefix("+")
        resp = client.post("/v1/auth/otp/widget", json={"phone_e164": yours, "access_token": TOKEN})
        assert resp.status_code == 401 and resp.json()["code"] == "INVALID_OTP"


@needs_db
def test_api_app_versions_without_the_widget_still_sign_up_by_email() -> None:
    phone = random_phone()
    with _widget_app() as client:
        email = f"w{phone.removeprefix('+')}@example.com"
        assert client.post("/v1/auth/email/code", json={"email": email}).status_code == 202
        code = client.app.state.identity.email_sender.sent[-1][1]
        # An emailed code can't be passed off as proof of the phone.
        assert _sign_up(client, phone, code, code_channel="sms").status_code == 401
        made = _sign_up(client, phone, code)
        assert made.status_code == 201, made.text
        auth = {"Authorization": f"Bearer {made.json()['access_token']}"}
        assert client.get("/v1/me", headers=auth).json()["phone_verified"] is False


@needs_db
def test_api_the_swap_is_refused_while_the_widget_is_off() -> None:
    with _app(replace(get_settings(), otp_channel="email", msg91_widget=False)) as client:
        resp = client.post(
            "/v1/auth/otp/widget", json={"phone_e164": random_phone(), "access_token": TOKEN}
        )
        assert resp.status_code == 503 and resp.json()["code"] == "SMS_CODES_OFF"
