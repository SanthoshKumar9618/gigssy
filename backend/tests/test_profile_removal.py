"""A7: staff remove an offensive photo, name or bio; the person is told and the account goes on."""

from __future__ import annotations

import uuid
from typing import Any

import pytest

from gigssy.modules.identity.domain.models import PLACEHOLDER_NAME, KycBadgeStatus, UserAccount
from gigssy.shared.kernel import Conflict, DomainError
from tests.test_avatar import _upload
from tests.test_disputes import _staff
from tests.test_ratings_noshows import _client, _db_ready, _relay, _sql, _user

pytestmark = pytest.mark.skipif(not _db_ready(), reason="needs the local database")


def _account(**more: Any) -> UserAccount:
    return UserAccount(uuid.uuid4(), b"h", b"e", "Rude Name", bio="Rude", **more)


def _remove(client: Any, staff: dict[str, Any], who: str, *parts: str) -> Any:
    body = {"parts": list(parts), "reason": "Rude words"}
    return client.post(f"/admin/v1/users/{who}/profile/remove", json=body, headers=staff["auth"])


def test_only_the_named_parts_go_and_the_photo_file_is_handed_back() -> None:
    photo = uuid.uuid4()
    user = _account(avatar_media_id=photo, home_city_code="BLR")
    assert user.clear_profile({"photo"}) == photo
    assert (user.display_name, user.bio, user.avatar_media_id) == ("Rude Name", "Rude", None)
    assert not user.profile_complete
    assert user.clear_profile({"name", "bio"}) is None
    assert (user.display_name, user.bio) == (PLACEHOLDER_NAME, None)
    assert [e.payload["parts"] for e in user.pull_events()] == ["photo", "bio,name"]


def test_nothing_changes_when_one_part_cannot_go() -> None:
    user = _account(kyc_status=KycBadgeStatus.VERIFIED)
    with pytest.raises(Conflict, match="checked with an ID"):
        user.clear_profile({"name", "bio"})
    with pytest.raises(Conflict, match="already empty: photo"):
        user.clear_profile({"photo", "bio"})
    with pytest.raises(DomainError):
        user.clear_profile(set())
    assert (user.display_name, user.bio) == ("Rude Name", "Rude")
    assert user.pull_events() == []


def test_an_admin_removes_name_and_bio_and_the_person_is_told_without_the_reason() -> None:
    with _client() as client:
        who = _user(client, "Rude Name")
        admin = _staff(client)
        assert client.patch("/v1/me", json={"bio": "Rude"}, headers=who["auth"]).is_success
        # The helper's people have a checked ID, and such a name stays.
        assert _remove(client, admin, who["user_id"], "name").status_code == 409
        _sql(
            "update identity.users set kyc_status = 'none' where id = $1",
            uuid.UUID(who["user_id"]),
        )
        url = f"/admin/v1/users/{who['user_id']}"
        assert client.get(url, headers=admin["auth"]).json()["bio"] == "Rude"

        r = _remove(client, admin, who["user_id"], "name", "bio")
        assert r.status_code == 204, r.text
        d = client.get(url, headers=admin["auth"]).json()
        assert (d["display_name"], d["bio"], d["avatar_url"]) == (PLACEHOLDER_NAME, None, None)
        me = client.get("/v1/me", headers=who["auth"]).json()
        assert me["profile_complete"] is False
        assert _remove(client, admin, who["user_id"], "bio").status_code == 409

        _relay(client)
        inbox = client.get("/v1/inbox", headers=who["auth"]).json()["items"]
        note = next(i for i in inbox if i["type"] == "profile_removed")
        assert "text about you and name" in note["body"] and "Rude" not in note["body"]
        entry = _sql(
            "select data::text as d from ops.audit_log where action = 'user.profile_remove' "
            "and entity_id = $1",
            uuid.UUID(who["user_id"]),
        )
        assert len(entry) == 1 and "Rude words" in entry[0]["d"]

        # They pick a proper name, and it counts.
        assert client.patch(
            "/v1/me", json={"display_name": "Kiran"}, headers=who["auth"]
        ).is_success


def test_who_may_remove() -> None:
    with _client() as client:
        who = _user(client, "Someone")
        admin, reviewer = _staff(client), _staff(client, "reviewer")
        assert _remove(client, reviewer, who["user_id"], "name").status_code == 403
        assert _remove(client, who, who["user_id"], "name").status_code == 403
        assert _remove(client, admin, admin["user_id"], "name").status_code == 403
        assert _remove(client, admin, str(uuid.uuid4()), "name").status_code == 404
        assert _remove(client, admin, who["user_id"]).status_code == 422
        assert _remove(client, admin, who["user_id"], "rating").status_code == 422


def test_a_removed_photo_is_off_the_profile_and_its_file_is_due_for_deletion() -> None:
    with _client() as client:
        who, admin = _user(client, "Someone"), _staff(client)
        photo = _upload(client, who["auth"])
        r = client.put("/v1/me/avatar", json={"media_id": photo}, headers=who["auth"])
        assert r.is_success, r.text
        url = f"/admin/v1/users/{who['user_id']}"
        assert client.get(url, headers=admin["auth"]).json()["avatar_url"]

        assert _remove(client, admin, who["user_id"], "photo").status_code == 204
        assert client.get(url, headers=admin["auth"]).json()["avatar_url"] is None
        assert client.get("/v1/me", headers=who["auth"]).json()["profile_complete"] is False
        row = _sql(
            "select delete_after <= now() as due from media.files where id = $1",
            uuid.UUID(photo),
        )
        assert row[0]["due"] is True
