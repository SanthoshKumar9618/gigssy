"""F1 onboarding: PATCH /v1/me (name, home city, bio) and ``profile_complete`` on /v1/me."""

from __future__ import annotations

import random
import uuid
from typing import Any

import pytest

from gigssy.modules.identity.domain.models import PLACEHOLDER_NAME, UserAccount
from gigssy.shared.kernel import DomainError
from tests.test_leftovers import _client, _login, needs_db

LIVE = {"BLR"}


def _account(name: str = PLACEHOLDER_NAME, city: str | None = "BLR") -> UserAccount:
    return UserAccount(
        id=uuid.uuid4(), phone_hash=b"h", phone_enc=b"e", display_name=name, home_city_code=city
    )


# ---------------------------------------------------------------- domain rules
def test_profile_complete_needs_a_real_name_and_a_city() -> None:
    assert not _account().profile_complete
    assert not _account("Asha Rao", city=None).profile_complete
    assert _account("Asha Rao").profile_complete


def test_update_profile_sets_tidied_name_city_and_bio() -> None:
    user = _account(city=None)
    user.update_profile(LIVE, display_name="  Asha   Rao ", home_city_code="BLR", bio=" Hi ")
    assert (user.display_name, user.home_city_code, user.bio) == ("Asha Rao", "BLR", "Hi")
    assert user.profile_complete


def test_update_profile_none_keeps_and_empty_bio_clears() -> None:
    user = _account("Asha Rao")
    user.bio = "Old bio"
    user.update_profile(LIVE, bio=None)
    assert user.bio == "Old bio" and user.display_name == "Asha Rao"
    user.update_profile(LIVE, bio="   ")
    assert user.bio is None


@pytest.mark.parametrize(
    ("kwargs", "message"),
    [
        ({"display_name": "gigssy user"}, "own name"),
        ({"display_name": " A "}, "2 to 80"),
        ({"home_city_code": "MUM"}, "not live in MUM"),
        ({"bio": "x" * 501}, "at most 500"),
    ],
)
def test_update_profile_rejects_bad_input(kwargs: dict[str, Any], message: str) -> None:
    user = _account("Asha Rao")
    with pytest.raises(DomainError, match=message):
        user.update_profile(LIVE, **kwargs)
    assert user.display_name == "Asha Rao"


# ---------------------------------------------------------------- API (local DB)
def _phone() -> str:
    return f"+9197{random.randint(0, 99_999_999):08d}"


@needs_db
def test_new_otp_account_onboards_through_patch_me() -> None:
    with _client() as client:
        me = _login(client, _phone(), PLACEHOLDER_NAME)
        h = me["auth"]
        before = client.get("/v1/me", headers=h).json()
        assert before["profile_complete"] is False and before["bio"] is None

        r = client.patch(
            "/v1/me",
            json={"display_name": "Onboarded Om", "home_city_code": "BLR", "bio": "Delivery"},
            headers=h,
        )
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["display_name"] == "Onboarded Om"
        assert body["home_city_code"] == "BLR" and body["bio"] == "Delivery"
        assert body["profile_complete"] is True
        assert client.get("/v1/me", headers=h).json()["display_name"] == "Onboarded Om"


@needs_db
def test_patch_me_refuses_unknown_city_placeholder_and_anonymous() -> None:
    with _client() as client:
        me = _login(client, _phone(), "Careful Chitra")
        h = me["auth"]
        city = client.patch("/v1/me", json={"home_city_code": "XYZ"}, headers=h)
        assert city.status_code == 422 and "XYZ" in city.text
        name = client.patch("/v1/me", json={"display_name": PLACEHOLDER_NAME}, headers=h)
        assert name.status_code == 422
        assert client.patch("/v1/me", json={"bio": "hi"}).status_code == 401
        assert client.get("/v1/me", headers=h).json()["display_name"] == "Careful Chitra"
