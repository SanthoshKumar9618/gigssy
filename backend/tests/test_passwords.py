"""Email / phone + password login, sign-up and forgot password.

Unit tests run the use cases on in-memory stores; the end-to-end tests drive the HTTP API
like the app does and check what lands in Postgres (no plain password or email stored).
"""

from __future__ import annotations

from datetime import timedelta
from typing import Any

import pytest

from gigssy.modules.identity.application.passwords import (
    ForgotPassword,
    PasswordLogin,
    RequestEmailCode,
    ResetPassword,
    SignUp,
    SignUpCmd,
)
from gigssy.modules.identity.application.use_cases import (
    RequestOtp,
    RequestOtpCmd,
    hash_refresh_token,
)
from gigssy.modules.identity.domain.models import (
    AccountExists,
    EmailTaken,
    InvalidCredentials,
    InvalidOtp,
    LoginLocked,
    WeakPassword,
    check_password_policy,
)
from gigssy.modules.identity.infra.adapters import (
    AesGcmEmailCipher,
    AesGcmPhoneCipher,
    Argon2Passwords,
    ConsoleEmailCodeSender,
    ConsoleOtpSender,
    InMemoryIdentityUoW,
    InMemorySessionStore,
    JwtAccessTokens,
)
from tests.test_identity import KEY, SECRET_A, Clock, _app, _row, needs_db, random_phone

PEPPER = b"pepper"
PHONE = "+919876543210"
GOOD = "Monsoon@Kite42"


def _email(phone: str) -> str:
    """A unique email per random test phone (emails are unique in the database)."""
    return f"t{phone.removeprefix('+')}@example.com"


class World:
    """All the Identity pieces on in-memory stores, sharing one clock."""

    def __init__(self) -> None:
        self.clock = Clock()
        self.uow = InMemoryIdentityUoW()
        self.sender = ConsoleOtpSender(echo=False)
        self.sessions = InMemorySessionStore()
        self.cipher = AesGcmPhoneCipher(KEY)
        self.email_cipher = AesGcmEmailCipher(KEY)
        self.tokens = JwtAccessTokens(SECRET_A, self.clock)
        self.hasher = Argon2Passwords(1, 1024, 1)
        self.request_otp = RequestOtp(self.uow, self.sender, self.clock, PEPPER)
        self.mail = ConsoleEmailCodeSender(echo=False)
        self.request_email = RequestEmailCode(self.uow, self.mail, self.clock, PEPPER)

    def code_for(self, phone: str) -> str:
        self.request_otp(RequestOtpCmd(phone))
        return self.sender.sent[-1][1]

    def sign_up(
        self, phone: str = PHONE, email: str | None = "asha.t@example.com", pw: str = GOOD
    ) -> Any:
        code = self.code_for(phone)
        use_case = SignUp(
            self.uow, self.sessions, self.clock, PEPPER, self.cipher, self.tokens,
            self.hasher, self.email_cipher,
        )  # fmt: skip
        return use_case(SignUpCmd(phone, code, pw, "Asha Test", email=email))

    def login(self, identifier: str, pw: str) -> Any:
        return PasswordLogin(self.uow, self.sessions, self.clock, PEPPER, self.tokens, self.hasher)(
            identifier, pw
        )

    def forgot(self, identifier: str) -> None:
        ForgotPassword(self.uow, PEPPER, self.request_email, self.email_cipher)(identifier, None)

    def reset(self, identifier: str, code: str, pw: str) -> Any:
        return ResetPassword(
            self.uow, self.sessions, self.clock, PEPPER, self.tokens, self.hasher,
            self.cipher, self.email_cipher,
        )(identifier, code, pw)  # fmt: skip


# ================================================================ policy
@pytest.mark.parametrize(
    "password",
    [
        "Sh@rt1",  # under 8
        "Aa1@" + "x" * 61,  # over 64
        "Monsoon @Kite42",  # space
        "monsoon@kite42",  # no uppercase
        "MONSOON@KITE42",  # no lowercase
        "Monsoon@Kite",  # no digit
        "MonsoonKite42",  # no special character
        "Password@123",  # common (compared lower-cased)
        "Ab@9876543210",  # phone number
        "Ashaverma@42",  # email name
    ],
)
def test_weak_passwords_are_refused(password: str) -> None:
    with pytest.raises(WeakPassword):
        check_password_policy(password, PHONE, "ashaverma@example.com")


@pytest.mark.parametrize(
    ("password", "reason"),
    [
        ("Ab@1", "8 to 64 characters"),
        ("Monsoon @Kite42", "no spaces"),
        ("monsoon@kite42", "uppercase"),
        ("MONSOON@KITE42", "lowercase"),
        ("Monsoon@Kite", "a number"),
        ("MonsoonKite42", "special character"),
        ("P@ssw0rd", "most common"),
        ("Ab@9876543210", "phone"),
    ],
)
def test_weak_password_says_which_rule(password: str, reason: str) -> None:
    with pytest.raises(WeakPassword, match=reason):
        check_password_policy(password, PHONE, None)


def test_a_password_meeting_every_rule_is_fine() -> None:
    check_password_policy("Monsoon@Kite42", PHONE, "a@b.co")
    check_password_policy("Aa1@" + "x" * 60, PHONE, None)  # exactly 64


def test_passwords_are_case_sensitive() -> None:
    w = World()
    w.sign_up()
    assert w.login(PHONE, GOOD).user_id
    with pytest.raises(InvalidCredentials):
        w.login(PHONE, GOOD.swapcase())


# ================================================================ sign up + login (unit)
def test_sign_up_then_log_in_with_phone_or_email() -> None:
    w = World()
    first = w.sign_up(email="  Asha@Example.com ")
    by_phone = w.login(PHONE, GOOD)
    by_email = w.login("asha@example.com", GOOD)
    assert first.user_id == by_phone.user_id == by_email.user_id
    creds = w.uow.credentials.get(first.user_id)
    assert creds is not None and creds.password_hash is not None
    assert creds.password_hash.startswith("$argon2id$")
    assert GOOD not in creds.password_hash
    assert creds.email_enc is not None and b"asha" not in creds.email_enc
    assert w.uow.outbox.events[-1].type == "UserRegistered"


def test_sign_up_needs_the_right_code() -> None:
    w = World()
    w.code_for(PHONE)
    sign_up = SignUp(
        w.uow, w.sessions, w.clock, PEPPER, w.cipher, w.tokens, w.hasher, w.email_cipher
    )
    with pytest.raises(InvalidOtp):
        sign_up(SignUpCmd(PHONE, "000000", GOOD, "Asha Test", email="a@example.com"))
    assert w.uow.users.rows == {}


def test_sign_up_without_requesting_a_code_is_a_wrong_code_not_404() -> None:
    w = World()
    sign_up = SignUp(
        w.uow, w.sessions, w.clock, PEPPER, w.cipher, w.tokens, w.hasher, w.email_cipher
    )
    with pytest.raises(InvalidOtp):
        sign_up(SignUpCmd(PHONE, "123456", GOOD, "Asha Test", email="a@example.com"))
    assert w.uow.users.rows == {}


def test_second_sign_up_for_same_phone_is_refused() -> None:
    w = World()
    w.sign_up()
    with pytest.raises(AccountExists):
        w.sign_up()


def test_otp_user_can_add_a_password_by_signing_up() -> None:
    """Someone who joined with OTP only keeps the same account when they add a password."""
    w = World()
    first = w.sign_up(pw=GOOD)
    w.uow.credentials.rows.clear()  # as if made by OTP login (no credentials row)
    again = w.sign_up(pw="Another#Long1")
    assert again.user_id == first.user_id
    assert w.login(PHONE, "Another#Long1").user_id == first.user_id


def test_email_can_belong_to_one_account_only() -> None:
    w = World()
    w.sign_up(email="asha@example.com")
    with pytest.raises(EmailTaken):
        w.sign_up(phone="+919812345678", email="ASHA@example.com")


def test_wrong_password_and_unknown_account_look_the_same() -> None:
    w = World()
    w.sign_up(email="asha@example.com")
    for identifier, pw in [
        (PHONE, "wrong password"),
        ("+919800000000", GOOD),
        ("nobody@example.com", GOOD),
    ]:
        with pytest.raises(InvalidCredentials) as err:
            w.login(identifier, pw)
        assert str(err.value) == "wrong phone/email or password"


def test_five_wrong_passwords_lock_for_15_minutes() -> None:
    w = World()
    w.sign_up()
    for _ in range(5):
        with pytest.raises(InvalidCredentials):
            w.login(PHONE, "wrong password")
    with pytest.raises(LoginLocked):
        w.login(PHONE, GOOD)  # even the right password waits
    w.clock.t += timedelta(minutes=15, seconds=1)
    assert w.login(PHONE, GOOD).access_token


# ================================================================ forgot / reset (unit)
def test_forgot_emails_the_account_never_texts_and_reset_signs_out_others() -> None:
    w = World()
    w.sign_up(email="asha@example.com")
    old_session = w.login(PHONE, GOOD)
    texts = len(w.sender.sent)
    w.forgot("asha@example.com")
    email, code = w.mail.sent[-1]
    assert email == "asha@example.com"
    assert len(w.sender.sent) == texts  # no SMS, although codes go by SMS here
    fresh = w.reset("asha@example.com", code, "Brand#New2Phrase")
    with pytest.raises(InvalidCredentials):
        w.login(PHONE, GOOD)
    assert w.login(PHONE, "Brand#New2Phrase").user_id == fresh.user_id
    old_hash = hash_refresh_token(old_session.refresh_token)
    assert old_hash not in w.sessions.active  # the other device is signed out ...
    assert hash_refresh_token(fresh.refresh_token) in w.sessions.active  # ... this one is in


def test_forgot_for_unknown_account_sends_nothing() -> None:
    w = World()
    w.forgot("nobody@example.com")
    w.forgot("+919800000000")
    assert w.sender.sent == [] and w.mail.sent == []


def test_reset_clears_a_lock() -> None:
    w = World()
    w.sign_up()
    for _ in range(5):
        with pytest.raises(InvalidCredentials):
            w.login(PHONE, "wrong password")
    w.forgot(PHONE)
    w.reset(PHONE, w.mail.sent[-1][1], "Brand#New2Phrase")
    assert w.login(PHONE, "Brand#New2Phrase").access_token


def test_reset_with_wrong_code_changes_nothing() -> None:
    w = World()
    w.sign_up()
    w.forgot(PHONE)
    with pytest.raises(InvalidOtp):
        w.reset(PHONE, "000000", "Brand#New2Phrase")
    assert w.login(PHONE, GOOD).access_token


# ================================================================ end to end (Postgres)
def _otp(client: Any, phone: str) -> str:
    assert client.post("/v1/auth/otp/request", json={"phone_e164": phone}).status_code == 202
    code: str = client.app.state.identity.sender.sent[-1][1]
    return code


@needs_db
def test_api_sign_up_login_forgot_reset() -> None:
    phone = random_phone()
    email = f"t{phone[-8:]}@example.com"
    with _app() as client:
        made = client.post(
            "/v1/auth/signup",
            json={
                "phone_e164": phone,
                "code": _otp(client, phone),
                "password": GOOD,
                "display_name": "Asha Test",
                "email": email,
            },
        )
        assert made.status_code == 201, made.text
        user_id = made.json()["user_id"]

        again = client.post(
            "/v1/auth/signup",
            json={
                "phone_e164": phone,
                "code": _otp(client, phone),
                "password": GOOD,
                "display_name": "Asha Test",
                "email": _email(phone),
            },
        )
        assert again.status_code == 409 and again.json()["code"] == "ACCOUNT_EXISTS"

        for identifier in (phone, email.upper()):
            ok = client.post(
                "/v1/auth/password/login", json={"identifier": identifier, "password": GOOD}
            )
            assert ok.status_code == 200, ok.text
            assert ok.json()["user_id"] == user_id
        bad = client.post(
            "/v1/auth/password/login", json={"identifier": phone, "password": "nope nope"}
        )
        assert bad.status_code == 401 and bad.json()["code"] == "INVALID_CREDENTIALS"

        unknown = client.post(
            "/v1/auth/password/forgot", json={"identifier": "nobody-at-all@example.com"}
        )
        assert unknown.status_code == 202
        texts = len(client.app.state.identity.sender.sent)
        forgot = client.post("/v1/auth/password/forgot", json={"identifier": email})
        assert forgot.status_code == 202 and forgot.json()["channel"] == "email"
        assert len(client.app.state.identity.sender.sent) == texts  # never an SMS
        sent_to, code = client.app.state.identity.email_sender.sent[-1]
        assert sent_to == email
        reset = client.post(
            "/v1/auth/password/reset",
            json={"identifier": email, "code": code, "new_password": "Brand#New2Phrase"},
        )
        assert reset.status_code == 200, reset.text
        old_refresh = made.json()["refresh_token"]
        dead = client.post("/v1/auth/refresh", json={"refresh_token": old_refresh})
        assert dead.status_code in (401, 403)

    row = _row(
        "select password_hash, email_enc from identity.credentials where user_id = $1", user_id
    )
    assert row["password_hash"].startswith("$argon2id$")
    assert email.encode() not in bytes(row["email_enc"])


@needs_db
def test_api_rejects_weak_password_without_using_the_code() -> None:
    phone = random_phone()
    with _app() as client:
        code = _otp(client, phone)
        weak = client.post(
            "/v1/auth/signup",
            json={
                "phone_e164": phone,
                "code": code,
                "password": "password123",
                "display_name": "Asha Test",
                "email": _email(phone),
            },
        )
        assert weak.status_code == 422 and weak.json()["code"] == "WEAK_PASSWORD"
        ok = client.post(
            "/v1/auth/signup",
            json={
                "phone_e164": phone,
                "code": code,
                "password": GOOD,
                "display_name": "Asha T",
                "email": _email(phone),
            },
        )
        assert ok.status_code == 201, ok.text


# ================================================================ why a login was refused
def test_each_refusal_carries_its_reason_but_the_same_message() -> None:
    """The API answer is identical; only the dev terminal learns which case it was."""
    w = World()
    w.sign_up()
    other = "+919812345678"
    w.sign_up(phone=other, email="other@example.com")
    w.uow.credentials.rows.clear()  # both now look like OTP-only accounts (no password)
    w.sign_up()  # PHONE adds its password again; `other` stays without one
    cases = [
        ("+919800000000", GOOD, InvalidCredentials.NO_ACCOUNT),
        (other, GOOD, InvalidCredentials.NO_PASSWORD),
        (PHONE, "wrong password", InvalidCredentials.WRONG_PASSWORD),
    ]
    for identifier, pw, reason in cases:
        with pytest.raises(InvalidCredentials) as err:
            w.login(identifier, pw)
        assert err.value.reason == reason
        assert str(err.value) == "wrong phone/email or password"


def test_only_a_wrong_password_counts_towards_the_lock() -> None:
    w = World()
    first = w.sign_up()
    with pytest.raises(InvalidCredentials):
        w.login("+919800000000", GOOD)  # unknown phone: nothing to count against
    creds = w.uow.credentials.get(first.user_id)
    assert creds is not None and creds.failed_attempts == 0
    with pytest.raises(InvalidCredentials):
        w.login(PHONE, "wrong password")
    creds = w.uow.credentials.get(first.user_id)
    assert creds is not None and creds.failed_attempts == 1


@needs_db
def test_api_401_says_why_in_the_dev_terminal_only(capsys: pytest.CaptureFixture[str]) -> None:
    """The 4 Dec 2026 bug: the API used the local DB, the accounts were in Supabase, and a
    bare 401 gave no clue. Now the terminal names the reason and the database."""
    phone, unknown = random_phone(), random_phone()
    with _app() as client:
        made = client.post(
            "/v1/auth/signup",
            json={"phone_e164": phone, "code": _otp(client, phone), "password": GOOD,
                  "display_name": "Asha Test", "email": _email(phone)},
        )  # fmt: skip
        assert made.status_code == 201, made.text
        capsys.readouterr()
        answers = []
        for identifier, pw in ((unknown, GOOD), (phone, "nope nope")):
            r = client.post(
                "/v1/auth/password/login", json={"identifier": identifier, "password": pw}
            )
            assert r.status_code == 401
            answers.append(r.json())
        out = capsys.readouterr().out
    assert answers[0] == answers[1]  # same body for both reasons
    assert "no account" not in str(answers)  # the reason never reaches the client
    assert f"[DEV] 401 INVALID_CREDENTIALS: {InvalidCredentials.NO_ACCOUNT}" in out
    assert f"[DEV] 401 INVALID_CREDENTIALS: {InvalidCredentials.WRONG_PASSWORD}" in out
    assert "(LOCAL Docker)" in out and GOOD not in out and unknown not in out
    row = _row(
        "select c.failed_attempts from identity.credentials c where c.user_id = $1",
        made.json()["user_id"],
    )
    assert row["failed_attempts"] == 1
