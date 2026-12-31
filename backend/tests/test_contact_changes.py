"""A4: a new phone or email. By the person: a code to the new one plus the password. By staff: one
admin asks, another approves. Every change signs out all devices and tells the account."""

from __future__ import annotations

import random
import threading
import uuid
from typing import Any

import pytest

from tests.test_dpdp import _client, _erase_now, _relay, _sql, _uid, _user


def _db_ready() -> bool:
    try:
        return bool(_sql("select 1 from pg_tables where tablename = 'contact_changes'"))
    except Exception:
        return False


pytestmark = pytest.mark.skipif(not _db_ready(), reason="no Postgres at migration 0040")

PW = "Monsoon@Kite42"
WHY = "Lost phone and email, video call done."


def _phone() -> str:
    return f"+9187{random.randint(0, 99_999_999):08d}"


def _mail() -> str:
    return f"c{uuid.uuid4().hex[:12]}@example.com"


def _phone_code(client: Any, phone: str) -> str:
    assert client.post("/v1/auth/otp/request", json={"phone_e164": phone}).status_code == 202
    return str(client.app.state.identity.sender.sent[-1][1])


def _email_code(client: Any, email: str) -> str:
    assert client.post("/v1/auth/email/code", json={"email": email}).status_code == 202
    return str(client.app.state.identity.email_sender.sent[-1][1])


def _account(client: Any, by: str = "sms") -> dict[str, Any]:
    """Signed up with a password; ``by`` email = the phone was only typed."""
    phone, email = _phone(), _mail()
    code = _phone_code(client, phone) if by == "sms" else _email_code(client, email)
    r = client.post(
        "/v1/auth/signup",
        json={
            "phone_e164": phone, "code": code, "password": PW, "display_name": "Change Chitra",
            "email": email, "code_channel": by,
        },
    )  # fmt: skip
    assert r.status_code == 201, r.text
    me: dict[str, Any] = r.json()
    return me | {
        "phone": phone, "email": email, "auth": {"Authorization": f"Bearer {me['access_token']}"}
    }  # fmt: skip


def _set_phone(client: Any, me: dict[str, Any], phone: str, code: str, pw: str = PW) -> Any:
    body = {"phone_e164": phone, "code": code, "password": pw}
    return client.post("/v1/me/phone", json=body, headers=me["auth"])


def _set_email(client: Any, me: dict[str, Any], email: str, code: str, pw: str = PW) -> Any:
    body = {"email": email, "code": code, "password": pw}
    return client.post("/v1/me/email", json=body, headers=me["auth"])


def _login(client: Any, identifier: str, pw: str = PW) -> int:
    body = {"identifier": identifier, "password": pw}
    return int(client.post("/v1/auth/password/login", json=body).status_code)


def _contact(client: Any, me: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = client.get("/v1/me/contact", headers=me["auth"]).json()
    return out


def _inbox(me: dict[str, Any]) -> list[str]:
    rows = _sql(
        "select title from notify.inbox where user_id = $1 and type = 'contact_changed'", _uid(me)
    )
    return [r["title"] for r in rows]


def _verify_id(me: dict[str, Any]) -> None:
    _sql("update identity.users set kyc_status = 'verified' where id = $1", _uid(me))


# ---------------------------------------------------------------- the person
def test_a_new_phone_signs_in_and_the_old_one_does_not() -> None:
    with _client() as client:
        me, new = _account(client), _phone()
        r = _set_phone(client, me, new, _phone_code(client, new))
        assert r.status_code == 200, r.text
        assert (_login(client, new), _login(client, me["phone"])) == (200, 401)
        # Every older session is over; the one from the answer works.
        old = client.post("/v1/auth/refresh", json={"refresh_token": me["refresh_token"]})
        assert old.status_code == 403
        fresh = client.post("/v1/auth/refresh", json={"refresh_token": r.json()["refresh_token"]})
        assert fresh.status_code == 200
        _relay(client)
        assert _inbox(me) == ["Your mobile number was changed"]
        assert (me["email"], "mobile number") in client.app.state.identity.email_sender.notices
        assert _contact(client, me) == {
            "phone_last4": new[-4:], "phone_verified": True,
            "email_masked": f"c***@{me['email'].split('@')[1]}", "has_password": True,
        }  # fmt: skip
        # The old number is free again for somebody else.
        other = _account(client)
        freed = _set_phone(client, other, me["phone"], _phone_code(client, me["phone"]))
        assert freed.status_code == 200


def test_a_new_email_signs_in_and_the_old_address_is_told() -> None:
    with _client() as client:
        me, new = _account(client), _mail()
        r = _set_email(client, me, new.upper(), _email_code(client, new))
        assert r.status_code == 200, r.text
        assert (_login(client, new), _login(client, me["email"])) == (200, 401)
        _relay(client)
        notices = client.app.state.identity.email_sender.notices
        assert (me["email"], "email address") in notices
        assert new not in [n[0] for n in notices]
        stored = _sql(
            "select old_enc, new_enc from identity.contact_changes where user_id = $1", _uid(me)
        )
        assert new.encode() not in stored[0]["new_enc"]  # encrypted, like everywhere else
        events = _sql(
            "select payload::text as p from ops.outbox where aggregate_id = $1 "
            "and event_type = 'ContactChanged'",
            _uid(me),
        )
        assert events and all("@" not in e["p"] for e in events)


def test_the_password_and_the_code_are_both_needed() -> None:
    with _client() as client:
        me, new = _account(client), _phone()
        code = _phone_code(client, new)
        r = _set_phone(client, me, new, code, "Wrong@Pass42")
        assert (r.status_code, r.json()["code"]) == (422, "WRONG_PASSWORD")
        wrong = "000000" if code != "000000" else "111111"
        r = _set_phone(client, me, new, wrong)
        assert (r.status_code, r.json()["code"]) == (422, "INVALID_OTP")
        # A code sent to my OLD number proves nothing about the new one.
        r = _set_phone(client, me, _phone(), _phone_code(client, me["phone"]))
        assert r.json()["code"] == "INVALID_OTP"
        assert _set_phone(client, me, new, code).status_code == 200  # the first code still works
        again = _set_phone(client, me, new, _phone_code(client, new))
        assert again.status_code == 409  # already mine
        for _ in range(5):
            _set_phone(client, me, new, "123456", "Wrong@Pass42")
        r = _set_phone(client, me, new, "123456")
        assert (r.status_code, r.json()["code"]) == (429, "LOGIN_LOCKED")


def test_a_contact_of_another_account_is_refused() -> None:
    with _client() as client:
        me, other = _account(client), _account(client)
        r = _set_phone(client, me, other["phone"], _phone_code(client, other["phone"]))
        assert (r.status_code, r.json()["code"]) == (409, "PHONE_TAKEN")
        r = _set_email(client, me, other["email"], _email_code(client, other["email"]))
        assert (r.status_code, r.json()["code"]) == (409, "EMAIL_TAKEN")
        assert _login(client, other["phone"]) == 200


def test_a_typed_number_goes_to_the_one_who_proves_it() -> None:
    with _client() as client:
        typed, me = _account(client, by="email"), _account(client)
        phone = typed["phone"]
        assert _set_phone(client, me, phone, _phone_code(client, phone)).status_code == 200
        assert _login(client, phone) == 200
        assert _login(client, typed["email"]) == 200  # still has its own way in
        contact = _contact(client, typed)
        assert (contact["phone_last4"], contact["phone_verified"]) == (None, False)
        assert client.get("/v1/me", headers=typed["auth"]).json()["phone_last4"] == ""
        _relay(client)
        assert _inbox(typed) == ["Your mobile number was removed"]
        with pytest.raises(Exception, match="mobile number"):  # not a 500 when they pay
            client.app.state.identity.phone_for_payment(_uid(typed))
        new = _phone()
        assert _set_phone(client, typed, new, _phone_code(client, new)).status_code == 200


def test_proving_the_number_typed_at_sign_up() -> None:
    with _client() as client:
        me = _account(client, by="email")
        assert _contact(client, me)["phone_verified"] is False
        r = _set_phone(client, me, me["phone"], _phone_code(client, me["phone"]))
        assert r.status_code == 200
        assert _contact(client, me)["phone_verified"] is True


def test_an_account_without_a_password_is_told_so() -> None:
    with _client() as client:
        me, new = _user(client, "Codeonly Kala"), _phone()
        assert _contact(client, me)["has_password"] is False
        r = _set_phone(client, me, new, _phone_code(client, new))
        assert (r.status_code, r.json()["code"]) == (409, "PASSWORD_MISSING")


def test_two_people_proving_one_number_at_once() -> None:
    with _client() as client:
        change = client.app.state.identity.change_my_contact
        for _ in range(5):
            people, new = [_account(client), _account(client)], _phone()
            codes = [_phone_code(client, new)]
            start, won = threading.Barrier(2), []

            def go(who: uuid.UUID, start: threading.Barrier, won: list[Any], new: str) -> None:
                start.wait()
                try:
                    change().phone(who, new, codes[0], PW, None)  # noqa: B023  (joined below)
                    won.append(who)
                except Exception as exc:
                    assert type(exc).__name__ in {"PhoneTaken", "WrongCode", "StaleWrite"}, exc

            ts = [threading.Thread(target=go, args=(_uid(p), start, won, new)) for p in people]
            [t.start() for t in ts]
            [t.join() for t in ts]
            assert len(won) == 1


def test_erasing_the_account_removes_the_old_contacts() -> None:
    with _client() as client:
        me, new = _account(client), _phone()
        assert _set_phone(client, me, new, _phone_code(client, new)).status_code == 200
        _erase_now(client, me)
        left = _sql("select 1 from identity.contact_changes where user_id = $1", _uid(me))
        assert left == []


# ---------------------------------------------------------------- staff
def _ask_email(client: Any, admin: dict[str, Any], me: dict[str, Any], email: str) -> Any:
    return client.post(
        f"/admin/v1/users/{me['user_id']}/contact/email",
        json={"email": email, "reason": WHY, "id_compared": True},
        headers=admin["auth"],
    )


def _decide(client: Any, admin: dict[str, Any], change: str, approve: bool = True) -> Any:
    return client.post(
        f"/admin/v1/contact-changes/{change}/decision",
        json={"approve": approve, "note": "checked it"},
        headers=admin["auth"],
    )


def _admins(client: Any) -> tuple[dict[str, Any], dict[str, Any]]:
    return _user(client, "Admin Ada", "admin"), _user(client, "Admin Bea", "admin")


def test_somebody_who_lost_both_gets_back_in() -> None:
    with _client() as client:
        me, new = _account(client), _mail()
        _verify_id(me)
        ada, bea = _admins(client)
        asked = _ask_email(client, ada, me, new)
        assert asked.status_code == 201, asked.text
        change = asked.json()["change_id"]
        assert _login(client, me["email"]) == 200  # nothing changed yet
        assert _ask_email(client, bea, me, _mail()).status_code == 409  # one is waiting

        r = _decide(client, ada, change)
        assert (r.status_code, r.json()["code"]) == (403, "TWO_PERSON_RULE")
        assert _decide(client, bea, change).status_code == 204
        assert _decide(client, bea, change).status_code == 409

        # The old password is gone, on every device; a code to the new email opens it again.
        assert (_login(client, me["email"]), _login(client, new)) == (401, 401)
        old = client.post("/v1/auth/refresh", json={"refresh_token": me["refresh_token"]})
        assert old.status_code == 403
        code = _email_code(client, new)
        r = client.post("/v1/auth/email/verify", json={"email": new, "code": code})
        assert r.status_code == 200 and r.json()["user_id"] == me["user_id"]
        back = me | {"auth": {"Authorization": f"Bearer {r.json()['access_token']}"}}
        # The lost number is off too: its next holder gets an account of their own.
        assert _contact(client, back)["phone_last4"] is None
        thief = client.post(
            "/v1/auth/otp/verify",
            json={"phone_e164": me["phone"], "code": _phone_code(client, me["phone"]),
                  "display_name": "Next Holder"},
        )  # fmt: skip
        assert thief.json()["user_id"] != me["user_id"]
        # Forgot password works without a number, then the person adds the new one themself.
        assert client.post("/v1/auth/password/forgot", json={"identifier": new}).status_code == 202
        code = str(client.app.state.identity.email_sender.sent[-1][1])
        body = {"identifier": new, "code": code, "new_password": "Second@Kite77"}
        r = client.post("/v1/auth/password/reset", json=body)
        assert r.status_code == 200, r.text
        phone = _phone()
        r = _set_phone(client, back, phone, _phone_code(client, phone), "Second@Kite77")
        assert r.status_code == 200, r.text
        assert _login(client, phone, "Second@Kite77") == 200
        _relay(client)
        assert (me["email"], "email address") in client.app.state.identity.email_sender.notices
        assert sorted(_inbox(me)) == [
            "Your email address was changed", "Your mobile number was changed"
        ]  # fmt: skip

        rows = client.get(
            "/admin/v1/contact-changes", params={"user_id": me["user_id"]}, headers=ada["auth"]
        ).json()
        assert [(r["source"], r["old"], r["new"]) for r in rows] == [
            ("self", None, phone), ("staff", me["email"], new)
        ]  # fmt: skip
        assert (rows[1]["requested_by_name"], rows[1]["decided_by_name"]) == (
            "Admin Ada", "Admin Bea"
        )  # fmt: skip
        log = _sql(
            "select action, data::text as d from ops.audit_log where entity_id = $1 "
            "and action like 'contact.%' order by id",
            _uid(me),
        )
        assert [a["action"] for a in log] == [
            "contact.asked", "contact.applied", "contact.phone"
        ]  # fmt: skip
        assert all(new not in a["d"] for a in log)


def test_when_staff_may_not_change_an_email() -> None:
    with _client() as client:
        me = _account(client)
        ada, bea = _admins(client)
        rev = _user(client, "Rev Ria", "reviewer")
        assert _ask_email(client, ada, me, _mail()).status_code == 409  # no approved ID
        _verify_id(me)
        assert _ask_email(client, rev, me, _mail()).status_code == 403
        assert _ask_email(client, ada, ada, _mail()).status_code == 403
        assert _ask_email(client, ada, bea, _mail()).status_code == 409  # a staff account
        taken = _ask_email(client, ada, me, _account(client)["email"])
        assert taken.json()["code"] == "EMAIL_TAKEN"
        body = {"email": _mail(), "reason": WHY, "id_compared": False}
        url = f"/admin/v1/users/{me['user_id']}/contact/email"
        assert client.post(url, json=body, headers=ada["auth"]).status_code == 422
        assert client.get("/admin/v1/contact-changes", headers=rev["auth"]).status_code == 403

        # The person changed it themself meanwhile: the old request must not undo that.
        change = _ask_email(client, ada, me, _mail()).json()["change_id"]
        mine = _mail()
        assert _set_email(client, me, mine, _email_code(client, mine)).status_code == 200
        assert _decide(client, bea, change).status_code == 409
        assert _decide(client, ada, change, approve=False).status_code == 204  # may withdraw
        assert _login(client, mine) == 200


def test_a_number_that_belongs_to_somebody_else_is_removed() -> None:
    with _client() as client:
        old, now = _account(client), _account(client)
        ada, bea = _admins(client)

        def ask(who: dict[str, Any]) -> Any:
            return client.post(
                f"/admin/v1/users/{who['user_id']}/contact/remove-phone",
                json={"reason": "The network gave this number to a new person."},
                headers=ada["auth"],
            )

        assert ask(_user(client, "Codeonly Kala")).status_code == 409  # no other way to sign in
        change = ask(old).json()["change_id"]
        kpis = client.get("/admin/v1/kpis", headers=ada["auth"]).json()
        assert kpis["contact_changes_waiting"] >= 1
        assert _decide(client, bea, change).status_code == 204
        assert (_login(client, old["phone"]), _login(client, old["email"])) == (401, 200)
        assert ask(old).status_code == 409  # no number any more
        phone = old["phone"]
        assert _set_phone(client, now, phone, _phone_code(client, phone)).status_code == 200
        shown = client.get(f"/admin/v1/users/{old['user_id']}", headers=ada["auth"]).json()
        assert (shown["phone"], shown["phone_masked"]) == (None, "(no number)")
