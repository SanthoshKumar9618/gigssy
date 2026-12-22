"""S8: /v1/meta cached in Redis (shared by API copies), cleared on admin changes, ETag + 304.

The unit tests need no database: a dict stands in for Redis and a stub builds the catalog.
The admin-change test uses the local Docker database; the real-Redis test needs Gigssy's own
Redis (`docker compose up -d redis`, port 6380). Each skips if its store is missing.
"""

from __future__ import annotations

import uuid
from dataclasses import replace
from typing import Any

import pytest
from fastapi.testclient import TestClient

from gigssy.config import get_settings
from gigssy.main import create_app
from gigssy.shared.meta_cache import PublicMeta, SharedCache, etag_for, matches
from tests.test_unlocks import _db_ready, _sql


class FakeRedis:
    """The 4 Redis calls SharedCache makes, on a dict (expiry is Redis' job, tested below)."""

    def __init__(self) -> None:
        self.data: dict[str, Any] = {}
        self.down = False
        self.calls = 0

    def _check(self) -> None:
        self.calls += 1
        if self.down:
            raise ConnectionError("redis is down")

    def get(self, key: str) -> Any:
        self._check()
        return self.data.get(key)

    def set(self, key: str, value: str, ex: int) -> None:
        self._check()
        self.data[key] = value

    def delete(self, key: str) -> None:
        self._check()
        self.data.pop(key, None)

    def close(self) -> None:
        return None


class Catalog:
    """Stands in for the database: counts reads, the price can be changed."""

    def __init__(self) -> None:
        self.reads = 0
        self.price = 4900

    def build(self) -> dict[str, Any]:
        self.reads += 1
        return {"cities": [], "categories": [{"code": "x", "unlock_paise": self.price}]}


def _meta(store: FakeRedis, db: Catalog, version: str = "0023") -> PublicMeta:
    return PublicMeta(db.build, SharedCache("", client=store), version=version)


# ---------------------------------------------------------------- the cache
def test_second_copy_reads_redis_not_the_database() -> None:
    store, db = FakeRedis(), Catalog()
    one, two = _meta(store, db), _meta(store, db)  # two API copies, one Redis
    assert one.catalog() == two.catalog()
    assert db.reads == 1


def test_an_admin_change_on_one_copy_shows_on_every_copy_at_once() -> None:
    store, db = FakeRedis(), Catalog()
    one, two = _meta(store, db), _meta(store, db)
    two.catalog()
    db.price = 5900
    one.forget()  # the admin's request landed on copy one
    assert two.catalog()["categories"][0]["unlock_paise"] == 5900


def test_a_new_migration_starts_with_an_empty_cache() -> None:
    store, db = FakeRedis(), Catalog()
    _meta(store, db, version="0023").catalog()
    _meta(store, db, version="0024").catalog()
    assert db.reads == 2  # cities change only by migration: a deploy brings them


def test_redis_down_reads_the_database_and_stops_asking_for_a_while() -> None:
    store, db = FakeRedis(), Catalog()
    store.down = True
    meta = _meta(store, db)
    for _ in range(5):
        assert meta.catalog()["categories"][0]["unlock_paise"] == 4900
    assert db.reads == 5
    assert store.calls == 1  # paused after the first error: no timeout per request


def test_forget_is_tried_even_while_paused() -> None:
    store, db = FakeRedis(), Catalog()
    meta = _meta(store, db)
    meta.catalog()
    store.down = True
    meta.catalog()  # pauses the cache
    store.down = False
    meta.forget()  # a stale price must not outlive the admin's change
    assert store.data == {}


def test_without_redis_every_request_reads_the_database() -> None:
    db = Catalog()
    meta = PublicMeta(db.build, None, version="0023")
    meta.catalog()
    meta.catalog()
    meta.forget()
    assert db.reads == 2


# ---------------------------------------------------------------- ETag
def test_same_body_same_tag_whatever_the_key_order() -> None:
    assert etag_for({"a": 1, "b": [1, 2]}) == etag_for({"b": [1, 2], "a": 1})
    assert etag_for({"a": 1}) != etag_for({"a": 2})


@pytest.mark.parametrize(
    ("header", "hit"),
    [(None, False), ("", False), ('"t"', True), ('W/"t"', True), ('"x", "t"', True),
     ("*", True), ('"x"', False)],
)  # fmt: skip
def test_if_none_match_forms(header: str | None, hit: bool) -> None:
    assert matches(header, '"t"') is hit


def _app_with(meta: PublicMeta) -> TestClient:
    app = create_app(replace(get_settings(), app_env="test", redis_url=""))
    app.state.public_meta = meta
    return TestClient(app)


def test_unchanged_meta_is_304_with_no_body_and_a_change_is_200() -> None:
    store, db = FakeRedis(), Catalog()
    client = _app_with(_meta(store, db))
    first = client.get("/v1/meta")
    assert first.status_code == 200
    tag = first.headers["etag"]
    assert first.headers["cache-control"] == "public, no-cache"
    assert first.json()["categories"][0]["unlock_paise"] == 4900
    assert "min_app_version" in first.json() and "legal" in first.json()  # same shape as before

    again = client.get("/v1/meta", headers={"If-None-Match": tag})
    assert again.status_code == 304 and again.content == b""
    assert again.headers["etag"] == tag

    db.price = 5900
    client.app.state.public_meta.forget()
    changed = client.get("/v1/meta", headers={"If-None-Match": tag})
    assert changed.status_code == 200 and changed.headers["etag"] != tag
    assert changed.json()["categories"][0]["unlock_paise"] == 5900


# ---------------------------------------------------------------- with the database
needs_db = pytest.mark.skipif(not _db_ready(), reason="no Postgres with the Gigssy schema")


@needs_db
def test_admin_price_change_clears_the_cache_for_both_copies() -> None:
    from tests.test_categories import _create
    from tests.test_refunds import _user

    shared = FakeRedis()
    made: list[str] = []

    def copy() -> TestClient:
        app = create_app(replace(get_settings(), app_env="test", redis_url=""))
        meta = app.state.public_meta
        app.state.public_meta = PublicMeta(meta._build, SharedCache("", client=shared), version="t")
        return TestClient(app)

    one, two = copy(), copy()
    try:
        admin = _user(one, "Meta Admin", "admin")
        code = _create(one, admin, made, unlock_paise=3900).json()["code"]
        listed = {c["code"]: c for c in two.get("/v1/meta").json()["categories"]}
        assert listed[code]["unlock_paise"] == 3900  # creating cleared the cache
        assert shared.data  # and copy two filled it again

        r = one.post(
            "/admin/v1/prices",
            json={"kind": "unlock", "category_code": code, "amount_paise": 4400,
                  "reason": "S8 test"},
            headers=admin["auth"],
        )  # fmt: skip
        assert r.status_code == 201, r.text
        listed = {c["code"]: c for c in two.get("/v1/meta").json()["categories"]}
        assert listed[code]["unlock_paise"] == 4400  # copy two sees copy one's change at once
    finally:
        for c in made:
            _sql("delete from payments.price_book where category_code = $1", c)
            _sql("delete from kernel.categories where code = $1", c)


# ---------------------------------------------------------------- a real Redis
TEST_REDIS = "redis://localhost:6380/0"  # Gigssy's own (6379 here is another project's)


def _redis_up() -> bool:
    try:
        import redis

        return bool(redis.Redis.from_url(TEST_REDIS, socket_connect_timeout=0.3).ping())
    except Exception:
        return False


@pytest.mark.skipif(not _redis_up(), reason="Gigssy Redis not running (port 6380)")
def test_real_redis_shares_and_expires_the_catalog() -> None:
    import time

    db = Catalog()
    version = f"test-{uuid.uuid4().hex}"
    one = PublicMeta(db.build, SharedCache(TEST_REDIS), version=version, ttl=1)
    two = PublicMeta(db.build, SharedCache(TEST_REDIS), version=version, ttl=1)
    one.catalog()
    two.catalog()
    assert db.reads == 1
    time.sleep(1.3)
    two.catalog()
    assert db.reads == 2  # Redis ended the entry by itself
    one.forget()
