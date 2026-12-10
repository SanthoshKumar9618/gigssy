"""`python -m gigssy.seed_test_accounts`: two app accounts with real data, through the real API."""

from __future__ import annotations

from collections.abc import Iterator

import pytest

from gigssy import seed_test_accounts as seed
from tests.test_identity import _app, _row, needs_db, random_phone

GOOD = "Monsoon@Kite42"


def _answers(monkeypatch: pytest.MonkeyPatch, passwords: list[str], confirm: str) -> None:
    pw: Iterator[str] = iter(passwords)
    monkeypatch.setattr(seed.getpass, "getpass", lambda _prompt="": next(pw))
    monkeypatch.setattr("builtins.input", lambda _prompt="": confirm)


@pytest.fixture
def fresh_people(monkeypatch: pytest.MonkeyPatch) -> tuple[str, str]:
    """Random numbers, so the test never touches the fixed +91900002000x test accounts."""
    a, r = random_phone(), random_phone()
    monkeypatch.setattr(seed, "ASHA", {"phone": a, "name": "Asha (seed check)"})
    monkeypatch.setattr(seed, "RAVI", {"phone": r, "name": "Ravi (seed check)"})
    monkeypatch.setattr(seed, "_STARTED", False)
    return a, r


def _sign_in(client: object, phone: str) -> dict[str, str]:
    resp = client.post(  # type: ignore[attr-defined]
        "/v1/auth/password/login", json={"identifier": phone, "password": GOOD}
    )
    assert resp.status_code == 200, resp.text
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


@needs_db
def test_seed_makes_two_verified_accounts_with_gigs_and_an_application(
    monkeypatch: pytest.MonkeyPatch, fresh_people: tuple[str, str]
) -> None:
    asha_phone, ravi_phone = fresh_people
    _answers(monkeypatch, ["password123", GOOD, GOOD], "yes")  # a weak one is refused first
    seed.main(["--lat", "13.0101", "--lng", "77.5501", "--area", "Seed Check"])

    with _app() as client:
        asha, ravi = _sign_in(client, asha_phone), _sign_in(client, ravi_phone)
        me_a = client.get("/v1/me", headers=asha).json()
        me_r = client.get("/v1/me", headers=ravi).json()
        mine = client.get("/v1/me/jobs", headers=asha)
        applied = client.get("/v1/me/applications", headers=ravi)

    assert me_a["kyc_status"] == me_r["kyc_status"] == "verified"
    assert {"client", "freelancer"} <= set(me_r["roles"])
    assert me_r["bio"]
    assert mine.status_code == 200, mine.text
    jobs = mine.json()
    jobs = jobs["items"] if isinstance(jobs, dict) else jobs
    assert len(jobs) == 4 and {j["status"] for j in jobs} == {"open"}
    assert applied.status_code == 200, applied.text
    apps = applied.json()
    apps = apps["items"] if isinstance(apps, dict) else apps
    assert len(apps) == 1
    audit = _row(
        "select count(*) as n from ops.audit_log where action = 'kyc.verified_for_testing' "
        "and entity_id = any($1::uuid[])",
        [me_a["user_id"], me_r["user_id"]],
    )
    assert audit["n"] == 2


@needs_db
def test_seed_refuses_when_the_accounts_already_exist(
    monkeypatch: pytest.MonkeyPatch, fresh_people: tuple[str, str]
) -> None:
    _answers(monkeypatch, [GOOD, GOOD], "yes")
    seed.main([])
    monkeypatch.setattr(seed, "_STARTED", False)
    with pytest.raises(SystemExit) as stop:
        seed.main([])  # same phones again
    assert "already exists" in str(stop.value.code)


@needs_db
def test_answering_no_writes_nothing(
    monkeypatch: pytest.MonkeyPatch, fresh_people: tuple[str, str]
) -> None:
    asha_phone, _ = fresh_people
    _answers(monkeypatch, [GOOD, GOOD], "no")
    with pytest.raises(SystemExit):
        seed.main([])
    with _app() as client:
        resp = client.post(
            "/v1/auth/password/login", json={"identifier": asha_phone, "password": GOOD}
        )
    assert resp.status_code == 401
