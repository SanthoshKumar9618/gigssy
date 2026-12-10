"""`python -m gigssy.create_account`: first admin / test accounts with the app's own rules."""

from __future__ import annotations

from collections.abc import Iterator

import pytest

from gigssy import create_account
from tests.test_identity import _app, _row, needs_db, random_phone

GOOD = "Monsoon@Kite42"


def _answers(monkeypatch: pytest.MonkeyPatch, passwords: list[str], confirm: str) -> None:
    pw: Iterator[str] = iter(passwords)
    monkeypatch.setattr(create_account.getpass, "getpass", lambda _prompt="": next(pw))
    monkeypatch.setattr("builtins.input", lambda _prompt="": confirm)


@needs_db
def test_admin_account_can_sign_in_and_is_staff(monkeypatch: pytest.MonkeyPatch) -> None:
    phone = random_phone()
    _answers(monkeypatch, ["password123", GOOD, GOOD], "yes")  # weak one is refused first
    create_account.main(["--phone", phone, "--name", "Asha Admin", "--role", "admin"])
    with _app() as client:
        tokens = client.post(
            "/v1/auth/password/login", json={"identifier": phone, "password": GOOD}
        )
        assert tokens.status_code == 200, tokens.text
        me = client.get(
            "/v1/me", headers={"Authorization": f"Bearer {tokens.json()['access_token']}"}
        ).json()
    assert {"admin", "reviewer"} <= set(me["roles"])
    audit = _row(
        "select action from ops.audit_log where entity_id = $1 order by created_at desc",
        me["user_id"],
    )
    assert audit["action"] == "staff.role_granted"


@needs_db
def test_answering_no_writes_nothing(monkeypatch: pytest.MonkeyPatch) -> None:
    phone = random_phone()
    _answers(monkeypatch, [GOOD, GOOD], "no")
    with pytest.raises(SystemExit):
        create_account.main(["--phone", phone, "--name", "Nobody Here"])
    with _app() as client:
        resp = client.post("/v1/auth/password/login", json={"identifier": phone, "password": GOOD})
    assert resp.status_code == 401


@pytest.mark.parametrize(
    ("extra", "message"),
    [
        (["--name", "Your Name"], "example from the guide"),
        (["--name", "Real Person", "--email", "you@example.com"], "example address"),
    ],
)
def test_placeholders_from_the_guide_are_refused(extra: list[str], message: str) -> None:
    # Refused before any database connection or password prompt.
    with pytest.raises(SystemExit) as stop:
        create_account.main(["--phone", "+919000000001", *extra])
    assert message in str(stop.value.code)


@needs_db
def test_ctrl_c_at_the_password_prompt_cancels_cleanly(monkeypatch: pytest.MonkeyPatch) -> None:
    def ctrl_c(_prompt: str = "") -> str:
        raise KeyboardInterrupt

    monkeypatch.setattr(create_account.getpass, "getpass", ctrl_c)
    phone = random_phone()
    with pytest.raises(SystemExit) as stop:
        create_account.run(["--phone", phone, "--name", "Cancel Check"])
    assert "Cancelled; nothing was written." in str(stop.value.code)
    with _app() as client:
        resp = client.post("/v1/auth/password/login", json={"identifier": phone, "password": GOOD})
    assert resp.status_code == 401


@needs_db
def test_existing_account_is_described_before_any_password_prompt(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    phone = random_phone()
    email = f"here-{phone[-8:]}@gigssy.in"  # unique per run: the local DB keeps old rows
    _answers(monkeypatch, [GOOD, GOOD], "yes")
    create_account.main(["--phone", phone, "--name", "Already Here", "--email", email])

    def no_prompt(_prompt: str = "") -> str:
        raise AssertionError("must not ask for a password for an existing account")

    monkeypatch.setattr(create_account.getpass, "getpass", no_prompt)
    with pytest.raises(SystemExit) as stop:
        create_account.main(
            ["--phone", phone, "--name", "Again", "--email", email, "--role", "admin"]
        )
    report = str(stop.value.code)
    assert "already has an account" in report
    assert "Already Here" in report and f"yes, {email}" in report
    assert "not locked" in report and GOOD not in report
