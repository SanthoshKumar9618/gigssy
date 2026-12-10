"""`python -m gigssy.set_password`: operator sets a new password for existing accounts."""

from __future__ import annotations

from collections.abc import Iterator

import pytest

from gigssy import create_account, set_password
from tests.test_identity import _app, _row, needs_db, random_phone

OLD, NEW = "Monsoon@Kite42", "River#Lamp77"


def _answers(monkeypatch: pytest.MonkeyPatch, module: object, pw: list[str], ok: str) -> None:
    it: Iterator[str] = iter(pw)
    monkeypatch.setattr(module.getpass, "getpass", lambda _p="": next(it))  # type: ignore[attr-defined]
    monkeypatch.setattr("builtins.input", lambda _p="": ok)


def _login(client: object, phone: str, password: str) -> int:
    resp = client.post(  # type: ignore[attr-defined]
        "/v1/auth/password/login", json={"identifier": phone, "password": password}
    )
    return int(resp.status_code)


@needs_db
def test_new_password_works_old_one_doesnt_lock_cleared_and_audited(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    a, b = random_phone(), random_phone()
    for phone, name in ((a, "Pw One"), (b, "Pw Two")):
        _answers(monkeypatch, create_account, [OLD, OLD], "yes")
        create_account.main(["--phone", phone, "--name", name])
    with _app() as client:
        old_refresh = client.post(
            "/v1/auth/password/login", json={"identifier": a, "password": OLD}
        ).json()["refresh_token"]
        for _ in range(5):  # lock account a
            assert _login(client, a, "wrong password here") == 401
        assert _login(client, a, OLD) == 429

    _answers(monkeypatch, set_password, [NEW, NEW], "yes")
    set_password.main(["--phone", a, "--phone", b])

    with _app() as client:
        assert _login(client, a, NEW) == 200  # lock cleared
        assert _login(client, b, NEW) == 200
        assert _login(client, b, OLD) == 401
        # devices signed in before the change must sign in again
        assert client.post("/v1/auth/refresh", json={"refresh_token": old_refresh}).status_code in (
            401,
            403,
        )
    me = _row(
        "select count(*) as n from ops.audit_log a join identity.users u on u.id = a.entity_id "
        "where a.action = 'password.set_by_operator' and u.display_name in ('Pw One', 'Pw Two') "
        "and a.created_at > now() - interval '5 minutes'"
    )
    assert me["n"] >= 2


@needs_db
def test_unknown_phone_is_refused_before_any_prompt(monkeypatch: pytest.MonkeyPatch) -> None:
    def no_prompt(_p: str = "") -> str:
        raise AssertionError("must not ask")

    monkeypatch.setattr(set_password.getpass, "getpass", no_prompt)
    with pytest.raises(SystemExit) as stop:
        set_password.main(["--phone", random_phone()])
    assert "No account" in str(stop.value.code)


@needs_db
def test_answering_no_keeps_the_old_password(monkeypatch: pytest.MonkeyPatch) -> None:
    phone = random_phone()
    _answers(monkeypatch, create_account, [OLD, OLD], "yes")
    create_account.main(["--phone", phone, "--name", "Pw Keep"])
    _answers(monkeypatch, set_password, [NEW, NEW], "no")
    with pytest.raises(SystemExit):
        set_password.main(["--phone", phone])
    with _app() as client:
        assert _login(client, phone, OLD) == 200
