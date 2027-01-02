"""My gigs a page at a time: live gigs first, then the newest, each exactly once."""

from __future__ import annotations

import uuid
from typing import Any

from tests.test_ratings_noshows import _client, _job, _sql, _user, pytestmark  # noqa: F401


def _page(client: Any, who: dict[str, Any], **query: Any) -> list[str]:
    r = client.get("/v1/me/jobs", params=query, headers=who["auth"])
    assert r.status_code == 200, r.text
    return [j["job_id"] for j in r.json()]


def test_pages_join_up_with_live_gigs_first() -> None:
    with _client() as client:
        owner, other = _user(client, "Kavya"), _user(client, "Ravi")
        a, b, c, d, e = (_job(client, owner) for _ in range(5))
        for job in (b, e):
            _sql("update jobs.jobs set status = 'expired' where id = $1", uuid.UUID(job))
        # Two with the very same time: the id decides, so none is lost between pages.
        _sql(
            "update jobs.jobs set created_at = (select created_at from jobs.jobs where id = $1) "
            "where id = $2",
            uuid.UUID(c),
            uuid.UUID(d),
        )
        everything = _page(client, owner)
        assert everything == [*sorted([c, d], reverse=True), a, e, b]

        seen: list[str] = []
        while page := _page(client, owner, limit=2, **({"after": seen[-1]} if seen else {})):
            seen += page
        assert seen == everything

        theirs = _job(client, other)
        assert _page(client, owner, after=theirs) == []  # somebody else's gig tells nothing
        for wrong in ({"limit": 0}, {"limit": 51}, {"after": "x"}):
            r = client.get("/v1/me/jobs", params=wrong, headers=owner["auth"])
            assert r.status_code == 422
