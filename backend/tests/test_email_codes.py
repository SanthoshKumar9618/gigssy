"""Email one-time codes (MSG91 Email) while SMS waits for DLT approval (12 Dec 2026).

With ``OTP_CHANNEL=email`` sign-up proves the EMAIL with a code, the mobile number is stored
unchecked (``phone_verified = False``), "forgot password" and code sign-in use the email, and
the texted-code endpoints refuse with 503 SMS_CODES_OFF.

Unit tests run the use cases on in-memory stores; the MSG91 adapter runs against a mock HTTP
transport; the end-to-end tests drive the API like the app and check the Postgres rows.
"""

from __future__ import annotations

import json
import uuid
from dataclasses import replace
from typing import Any

import httpx
import pytest

from gigssy.config import InsecureConfiguration, _otp_channel, get_settings
from gigssy.modules.identity.application.passwords import (
    ForgotPassword,
    PasswordLogin,
    RequestEmailCode,
    ResetPassword,
    SignInWithEmailCode,
    SignUp,
    SignUpCmd,
    hash_email,
)
from gigssy.modules.identity.application.use_cases import (
    RequestOtp,
    RequestOtpCmd,
    VerifyOtp,
    VerifyOtpCmd,
    hash_phone,
    hash_refresh_token,
)
from gigssy.modules.identity.domain.models import (
    AccountExists,
    AccountStatus,
    EmailTaken,
    InvalidEmail,
    InvalidOtp,
    OtpChannel,
    OtpRateLimited,
    PhoneTaken,
    SmsCodesOff,
    WeakPassword,
    mask_email,
)
from gigssy.modules.identity.infra.adapters import (
    AesGcmEmailCipher,
    AesGcmPhoneCipher,
    Argon2Passwords,
    ConsoleEmailCodeSender,
    ConsoleOtpSender,
    EmailUnavailable,
    InMemoryIdentityUoW,
    InMemorySessionStore,
    JwtAccessTokens,
    Msg91EmailCodeSender,
)
from gigssy.shared.observability import TextFormatter
from tests.test_identity import KEY, SECRET_A, Clock, _app, _row, needs_db, random_phone

PEPPER = b"pepper"
PHONE = "+919876543210"
EMAIL = "asha.t@example.com"
GOOD = "Monsoon@Kite42"


class World:
    """Identity on in-memory stores with OTP_CHANNEL=email, sharing one clock."""

    def __init__(self) -> None:
        self.clock = Clock()
        self.uow = InMemoryIdentityUoW()
        self.sms = ConsoleOtpSender(echo=False)
        self.mail = ConsoleEmailCodeSender(echo=False)
        self.sessions = InMemorySessionStore()
        self.cipher = AesGcmPhoneCipher(KEY)
        self.email_cipher = AesGcmEmailCipher(KEY)
        self.tokens = JwtAccessTokens(SECRET_A, self.clock)
        self.hasher = Argon2Passwords(1, 1024, 1)
        self.request_otp = RequestOtp(self.uow, self.sms, self.clock, PEPPER, sms_on=False)
        self.request_email = RequestEmailCode(self.uow, self.mail, self.clock, PEPPER)

    def email_code(self, email: str = EMAIL) -> str:
        self.request_email(email, None)
        return self.mail.sent[-1][1]

    def sign_up_use_case(self) -> SignUp:
        return SignUp(
            self.uow, self.sessions, self.clock, PEPPER, self.cipher, self.tokens,
            self.hasher, self.email_cipher, OtpChannel.EMAIL,
        )  # fmt: skip

    def sign_up(
        self, phone: str = PHONE, email: str = EMAIL, code: str | None = None, pw: str = GOOD
    ) -> Any:
        code = code if code is not None else self.email_code(email)
        return self.sign_up_use_case()(SignUpCmd(phone, code, pw, "Asha Test", email=email))

    def code_sign_in(self, email: str, code: str) -> Any:
        return SignInWithEmailCode(self.uow, self.sessions, self.clock, PEPPER, self.tokens)(
            email, code
        )

    def login(self, identifier: str, pw: str) -> Any:
        return PasswordLogin(self.uow, self.sessions, self.clock, PEPPER, self.tokens, self.hasher)(
            identifier, pw
        )

    def forgot(self, identifier: str) -> None:
        ForgotPassword(
            self.uow, PEPPER, self.cipher, self.request_otp, OtpChannel.EMAIL,
            self.request_email, self.email_cipher,
        )(identifier, None)  # fmt: skip

    def reset(self, identifier: str, code: str, pw: str) -> Any:
        return ResetPassword(
            self.uow, self.sessions, self.clock, PEPPER, self.tokens, self.hasher,
            self.cipher, self.email_cipher, OtpChannel.EMAIL,
        )(identifier, code, pw)  # fmt: skip

    def user(self, phone: str = PHONE) -> Any:
        with self.uow:
            return self.uow.users.get_by_phone_hash(hash_phone(phone, PEPPER))

    def creds(self, user_id: Any) -> Any:
        with self.uow:
            return self.uow.credentials.get(user_id)


# ================================================================ sign-up by email code
def test_email_sign_up_proves_the_email_and_keeps_the_phone_unchecked() -> None:
    w = World()
    pair = w.sign_up()
    user = w.user()
    assert user.id == pair.user_id and user.phone_verified is False
    creds = w.creds(user.id)
    assert creds.email_verified_at == w.clock.now()
    assert creds.email_hash == hash_email(EMAIL, PEPPER)
    assert w.mail.sent == [(EMAIL, w.mail.sent[0][1])] and w.sms.sent == []
    assert w.login(EMAIL, GOOD).user_id == user.id
    assert w.login(PHONE, GOOD).user_id == user.id  # the typed phone still signs in


def test_sign_up_leaves_the_profile_step_open() -> None:
    """17 Dec 2026: sign-up used to save the city "BLR" itself, so ``profile_complete`` was
    True at once and the app never opened the profile step for a new account."""
    w = World()
    w.sign_up()
    user = w.user()
    assert user.display_name == "Asha Test" and user.home_city_code is None
    assert user.profile_complete is False
    user.update_profile({"BLR"}, home_city_code="BLR")
    assert user.profile_complete is False  # still no photo
    user.set_avatar(uuid.uuid4())
    assert user.profile_complete is True


def test_email_sign_up_needs_the_right_code_and_creates_nothing_otherwise() -> None:
    w = World()
    w.email_code()
    with pytest.raises(InvalidOtp):
        w.sign_up(code="000000")
    assert w.user() is None


def test_without_a_code_ever_sent_it_is_a_wrong_code_not_404() -> None:
    with pytest.raises(InvalidOtp):
        World().sign_up(code="123456")


def test_a_code_for_one_email_cannot_sign_up_another() -> None:
    w = World()
    code = w.email_code("someone.else@example.com")
    with pytest.raises(InvalidOtp):
        w.sign_up(email=EMAIL, code=code)


def test_email_is_normalised_before_the_code_is_matched() -> None:
    w = World()
    code = w.email_code("  Asha.T@Example.COM ")
    assert w.sign_up(email=EMAIL, code=code).access_token


def test_a_phone_that_already_has_an_account_is_refused_before_the_code_is_used() -> None:
    w = World()
    w.sign_up()
    code = w.email_code("second@example.com")
    with pytest.raises(AccountExists):  # it has a password: "sign in instead"
        w.sign_up(email="second@example.com", code=code)
    # The code was not used up: with a free number the same code works.
    assert w.sign_up(phone="+919812345678", email="second@example.com", code=code)


def test_a_phone_of_an_otp_only_account_is_taken_and_never_joined() -> None:
    """Typing a number must never reach the account that number signed up with by SMS."""
    w = World()
    sms_on = RequestOtp(w.uow, w.sms, w.clock, PEPPER)
    sms_on(RequestOtpCmd(PHONE))
    VerifyOtp(w.uow, w.sessions, w.clock, PEPPER, w.cipher, w.tokens)(
        VerifyOtpCmd(PHONE, w.sms.sent[-1][1])
    )
    with pytest.raises(PhoneTaken):
        w.sign_up()


def test_an_email_already_used_is_refused_before_the_code_is_used() -> None:
    w = World()
    w.sign_up()
    code = w.email_code()
    with pytest.raises(EmailTaken):
        w.sign_up(phone="+919812345678", code=code)


def test_weak_password_is_refused_without_using_the_code() -> None:
    w = World()
    code = w.email_code()
    with pytest.raises(WeakPassword):
        w.sign_up(code=code, pw="password")
    assert w.sign_up(code=code).access_token


def test_sign_up_without_an_email_is_refused() -> None:
    w = World()
    with pytest.raises(InvalidEmail):
        w.sign_up_use_case()(SignUpCmd(PHONE, "123456", GOOD, "Asha Test", email=None))


# ================================================================ code sign-in, reset
def test_sign_in_with_an_emailed_code() -> None:
    w = World()
    made = w.sign_up()
    pair = w.code_sign_in(EMAIL, w.email_code())
    assert pair.user_id == made.user_id
    assert pair.access_token and pair.refresh_token


def test_code_sign_in_for_an_unknown_or_deleted_email_is_a_plain_wrong_code() -> None:
    w = World()
    with pytest.raises(InvalidOtp):
        w.code_sign_in("nobody@example.com", w.email_code("nobody@example.com"))
    w.sign_up()
    user = w.user()
    with w.uow:
        user.status = AccountStatus.DELETED
        w.uow.users.save(user)
        w.uow.commit()
    with pytest.raises(InvalidOtp):
        w.code_sign_in(EMAIL, w.email_code())
    with pytest.raises(InvalidOtp):
        w.code_sign_in("not-an-email", "123456")


def test_a_code_works_once() -> None:
    w = World()
    w.sign_up()
    code = w.email_code()
    w.code_sign_in(EMAIL, code)
    with pytest.raises(InvalidOtp):
        w.code_sign_in(EMAIL, code)


def test_five_wrong_tries_then_even_the_right_code_is_refused() -> None:
    w = World()
    w.sign_up()
    code = w.email_code()
    for _ in range(5):
        with pytest.raises(InvalidOtp):
            w.code_sign_in(EMAIL, "000000")
    with pytest.raises(OtpRateLimited):
        w.code_sign_in(EMAIL, code)


def test_forgot_password_emails_the_account_and_reset_signs_out_others() -> None:
    w = World()
    w.sign_up()
    old = w.login(PHONE, GOOD)
    w.mail.sent.clear()
    w.forgot(PHONE)  # by phone or email: the code goes to the account's EMAIL
    assert [to for to, _ in w.mail.sent] == [EMAIL] and w.sms.sent == []
    fresh = w.reset(PHONE, w.mail.sent[-1][1], "Brand#New2Phrase")
    assert w.login(EMAIL, "Brand#New2Phrase").user_id == fresh.user_id
    assert hash_refresh_token(old.refresh_token) not in w.sessions.active
    assert hash_refresh_token(fresh.refresh_token) in w.sessions.active


def test_forgot_for_unknown_account_or_account_without_email_sends_nothing() -> None:
    w = World()
    w.forgot("nobody@example.com")
    w.forgot("+919800000000")
    assert w.mail.sent == []


def test_reset_with_a_texted_style_phone_code_does_not_work_in_email_mode() -> None:
    w = World()
    w.sign_up()
    w.forgot(EMAIL)
    with pytest.raises(InvalidOtp):
        w.reset(EMAIL, "000000", "Brand#New2Phrase")
    assert w.login(EMAIL, GOOD).access_token  # unchanged


# ================================================================ channel rules
def test_texted_codes_are_refused_while_codes_go_by_email() -> None:
    w = World()
    with pytest.raises(SmsCodesOff):
        w.request_otp(RequestOtpCmd(PHONE))
    assert w.sms.sent == []


def test_texted_code_sign_in_never_opens_an_account_with_an_unproved_phone() -> None:
    w = World()
    w.sign_up()  # phone typed, not proved
    sms_on = RequestOtp(w.uow, w.sms, w.clock, PEPPER)
    sms_on(RequestOtpCmd(PHONE))
    with pytest.raises(PhoneTaken):
        VerifyOtp(w.uow, w.sessions, w.clock, PEPPER, w.cipher, w.tokens)(
            VerifyOtpCmd(PHONE, w.sms.sent[-1][1])
        )


def test_email_codes_are_limited_to_3_per_10_minutes() -> None:
    w = World()
    for _ in range(3):
        w.email_code()
    with pytest.raises(OtpRateLimited):
        w.email_code()
    assert len(w.mail.sent) == 3


def test_email_lookup_hash_can_never_equal_a_phone_hash() -> None:
    assert hash_email("9876543210@x.in", PEPPER) != hash_phone("9876543210@x.in", PEPPER)


def test_bad_email_is_refused_before_anything_is_sent() -> None:
    w = World()
    with pytest.raises(InvalidEmail):
        w.request_email("not-an-email", None)
    assert w.mail.sent == []


def test_mask_email() -> None:
    assert mask_email("asha.rao@example.com") == "a***@example.com"


# ================================================================ MSG91 Email adapter
def _msg91(handler: Any) -> Msg91EmailCodeSender:
    return Msg91EmailCodeSender(
        "test-auth-key", "mail.gigssy.test", "no-reply@mail.gigssy.test", "gigssy_otp",
        http=httpx.Client(transport=httpx.MockTransport(handler)),
    )  # fmt: skip


def test_msg91_email_sends_the_template_and_the_code() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"status": "success", "hasError": False, "errors": {}})

    _msg91(handler).send("asha@example.com", "482913")
    (req,) = seen
    assert str(req.url) == "https://control.msg91.com/api/v5/email/send"
    assert req.headers["authkey"] == "test-auth-key"
    assert json.loads(req.content) == {
        "recipients": [{"to": [{"email": "asha@example.com"}], "variables": {"otp": "482913"}}],
        "from": {"email": "no-reply@mail.gigssy.test", "name": "Gigssy"},
        "domain": "mail.gigssy.test",
        "template_id": "gigssy_otp",
    }


def test_msg91_email_error_body_is_a_clear_503_and_the_address_is_not_logged(
    caplog: pytest.LogCaptureFixture,
) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"status": "fail", "hasError": True, "errors": {"x": 1}})

    with pytest.raises(EmailUnavailable):
        _msg91(handler).send("asha@example.com", "482913")
    assert "asha@" not in caplog.text and "482913" not in caplog.text


def _refusal_log(caplog: pytest.LogCaptureFixture, body: dict[str, Any]) -> str:
    """The log line, as the terminal shows it, when MSG91 answers 401 with ``body``."""
    with caplog.at_level("ERROR"), pytest.raises(EmailUnavailable):
        _msg91(lambda _r: httpx.Response(401, json=body)).send("asha@example.com", "482913")
    (record,) = [r for r in caplog.records if r.getMessage() == "email_rejected"]
    return TextFormatter().format(record)


def test_msg91_refusal_logs_why(caplog: pytest.LogCaptureFixture) -> None:
    """23 Dec 2026: every refusal read "status=401"; the real cause was a blocked IP (418)."""
    line = _refusal_log(
        caplog,
        {"status": "fail", "hasError": True, "errors": "Unauthorized", "apiError": "418"},
    )
    assert "status=401" in line and "msg91_error=418" in line and "IP is not whitelisted" in line
    assert "test-auth-key" not in line and "asha@" not in line and "482913" not in line


@pytest.mark.parametrize(
    ("api_error", "expected"),
    [(999, "msg91_error=999"), ("bad address asha@example.com", None), (None, None)],
)
def test_msg91_refusal_logs_only_a_numeric_code(
    caplog: pytest.LogCaptureFixture, api_error: object, expected: str | None
) -> None:
    line = _refusal_log(caplog, {"hasError": True, "errors": "asha", "apiError": api_error})
    assert (expected in line) if expected else ("msg91_error" not in line)
    assert "reason=" not in line and "asha" not in line and "bad address" not in line


def test_msg91_email_retries_once_on_a_server_error() -> None:
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(1)
        return httpx.Response(502)

    with pytest.raises(EmailUnavailable):
        _msg91(handler).send("asha@example.com", "482913")
    assert len(calls) == 2


def test_msg91_email_connects_over_ipv4(monkeypatch: pytest.MonkeyPatch) -> None:
    """MSG91 whitelists by IP, and a PC's IPv6 address changes too often to whitelist."""
    seen: list[Any] = []
    real = httpx.HTTPTransport

    def transport(**kwargs: Any) -> httpx.HTTPTransport:
        seen.append(kwargs.get("local_address"))
        return real(**kwargs)

    monkeypatch.setattr(httpx, "HTTPTransport", transport)
    Msg91EmailCodeSender("key", "mail.gigssy.test", "no-reply@mail.gigssy.test", "tpl")
    assert seen == ["0.0.0.0"]


def test_msg91_email_refuses_to_start_without_its_settings() -> None:
    with pytest.raises(ValueError, match="MSG91_EMAIL_DOMAIN"):
        Msg91EmailCodeSender("key", "", "no-reply@x.test", "tpl")


# ================================================================ settings
def test_otp_channel_setting_accepts_only_sms_or_email() -> None:
    assert _otp_channel(" Email ") == "email"
    with pytest.raises(ValueError):
        _otp_channel("whatsapp")


def test_production_refuses_console_email_codes_but_not_unused_console_sms() -> None:
    prod = replace(
        get_settings(),
        app_env="production",
        jwt_secret="x" * 40,
        phone_pepper="p" * 40,
        pii_key_b64=KEY,
        payment_gateway="razorpay",
        razorpay_key_id="rzp_live_abc123",
        razorpay_key_secret="k" * 24,
        razorpay_webhook_secret="whsec_live_real_0001",
        kyc_provider="none",  # K1: tests default to the local-only mock
        redis_url="redis://redis:6379",  # S7: production needs rate limits
        push_provider="fcm",
        staff_second_step=True,
        storage_backend="gcs",
        cors_origins=("https://admin.gigssy.com",),
        otp_channel="email",
        sms_provider="console",
        email_provider="console",
    )
    with pytest.raises(InsecureConfiguration, match="EMAIL_PROVIDER=console") as err:
        prod.assert_safe_for_environment()
    assert "SMS_PROVIDER" not in str(err.value)
    replace(prod, email_provider="msg91").assert_safe_for_environment()  # no error


# ================================================================ end to end (Postgres)
def _email_app() -> Any:
    return _app(replace(get_settings(), otp_channel="email", email_provider="console"))


def _email_code(client: Any, email: str) -> str:
    resp = client.post("/v1/auth/email/code", json={"email": email})
    assert resp.status_code == 202, resp.text
    code: str = client.app.state.identity.email_sender.sent[-1][1]
    return code


def _email_for(phone: str) -> str:
    return f"e{phone.removeprefix('+')}@example.com"


@needs_db
def test_api_email_sign_up_sign_in_forgot_reset() -> None:
    phone = random_phone()
    email = _email_for(phone)
    with _email_app() as client:
        assert client.get("/v1/meta").json()["auth"] == {
            "code_channel": "email",
            "phone_widget": False,
        }
        sent = client.post("/v1/auth/email/code", json={"email": email})
        assert sent.json()["email_masked"] == "e***@example.com"
        made = client.post(
            "/v1/auth/signup",
            json={
                "phone_e164": phone,
                "code": client.app.state.identity.email_sender.sent[-1][1],
                "password": GOOD,
                "display_name": "Asha Test",
                "email": email,
            },
        )
        assert made.status_code == 201, made.text
        auth = {"Authorization": f"Bearer {made.json()['access_token']}"}
        me = client.get("/v1/me", headers=auth).json()
        assert me["phone_verified"] is False and me["phone_last4"] == phone[-4:]
        assert me["profile_complete"] is False and me["home_city_code"] is None
        done = client.patch("/v1/me", json={"home_city_code": "BLR"}, headers=auth).json()
        assert done["home_city_code"] == "BLR" and done["profile_complete"] is False  # no photo

        user_id = made.json()["user_id"]
        row = _row(
            "SELECT u.phone_verified, c.email_verified_at, c.email_enc "
            "FROM identity.users u JOIN identity.credentials c ON c.user_id = u.id "
            "WHERE u.id = $1",
            uuid.UUID(user_id),
        )
        assert row["phone_verified"] is False and row["email_verified_at"] is not None
        assert email.encode() not in bytes(row["email_enc"])  # encrypted at rest
        channel = _row(
            "SELECT channel FROM identity.otp_challenges WHERE phone_hash = $1 "
            "ORDER BY created_at DESC LIMIT 1",
            hash_email(email, client.app.state.identity.pepper),
        )
        assert channel["channel"] == "email"

        # Sign in: password by email or phone, or an emailed code.
        for identifier in (email, phone):
            ok = client.post(
                "/v1/auth/password/login", json={"identifier": identifier, "password": GOOD}
            )
            assert ok.status_code == 200 and ok.json()["user_id"] == user_id
        by_code = client.post(
            "/v1/auth/email/verify", json={"email": email, "code": _email_code(client, email)}
        )
        assert by_code.status_code == 200 and by_code.json()["user_id"] == user_id
        wrong = client.post("/v1/auth/email/verify", json={"email": email, "code": "000000"})
        assert wrong.status_code == 401 and wrong.json()["code"] == "INVALID_OTP"

        # Forgot -> the code goes to the email; reset signs in.
        forgot = client.post("/v1/auth/password/forgot", json={"identifier": phone})
        assert forgot.status_code == 202 and forgot.json()["channel"] == "email"
        to, code = client.app.state.identity.email_sender.sent[-1]
        assert to == email
        reset = client.post(
            "/v1/auth/password/reset",
            json={"identifier": phone, "code": code, "new_password": "Brand#New2Phrase"},
        )
        assert reset.status_code == 200 and reset.json()["user_id"] == user_id


@needs_db
def test_api_email_mode_refuses_texted_codes_and_taken_numbers() -> None:
    phone = random_phone()
    with _email_app() as client:
        off = client.post("/v1/auth/otp/request", json={"phone_e164": phone})
        assert off.status_code == 503 and off.json()["code"] == "SMS_CODES_OFF"
        body = {"phone_e164": phone, "password": GOOD, "display_name": "Asha Test"}
        first = _email_for(phone)
        made = client.post(
            "/v1/auth/signup", json={**body, "email": first, "code": _email_code(client, first)}
        )
        assert made.status_code == 201
        other = "x" + first
        again = client.post(
            "/v1/auth/signup", json={**body, "email": other, "code": _email_code(client, other)}
        )
        assert again.status_code == 409 and again.json()["code"] == "ACCOUNT_EXISTS"
        bad = client.post("/v1/auth/email/code", json={"email": "not-an-email"})
        assert bad.status_code == 422 and bad.json()["code"] == "INVALID_EMAIL"


@needs_db
def test_api_web_deletion_page_works_with_an_emailed_code() -> None:
    phone = random_phone()
    email = _email_for(phone)
    with _email_app() as client:
        made = client.post(
            "/v1/auth/signup",
            json={
                "phone_e164": phone,
                "code": _email_code(client, email),
                "password": GOOD,
                "display_name": "Asha Test",
                "email": email,
            },
        )
        assert made.status_code == 201
        both = client.post(
            "/v1/account/deletion-request",
            json={"phone_e164": phone, "email": email, "code": "123456"},
        )
        assert both.status_code == 422  # exactly one of phone / email
        resp = client.post(
            "/v1/account/deletion-request",
            json={"email": email, "code": _email_code(client, email)},
        )
        assert resp.status_code == 202, resp.text
        assert resp.json()["status"] == "deletion_pending"
