"""F1: profile photo. PUT/DELETE /v1/me/avatar and ``avatar_url`` on /v1/me and public profiles.

The photo is an ordinary Media upload (purpose ``avatar``); Identity only stores its id and
asks Media, through the composition root, whether the file is the caller's and finished.
"""

from __future__ import annotations

import random
import uuid
from dataclasses import dataclass, field
from typing import Any

import pytest

from gigssy.modules.identity.application.use_cases import SetAvatar
from gigssy.modules.identity.domain.models import UserAccount
from gigssy.modules.identity.infra.adapters import InMemoryIdentityUoW
from gigssy.modules.media.application.use_cases import (
    CreateSignedUploadUrl,
    InProcessMediaGateway,
)
from gigssy.modules.media.domain.models import MediaPurpose, MediaStatus
from gigssy.modules.media.infra.adapters import InMemoryMediaRepository, LocalObjectStore
from gigssy.shared.kernel import Conflict, DomainError, NotFound
from tests.test_leftovers import _client, _login, needs_db


# ---------------------------------------------------------------- domain
def _account() -> UserAccount:
    return UserAccount(id=uuid.uuid4(), phone_hash=b"h", phone_enc=b"e", display_name="Asha Rao")


def test_set_avatar_returns_the_photo_it_replaced() -> None:
    user = _account()
    first, second = uuid.uuid4(), uuid.uuid4()
    assert user.set_avatar(first) is None
    assert user.set_avatar(first) is None  # same photo again: nothing to delete
    assert user.set_avatar(second) == first
    assert user.set_avatar(None) == second and user.avatar_media_id is None


# ---------------------------------------------------------------- use case (in memory)
@dataclass
class _Facts:
    owner_id: uuid.UUID
    purpose: str = "avatar"
    status: str = "ready"


@dataclass
class _Files:
    facts: dict[uuid.UUID, _Facts] = field(default_factory=dict)
    discarded: list[uuid.UUID] = field(default_factory=list)

    def describe(self, media_id: uuid.UUID) -> _Facts | None:
        return self.facts.get(media_id)

    def signed_read_url(self, media_id: uuid.UUID, ttl_seconds: int = 60) -> str:
        return f"https://example.invalid/{media_id}"

    def discard(self, media_id: uuid.UUID) -> None:
        self.discarded.append(media_id)


def _setup() -> tuple[SetAvatar, _Files, UserAccount]:
    uow = InMemoryIdentityUoW()
    user = _account()
    uow.users.save(user)
    files = _Files()
    return SetAvatar(uow, files), files, user


def test_set_then_replace_then_remove_discards_old_photos() -> None:
    set_avatar, files, user = _setup()
    a, b = uuid.uuid4(), uuid.uuid4()
    files.facts[a] = _Facts(user.id)
    files.facts[b] = _Facts(user.id)
    assert set_avatar(user.id, a).avatar_media_id == a
    assert files.discarded == []
    assert set_avatar(user.id, b).avatar_media_id == b
    assert files.discarded == [a]
    assert set_avatar(user.id, None).avatar_media_id is None
    assert files.discarded == [a, b]


@pytest.mark.parametrize(
    ("facts", "error"),
    [
        (None, NotFound),  # unknown id
        ("someone_else", NotFound),  # not yours = not found
        (_Facts(uuid.UUID(int=0), purpose="kyc_selfie"), DomainError),
        (_Facts(uuid.UUID(int=0), status="pending"), Conflict),  # not checked/cleaned yet
        (_Facts(uuid.UUID(int=0), status="rejected"), Conflict),
    ],
)
def test_set_avatar_refuses_files_that_are_not_your_finished_avatar(
    facts: Any, error: type[Exception]
) -> None:
    set_avatar, files, user = _setup()
    media_id = uuid.uuid4()
    if facts == "someone_else":
        files.facts[media_id] = _Facts(uuid.uuid4())
    elif facts is not None:
        files.facts[media_id] = _Facts(user.id, facts.purpose, facts.status)
    with pytest.raises(error):
        set_avatar(user.id, media_id)
    assert user.avatar_media_id is None and files.discarded == []


# ---------------------------------------------------------------- media side
def test_an_avatar_upload_must_be_a_photo() -> None:
    create = CreateSignedUploadUrl(InMemoryMediaRepository(), LocalObjectStore())
    with pytest.raises(DomainError, match="must be a photo"):
        create(uuid.uuid4(), MediaPurpose.AVATAR, "application/pdf", 1000)
    assert create(uuid.uuid4(), MediaPurpose.AVATAR, "image/jpeg", 1000).media_id


def test_discard_marks_the_file_due_for_the_purge() -> None:
    repo = InMemoryMediaRepository()
    gateway = InProcessMediaGateway(repo, LocalObjectStore())
    dto = gateway.signed_upload_url(uuid.uuid4(), "avatar", "image/jpeg", 1000)
    gateway.discard(dto.media_id)
    assert repo.get(dto.media_id).delete_after is not None
    gateway.discard(uuid.uuid4())  # unknown id: nothing happens
    repo.get(dto.media_id).status = MediaStatus.DELETED
    repo.get(dto.media_id).delete_after = None
    gateway.discard(dto.media_id)  # already deleted: left alone
    assert repo.get(dto.media_id).delete_after is None


# ---------------------------------------------------------------- API (local DB)
def _phone() -> str:
    return f"+9193{random.randint(0, 99_999_999):08d}"


def _upload(client: Any, h: dict[str, str], purpose: str = "avatar") -> str:
    up = client.post(
        "/v1/media/upload-url",
        json={"purpose": purpose, "content_type": "image/jpeg", "size_bytes": 1000},
        headers=h,
    )
    assert up.status_code == 201, up.text
    media_id: str = up.json()["media_id"]
    assert client.post(f"/v1/media/{media_id}/complete", headers=h).status_code == 204
    return media_id


@needs_db
def test_avatar_round_trip_through_the_api() -> None:
    with _client() as client:
        me = _login(client, _phone(), "Photo Priya")
        h = me["auth"]
        assert client.get("/v1/me", headers=h).json()["avatar_url"] is None

        first = _upload(client, h)
        r = client.put("/v1/me/avatar", json={"media_id": first}, headers=h)
        assert r.status_code == 200, r.text
        assert first in r.json()["avatar_url"] and "avatars" in r.json()["avatar_url"]
        public = client.get(f"/v1/users/{me['user_id']}/public", headers=h).json()
        assert first in public["avatar_url"]

        second = _upload(client, h)
        r = client.put("/v1/me/avatar", json={"media_id": second}, headers=h)
        assert second in r.json()["avatar_url"]
        media = client.app.state.media
        assert media.repo.get(uuid.UUID(first)).delete_after is not None  # old one goes
        assert media.repo.get(uuid.UUID(second)).delete_after is None

        r = client.delete("/v1/me/avatar", headers=h)
        assert r.status_code == 200 and r.json()["avatar_url"] is None
        assert media.repo.get(uuid.UUID(second)).delete_after is not None


@needs_db
def test_avatar_api_refuses_other_peoples_and_unfinished_uploads() -> None:
    with _client() as client:
        owner = _login(client, _phone(), "Owner Ojas")
        thief = _login(client, _phone(), "Taking Tara")
        theirs = _upload(client, owner["auth"])
        stolen = client.put("/v1/me/avatar", json={"media_id": theirs}, headers=thief["auth"])
        assert stolen.status_code == 404

        kyc = _upload(client, thief["auth"], purpose="kyc_selfie")
        wrong = client.put("/v1/me/avatar", json={"media_id": kyc}, headers=thief["auth"])
        assert wrong.status_code == 422

        pending = client.post(
            "/v1/media/upload-url",
            json={"purpose": "avatar", "content_type": "image/jpeg", "size_bytes": 1000},
            headers=thief["auth"],
        ).json()["media_id"]
        early = client.put("/v1/me/avatar", json={"media_id": pending}, headers=thief["auth"])
        assert early.status_code == 409

        pdf = client.post(
            "/v1/media/upload-url",
            json={"purpose": "avatar", "content_type": "application/pdf", "size_bytes": 1000},
            headers=thief["auth"],
        )
        assert pdf.status_code == 422
        assert client.put("/v1/me/avatar", json={"media_id": theirs}).status_code == 401
        assert client.get("/v1/me", headers=thief["auth"]).json()["avatar_url"] is None
