"""The demo data and its starter: local database only, nothing sent out, every category shown."""

from __future__ import annotations

import os

import pytest

from gigssy.config import get_settings
from gigssy.modules.identity.domain.models import normalise_email, normalise_indian_phone
from gigssy.run_demo import use_demo_settings
from gigssy.seed_demo import demo_url
from gigssy.seed_demo_data import AREAS, DONE, OPEN, PEOPLE


def test_only_the_local_demo_database_is_used() -> None:
    url = demo_url("postgresql+asyncpg://u:p@localhost:5434/gigssy")
    assert url.endswith("@localhost:5434/gigssy_demo")
    with pytest.raises(SystemExit):
        demo_url("postgresql+asyncpg://u:p@db.example.supabase.co:5432/postgres")


def test_every_category_has_an_open_and_a_finished_gig() -> None:
    open_, done = {g.category for g in OPEN}, {g.category for g in DONE}
    assert open_ == done
    assert len(open_) == 21


def test_people_are_unique_valid_and_fit_their_gigs() -> None:
    people = PEOPLE.values()
    assert len({p.phone for p in people}) == len({p.email for p in people}) == len(PEOPLE)
    for p in people:
        assert normalise_indian_phone(p.phone) == p.phone
        assert normalise_email(p.email) == p.email
        assert p.email.endswith(".test")  # reserved: no mail can ever reach anybody
    for g in OPEN + DONE:
        assert g.area in AREAS
        assert PEOPLE[g.client].kyc == "verified"
        for worker in [*g.waiting, *(h.worker for h in g.hires)]:
            assert worker != g.client
            assert PEOPLE[worker].kyc == "verified"


def test_the_demo_api_sends_nothing_out(monkeypatch: pytest.MonkeyPatch) -> None:
    with monkeypatch.context() as m:
        m.setattr(os, "environ", os.environ.copy())
        m.setattr(os, "getenv", lambda k, d=None: os.environ.get(k, d))
        os.environ["DATABASE_URL"] = "postgresql+asyncpg://u:p@localhost:5434/gigssy"
        use_demo_settings()
        cfg = get_settings()
        assert cfg.database_url.endswith("/gigssy_demo")
        assert {cfg.sms_provider, cfg.email_provider, cfg.push_provider} == {"console"}
        assert (cfg.payment_gateway, cfg.kyc_provider, cfg.sentry_dsn) == ("fake", "mock", "")
    get_settings.cache_clear()
