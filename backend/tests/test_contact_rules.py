"""Owner's phone and email rules (4 Dec 2026).

Phone: Indian mobile, 10 digits starting 6-9, "+91" optional, nothing else; unique; proved
by OTP. Email: required at sign-up, valid format with a real-looking domain, no spaces, at
most 254 characters, one account per email, compared lower-cased.
"""

from __future__ import annotations

from typing import Any

import pytest

from gigssy.modules.identity.application.passwords import SignUpCmd
from gigssy.modules.identity.domain.models import (
    InvalidEmail,
    InvalidPhone,
    normalise_email,
    normalise_indian_phone,
)
from tests.test_identity import _app, needs_db, random_phone
from tests.test_passwords import GOOD, World, _email


# ================================================================ phone (unit)
@pytest.mark.parametrize("raw", ["9876543210", "+919876543210", " 9876543210 "])
def test_ten_digits_with_or_without_plus91(raw: str) -> None:
    assert normalise_indian_phone(raw) == "+919876543210"


@pytest.mark.parametrize(
    "raw",
    [
        "",  # required
        "987654321",  # 9 digits
        "98765432100",  # 11 digits
        "5876543210",  # must start 6-9
        "98765abcde",  # letters
        "98765-43210",  # special characters
        "98765 43210",  # spaces (the app strips these first)
        "919876543210",  # country code without "+"
        "+449876543210",  # not India
    ],
)
def test_bad_phones_are_refused(raw: str) -> None:
    with pytest.raises(InvalidPhone):
        normalise_indian_phone(raw)


# ================================================================ email (unit)
@pytest.mark.parametrize(
    ("raw", "stored"),
    [
        ("Asha@Gmail.com", "asha@gmail.com"),
        ("  asha.verma+gigs@mail.example.in ", "asha.verma+gigs@mail.example.in"),
    ],
)
def test_good_emails_are_lower_cased(raw: str, stored: str) -> None:
    assert normalise_email(raw) == stored


@pytest.mark.parametrize(
    "raw",
    [
        "asha",  # no @
        "asha@@gmail.com",  # two @
        "asha@gmail",  # no domain ending
        "asha@gmail.c",  # 1-letter ending
        "asha verma@gmail.com",  # space
        "@gmail.com",  # nothing before @
        "asha@-gmail.com",  # domain label starts with -
        "asha..v@gmail.com",  # double dot
        ".asha@gmail.com",  # starts with a dot
        "asha@gmail.com.",  # trailing dot
        "a" * 64 + "@" + "b" * 63 + "." + "c" * 63 + "." + "d" * 63 + ".com",  # > 254
    ],
)
def test_bad_emails_are_refused(raw: str) -> None:
    with pytest.raises(InvalidEmail):
        normalise_email(raw)


def test_sign_up_needs_an_email() -> None:
    w = World()
    with pytest.raises(InvalidEmail, match="required"):
        w.sign_up(email=None)


# ================================================================ API
def _otp(client: Any, phone: str) -> str:
    assert client.post("/v1/auth/otp/request", json={"phone_e164": phone}).status_code == 202
    code: str = client.app.state.identity.sender.sent[-1][1]
    return code


@needs_db
def test_api_takes_ten_digits_and_the_same_account_answers_to_plus91() -> None:
    phone = random_phone()  # "+91XXXXXXXXXX"
    ten = phone.removeprefix("+91")
    with _app() as client:
        made = client.post(
            "/v1/auth/signup",
            json={
                "phone_e164": ten,
                "code": _otp(client, ten),
                "password": GOOD,
                "display_name": "Ten Digits",
                "email": _email(phone),
            },
        )
        assert made.status_code == 201, made.text
        for identifier in (ten, phone, _email(phone).upper()):
            login = client.post(
                "/v1/auth/password/login", json={"identifier": identifier, "password": GOOD}
            )
            assert login.status_code == 200, (identifier, login.text)
            assert login.json()["user_id"] == made.json()["user_id"]


@needs_db
@pytest.mark.parametrize("bad", ["98765 43210", "5876543210", "98765abcde", "919876543210"])
def test_api_refuses_bad_phones(bad: str) -> None:
    with _app() as client:
        resp = client.post("/v1/auth/otp/request", json={"phone_e164": bad})
        assert resp.status_code == 422


@needs_db
def test_api_sign_up_without_or_with_a_bad_email_is_refused() -> None:
    phone = random_phone()
    with _app() as client:
        code = _otp(client, phone)
        body = {"phone_e164": phone, "code": code, "password": GOOD, "display_name": "No Mail"}
        assert client.post("/v1/auth/signup", json=body).status_code == 422
        bad = client.post("/v1/auth/signup", json={**body, "email": "asha@gmail"})
        assert bad.status_code == 422 and bad.json()["code"] == "INVALID_EMAIL"


@needs_db
def test_api_one_account_per_email() -> None:
    first, second = random_phone(), random_phone()
    email = _email(first)
    with _app() as client:
        made = client.post(
            "/v1/auth/signup",
            json={"phone_e164": first, "code": _otp(client, first), "password": GOOD,
                  "display_name": "First", "email": email},
        )  # fmt: skip
        assert made.status_code == 201, made.text
        taken = client.post(
            "/v1/auth/signup",
            json={"phone_e164": second, "code": _otp(client, second), "password": GOOD,
                  "display_name": "Second", "email": email.upper()},
        )  # fmt: skip
        assert taken.status_code == 409 and taken.json()["code"] == "EMAIL_TAKEN"


def test_signup_cmd_still_takes_e164() -> None:
    """The use cases only ever see E.164; the API converts 10 digits before calling them."""
    assert (
        SignUpCmd("+919876543210", "123456", GOOD, "Asha", email="a@b.co").phone_e164[:3] == "+91"
    )
