"""Google Play rules, the parts that need no database (11 Dec 2026):
terms acceptance logic, the terms gate on posting/applying, and the real client IP."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any

import pytest
from starlette.requests import Request

from gigssy.modules.identity.application.use_cases import (
    LEGAL_VERSION,
    ConsentDTO,
    ManageConsents,
    TermsOutdated,
)
from gigssy.modules.jobs.application.use_cases import (
    AcceptedTerms,
    ApplicantProfile,
    PostJob,
    TermsRequired,
    default_apply_rules,
)
from gigssy.shared.auth import client_ip
from gigssy.shared.kernel import DomainError


class MemoryConsents:
    def __init__(self) -> None:
        self.rows: list[ConsentDTO] = []

    def active(self, user_id: uuid.UUID) -> list[ConsentDTO]:
        return [r for r in self.rows if r.withdrawn_at is None]

    def grant(self, user_id: uuid.UUID, purpose: str, version: str) -> ConsentDTO:
        for r in self.active(user_id):
            if r.purpose == purpose and r.version == version:
                return r
        self.rows = [
            ConsentDTO(r.purpose, r.version, r.granted_at, datetime.now(UTC))
            if r.purpose == purpose and r.withdrawn_at is None
            else r
            for r in self.rows
        ]
        row = ConsentDTO(purpose, version, datetime.now(UTC), None)
        self.rows.append(row)
        return row

    def withdraw(self, user_id: uuid.UUID, purpose: str) -> bool:
        return False


# ---------------------------------------------------------------- terms acceptance
def test_accepting_records_terms_and_privacy_for_the_current_version_only() -> None:
    store = MemoryConsents()
    consents = ManageConsents(store)
    uid = uuid.uuid4()
    assert consents.has_accepted_legal(uid) is False
    with pytest.raises(TermsOutdated):
        consents.accept_legal(uid, "2020-01")
    assert store.rows == []

    consents.accept_legal(uid, LEGAL_VERSION)
    consents.accept_legal(uid, LEGAL_VERSION)  # twice = still one row each
    assert sorted((r.purpose, r.version) for r in store.rows) == [
        ("privacy", LEGAL_VERSION),
        ("terms", LEGAL_VERSION),
    ]
    assert consents.has_accepted_legal(uid) is True


def test_an_older_acceptance_does_not_count_after_the_terms_change() -> None:
    store = MemoryConsents()
    store.grant(uuid.uuid4(), "terms", "2025-01")
    store.grant(uuid.uuid4(), "privacy", "2025-01")
    assert ManageConsents(store).has_accepted_legal(uuid.uuid4()) is False


def test_terms_and_privacy_cannot_be_withdrawn() -> None:
    for purpose in ("terms", "privacy"):
        with pytest.raises(DomainError, match="delete the account"):
            ManageConsents(MemoryConsents()).withdraw(uuid.uuid4(), purpose)


# ---------------------------------------------------------------- the gate in Jobs
def _profile(**kw: Any) -> ApplicantProfile:
    base: dict[str, Any] = dict(
        user_id=uuid.uuid4(),
        kyc_verified=True,
        police_cleared=True,
        suspended=False,
        blocked_by_client=False,
    )
    base.update(kw)
    return ApplicantProfile(**base)


def test_applying_checks_terms_first() -> None:
    rules = default_apply_rules(SimpleNamespace())  # type: ignore[arg-type]
    assert isinstance(rules[0], AcceptedTerms)
    with pytest.raises(TermsRequired) as err:
        rules[0].check(_profile(terms_accepted=False), None)  # type: ignore[arg-type]
    assert (err.value.code, err.value.http_status) == ("TERMS_REQUIRED", 403)
    rules[0].check(_profile(), None)  # type: ignore[arg-type]  # accepted: no error


def test_posting_is_refused_before_anything_is_saved_without_terms() -> None:
    directory = SimpleNamespace(profile_for=lambda *_: _profile(terms_accepted=False))
    post = PostJob(uow=None, directory=directory)  # type: ignore[arg-type]  # never reached
    with pytest.raises(TermsRequired):
        post(SimpleNamespace(client_id=uuid.uuid4()))  # type: ignore[arg-type]


# ---------------------------------------------------------------- real client IP (audit O1)
def _request(peer: str, xff: str | None, hops: int) -> Request:
    app = SimpleNamespace(state=SimpleNamespace(trusted_proxy_hops=hops))
    headers = [(b"x-forwarded-for", xff.encode())] if xff is not None else []
    return Request({"type": "http", "headers": headers, "client": (peer, 443), "app": app})


def test_client_ip_uses_the_socket_peer_when_no_proxy_is_trusted() -> None:
    assert client_ip(_request("203.0.113.9", "1.2.3.4", 0)) == "203.0.113.9"


def test_client_ip_behind_cloud_run_takes_the_address_google_appended() -> None:
    # The phone sent a fake X-Forwarded-For; Google's front end appended the real address.
    req = _request("169.254.1.1", "6.6.6.6, 49.37.10.20", 1)
    assert client_ip(req) == "49.37.10.20"


def test_client_ip_behind_cloudflare_and_cloud_run() -> None:
    req = _request("169.254.1.1", "6.6.6.6, 49.37.10.20, 172.70.1.1", 2)
    assert client_ip(req) == "49.37.10.20"


def test_client_ip_is_none_when_the_chain_is_too_short_or_not_an_ip() -> None:
    assert client_ip(_request("169.254.1.1", None, 1)) is None
    assert client_ip(_request("169.254.1.1", "not-an-ip", 1)) is None
