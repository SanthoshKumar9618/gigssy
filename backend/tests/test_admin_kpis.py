"""Admin dashboard KPIs come from the database, not from fixed numbers."""

from __future__ import annotations

from typing import Any

from tests.test_identity import _row
from tests.test_trust import _client, _make_reviewer, needs_db


def _db_counts() -> Any:
    return _row(
        "select (select count(*) from jobs.jobs where status = 'open') as open_jobs, "
        "(select count(*) from trust.kyc_submissions where status = 'in_review') as kyc, "
        "(select count(*) from ops.dead_letters where replayed_at is null) as dead"
    )


@needs_db
def test_kpis_match_the_database() -> None:
    with _client() as client:
        reviewer = _make_reviewer(client)
        before = _db_counts()
        kpis = client.get("/admin/v1/kpis", headers=reviewer["auth"]).json()
        after = _db_counts()
    # Other tests may write at the same time: the API value must sit between two DB reads.
    for api_key, db_key in [
        ("open_jobs", "open_jobs"),
        ("kyc_queue_depth", "kyc"),
        ("dead_letters_count", "dead"),
    ]:
        low, high = sorted((before[db_key], after[db_key]))
        assert low <= kpis[api_key] <= high, api_key
    assert 0 <= kpis["unlock_to_hire_pct"] <= 100
    assert kpis["oldest_kyc_minutes"] >= 0
    if before["open_jobs"]:
        assert kpis["open_jobs"] > 0  # the old placeholder always said 0
