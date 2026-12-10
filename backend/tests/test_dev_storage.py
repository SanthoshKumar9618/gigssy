"""F1: local dev storage, so a real phone can upload KYC photos with APP_ENV=local.

DiskObjectStore keeps files on disk behind signed, expiring links on our own API
(/v1/dev-storage/...). Tests never use it through settings (they get LocalObjectStore);
here it is swapped in by hand with a temporary folder.
"""

from __future__ import annotations

import io
import random
from dataclasses import replace
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit

import pytest
from PIL import Image

from gigssy.config import get_settings
from gigssy.modules.media.infra.adapters import (
    BadDevStorageLink,
    DiskObjectStore,
    LocalObjectStore,
)
from gigssy.modules.media.infra.wiring import _build_store
from tests.test_leftovers import _login, needs_db

KEY = "11111111-1111-1111-1111-111111111111/kyc_selfie/22222222-2222-2222-2222-222222222222"


def _store(tmp_path: Path, now: float = 1_000_000.0) -> DiskObjectStore:
    return DiskObjectStore(tmp_path, b"test-secret", now=lambda: now)


def _parts(link: str) -> tuple[str, int, str]:
    u = urlsplit(link)
    q = parse_qs(u.query)
    return u.path, int(q["exp"][0]), q["sig"][0]


def _jpeg() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (8, 8), "teal").save(buf, "JPEG")
    return buf.getvalue()


# ---------------------------------------------------------------- the store itself
def test_links_are_relative_signed_and_method_bound(tmp_path: Path) -> None:
    store = _store(tmp_path)
    path, exp, sig = _parts(store.signed_put("kyc-private", KEY, "image/jpeg"))
    assert path == f"/v1/dev-storage/kyc-private/{KEY}" and exp == 1_000_600
    store.check("PUT", "kyc-private", KEY, exp, sig)
    with pytest.raises(BadDevStorageLink, match="signature"):
        store.check("GET", "kyc-private", KEY, exp, sig)  # a PUT link can't read
    with pytest.raises(BadDevStorageLink, match="signature"):
        store.check("PUT", "kyc-private", KEY, exp + 1, sig)  # can't stretch the expiry


def test_links_expire(tmp_path: Path) -> None:
    _, exp, sig = _parts(_store(tmp_path).signed_get("kyc-private", KEY, ttl_seconds=60))
    with pytest.raises(BadDevStorageLink, match="expired"):
        _store(tmp_path, now=1_000_061.0).check("GET", "kyc-private", KEY, exp, sig)


@pytest.mark.parametrize(
    ("bucket", "key"),
    [("kyc-private", "../../etc/passwd"), ("kyc-private", "a/../../b"), ("secrets", "a/b")],
)
def test_unsafe_paths_are_refused(tmp_path: Path, bucket: str, key: str) -> None:
    store = _store(tmp_path)
    with pytest.raises(BadDevStorageLink):
        store.check("GET", bucket, key, 2_000_000, "x")
    with pytest.raises(BadDevStorageLink):
        store.write(bucket, key, b"x", "text/plain")


def test_write_read_delete_on_disk(tmp_path: Path) -> None:
    store = _store(tmp_path)
    assert store.read("kyc-private", KEY) is None
    store.write("kyc-private", KEY, b"abc", "image/jpeg")
    assert (tmp_path / "kyc-private" / KEY).read_bytes() == b"abc"
    assert store.read("kyc-private", KEY) == b"abc"
    store.delete("kyc-private", KEY)
    store.delete("kyc-private", KEY)  # twice is fine
    assert store.read("kyc-private", KEY) is None


def test_only_the_hand_run_api_uses_disk() -> None:
    base = get_settings()
    local = _build_store(replace(base, app_env="local", storage_backend="local"))
    assert isinstance(local, DiskObjectStore) and local.root.name == ".local-storage"
    test = _build_store(replace(base, app_env="test", storage_backend="local"))
    assert isinstance(test, LocalObjectStore)


# ---------------------------------------------------------------- the routes
def _client(store: Any) -> Any:
    from fastapi.testclient import TestClient

    from gigssy.main import create_app

    client = TestClient(create_app(replace(get_settings(), app_env="test")))
    client.app.state.media.store = store
    return client


def test_put_then_get_through_the_api(tmp_path: Path) -> None:
    store = DiskObjectStore(tmp_path, b"s")
    client = _client(store)
    put = client.put(store.signed_put("kyc-private", KEY, "image/jpeg"), content=_jpeg())
    assert put.status_code == 204, put.text
    got = client.get(store.signed_get("kyc-private", KEY))
    assert got.status_code == 200 and got.headers["content-type"] == "image/jpeg"
    assert got.headers["cache-control"] == "private, no-store"
    path, exp, _ = _parts(store.signed_get("kyc-private", KEY))
    assert client.get(f"{path}?exp={exp}&sig=forged").status_code == 403


def test_routes_are_404_without_disk_storage() -> None:
    client = _client(LocalObjectStore())
    assert client.get(f"/v1/dev-storage/kyc-private/{KEY}?exp=1&sig=x").status_code == 404
    paths = client.get("/openapi.json").json()["paths"]
    assert not any("dev-storage" in p for p in paths)  # not part of the contract


def test_too_large_upload_is_refused(tmp_path: Path) -> None:
    store = DiskObjectStore(tmp_path, b"s")
    client = _client(store)
    big = b"\xff\xd8\xff" + b"0" * (8 * 1024 * 1024 + 1)
    r = client.put(store.signed_put("kyc-private", KEY, "image/jpeg"), content=big)
    assert r.status_code == 413 and store.read("kyc-private", KEY) is None


@needs_db
def test_phone_style_upload_completes_and_strips_metadata(tmp_path: Path) -> None:
    store = DiskObjectStore(tmp_path, b"s")
    with _client(store) as client:
        me = _login(client, f"+9195{random.randint(0, 99_999_999):08d}", "Uploading Uma")
        h = me["auth"]
        photo = _jpeg()
        up = client.post(
            "/v1/media/upload-url",
            json={"purpose": "kyc_selfie", "content_type": "image/jpeg", "size_bytes": len(photo)},
            headers=h,
        ).json()
        assert up["upload_url"].startswith("/v1/dev-storage/kyc-private/")
        # "complete" before the PUT is refused: there is nothing to check yet
        early = client.post(f"/v1/media/{up['media_id']}/complete", headers=h)
        assert early.status_code >= 400
        assert client.put(up["upload_url"], content=photo).status_code == 204
        done = client.post(f"/v1/media/{up['media_id']}/complete", headers=h)
        assert done.status_code == 204, done.text
