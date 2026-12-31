"""Redesign 6.2: cases about a gig (help and disputes).

* Only the gig's client and workers the client accepted may open one; one running case per
  person per gig; the same request again returns the same case.
* The case is private to the person who opened it; staff names never reach the app.
* Reviewers read, admins answer and decide, an admin who is part of the case can't.
* The answer and the decision reach the person's inbox; the other person only hears about it
  when staff write to them. Deciding moves no money.
"""

from __future__ import annotations

import random
import uuid
from dataclasses import replace
from typing import Any

import pytest

from gigssy.config import get_settings
from tests.test_ratings_noshows import (
    _client,
    _hire_and_unlock,
    _job,
    _relay,
    _sql,
    _user,
)


def _db_ready() -> bool:
    try:
        return bool(_sql("select to_regclass('safety.disputes') is not null as ok")[0]["ok"])
    except Exception:
        return False


needs_db = pytest.mark.skipif(not _db_ready(), reason="no Postgres at migration 0024")
WORDS = "The client cancelled after I unlocked."


def _staff(client: Any, role: str = "admin") -> dict[str, Any]:
    """A staff member: the role is in the token, so sign in again after getting it."""
    phone = f"+9187{random.randint(0, 99_999_999):08d}"
    body: dict[str, Any] = {}
    for _ in range(2):
        client.post("/v1/auth/otp/request", json={"phone_e164": phone})
        _, code = client.app.state.identity.sender.sent[-1]
        body = client.post(
            "/v1/auth/otp/verify",
            json={"phone_e164": phone, "code": code, "display_name": "Staff Asha"},
        ).json()
        _sql(
            "insert into identity.user_roles (user_id, role) values ($1, $2) "
            "on conflict do nothing",
            uuid.UUID(body["user_id"]),
            role,
        )
    return body | {"auth": {"Authorization": f"Bearer {body['access_token']}"}}


def _open(client: Any, who: dict[str, Any], job_id: str, **more: Any) -> Any:
    body = {"job_id": job_id, "kind": "other", "message": WORDS} | more
    return client.post("/v1/disputes", json=body, headers=who["auth"])


def _inbox(client: Any, who: dict[str, Any]) -> list[dict[str, Any]]:
    r = client.get("/v1/inbox", headers=who["auth"]).json()
    items: list[dict[str, Any]] = r["items"] if isinstance(r, dict) else r
    return [i for i in items if i["type"].startswith("case_")]


def _gig(client: Any) -> tuple[dict[str, Any], dict[str, Any], str]:
    owner, worker = _user(client, "Client Hema"), _user(client, "Worker Arun")
    job_id = _job(client, owner)
    _hire_and_unlock(client, owner, worker, job_id)
    return owner, worker, job_id


@needs_db
def test_a_case_from_opening_to_decision() -> None:
    with _client() as client:
        owner, worker, job_id = _gig(client)
        admin = _staff(client)
        r = _open(client, worker, job_id, kind="unlock_refund")
        assert r.status_code == 201, r.text
        case = r.json()
        assert (case["status"], case["in_review"], case["job_title"]) == (
            "open",
            False,
            "Move boxes to the van",
        )
        assert [m["body"] for m in case["messages"]] == [WORDS]
        url, staff_url = (f"{p}/disputes/{case['dispute_id']}" for p in ("/v1", "/admin/v1"))

        queue = client.get("/admin/v1/disputes?limit=200", headers=admin["auth"]).json()
        row = next(d for d in queue if d["dispute_id"] == case["dispute_id"])
        assert (row["opened_by_name"], row["opened_as"], row["against_name"]) == (
            "Worker Arun",
            "worker",
            "Client Hema",
        )

        # Taking it shows the person that somebody looks at it, without saying who.
        assert client.post(f"{staff_url}/assign", headers=admin["auth"]).status_code == 200
        mine = client.get(url, headers=worker["auth"]).json()
        assert mine["in_review"] is True
        assert admin["user_id"] not in str(mine)

        ask = {"message": "Which UPI app did you use?"}
        d = client.post(f"{staff_url}/reply", json=ask, headers=admin["auth"]).json()
        assert (d["status"], d["waiting_since"]) == ("waiting", None)
        _relay(client)
        note = _inbox(client, worker)[0]
        assert (note["type"], note["body"]) == ("case_reply", ask["message"])
        assert note["data"]["dispute_id"] == case["dispute_id"]

        # The answer puts it back in the queue; the same message id again posts nothing new.
        reply = {"message_id": str(uuid.uuid4()), "message": "  BHIM  "}
        for _ in range(2):
            back = client.post(f"{url}/messages", json=reply, headers=worker["auth"])
            assert back.status_code == 200, back.text
        assert back.json()["status"] == "open"
        assert [m["body"] for m in back.json()["messages"]] == [WORDS, ask["message"], "BHIM"]

        decision = {
            "outcome": "upheld",
            "message": "You get your money back.",
            "other_message": "Please don't cancel after someone unlocked.",
        }
        done = client.post(f"{staff_url}/resolve", json=decision, headers=admin["auth"])
        assert done.status_code == 200, done.text
        again = client.post(f"{staff_url}/resolve", json=decision, headers=admin["auth"])
        assert again.status_code == 409
        _relay(client)
        assert [i["type"] for i in _inbox(client, worker)] == ["case_decided", "case_reply"]
        told = _inbox(client, owner)
        assert [(i["type"], i["body"]) for i in told] == [
            ("case_notice", decision["other_message"])
        ]
        assert "dispute_id" not in told[0]["data"]  # the case itself stays private

        closed = client.get(url, headers=worker["auth"]).json()
        assert (closed["status"], closed["outcome"]) == ("resolved", "upheld")
        late = {"message_id": str(uuid.uuid4()), "message": "one more thing"}
        assert client.post(f"{url}/messages", json=late, headers=worker["auth"]).status_code == 409
        actions = _sql(
            "select action from ops.audit_log where entity_id = $1 order by id",
            uuid.UUID(case["dispute_id"]),
        )
        assert [a["action"] for a in actions] == [
            "dispute.assign",
            "dispute.reply",
            "dispute.resolve",
        ]
        refunds = _sql(
            "select count(*) as n from payments.refunds r "
            "join payments.payments p on p.id = r.payment_id "
            "join payments.orders o on o.id = p.order_id where o.user_id = $1",
            uuid.UUID(worker["user_id"]),
        )
        assert refunds[0]["n"] == 0  # a decision never moves money by itself
        assert _open(client, worker, job_id).status_code == 201  # a new case is possible now


@needs_db
def test_who_may_open_a_case() -> None:
    with _client() as client:
        owner, worker, job_id = _gig(client)
        stranger = _user(client, "Nosy Nia")
        assert _open(client, stranger, job_id).status_code == 403
        other_job = _job(client, owner)
        client.post(f"/v1/jobs/{other_job}/applications", json={}, headers=worker["auth"])
        assert _open(client, worker, other_job).status_code == 403  # applied, never accepted
        assert _open(client, worker, str(uuid.uuid4())).status_code == 404
        assert _open(client, owner, job_id, kind="not_paid").status_code == 422
        assert _open(client, owner, job_id, about_user_id=stranger["user_id"]).status_code == 422
        r = _open(client, owner, job_id, kind="no_show")
        assert r.status_code == 201, r.text
        row = _sql(
            "select opened_as, against_id from safety.disputes where id = $1",
            uuid.UUID(r.json()["dispute_id"]),
        )[0]
        assert (row["opened_as"], str(row["against_id"])) == ("client", worker["user_id"])


@needs_db
def test_one_running_case_per_gig_and_it_is_private() -> None:
    with _client() as client:
        owner, worker, job_id = _gig(client)
        first = _open(client, worker, job_id).json()
        again = _open(client, worker, job_id)  # the same tap twice
        assert again.status_code == 201
        assert again.json()["dispute_id"] == first["dispute_id"]
        different = _open(client, worker, job_id, message="Something else went wrong.")
        assert (different.status_code, different.json()["code"]) == (409, "DISPUTE_OPEN")

        url = f"/v1/disputes/{first['dispute_id']}"
        assert client.get(url, headers=owner["auth"]).status_code == 404
        reply = {"message_id": str(uuid.uuid4()), "message": "hello"}
        r = client.post(f"{url}/messages", json=reply, headers=owner["auth"])
        assert r.status_code == 404
        assert client.get("/v1/disputes", headers=owner["auth"]).json() == []
        mine = client.get("/v1/disputes", headers=worker["auth"]).json()
        assert [d["dispute_id"] for d in mine] == [first["dispute_id"]]
        # The gig's other side can still open a case of their own.
        assert _open(client, owner, job_id).status_code == 201


@needs_db
def test_staff_rights() -> None:
    with _client() as client:
        owner, worker, job_id = _gig(client)
        case = _open(client, worker, job_id).json()
        url = f"/admin/v1/disputes/{case['dispute_id']}"
        reviewer = _staff(client, "reviewer")
        assert client.get(url, headers=reviewer["auth"]).status_code == 200
        for path, body in (
            ("assign", None),
            ("reply", {"message": "hello"}),
            ("resolve", {"outcome": "rejected", "message": "Not enough proof."}),
        ):
            r = client.post(f"{url}/{path}", json=body, headers=reviewer["auth"])
            assert r.status_code == 403, path
        assert client.get(url, headers=worker["auth"]).status_code == 403

        # An admin who opened the case, or whom it is about, can't touch it.
        admin = _staff(client)
        _sql(
            "update safety.disputes set against_id = $1 where id = $2",
            uuid.UUID(admin["user_id"]),
            uuid.UUID(case["dispute_id"]),
        )
        r = client.post(f"{url}/assign", headers=admin["auth"])
        assert r.status_code == 403
        assert "part of this case" in r.text


@needs_db
def test_limits_and_empty_messages() -> None:
    with _client() as client:
        owner, worker, job_id = _gig(client)
        assert _open(client, worker, job_id, message="   short   ").status_code == 422
        case = _open(client, worker, job_id).json()
        uid = uuid.UUID(worker["user_id"])
        _sql(
            "insert into safety.dispute_messages (id, dispute_id, author, author_id, body) "
            "select gen_random_uuid(), $1, 'user', $2, 'x' from generate_series(1, 29)",
            uuid.UUID(case["dispute_id"]),
            uid,
        )
        reply = {"message_id": str(uuid.uuid4()), "message": "one too many"}
        r = client.post(
            f"/v1/disputes/{case['dispute_id']}/messages", json=reply, headers=worker["auth"]
        )
        assert (r.status_code, r.json()["code"]) == (429, "TOO_MANY_DISPUTES")
        _sql(
            "insert into safety.disputes (id, opened_by, opened_as, job_id, kind, waiting_since) "
            "select gen_random_uuid(), $1, 'client', gen_random_uuid(), 'other', now() "
            "from generate_series(1, 5)",
            uuid.UUID(owner["user_id"]),
        )
        assert _open(client, owner, job_id).status_code == 429


@needs_db
def test_the_queue_is_longest_wait_first_and_counted() -> None:
    with _client() as client:
        _, worker, job_id = _gig(client)
        owner2, worker2, job2 = _gig(client)
        old, new = _open(client, worker, job_id).json(), _open(client, worker2, job2).json()
        _sql(
            "update safety.disputes set waiting_since = now() - interval '3 hours' where id = $1",
            uuid.UUID(new["dispute_id"]),
        )
        admin = _staff(client)
        queue = client.get("/admin/v1/disputes?limit=200", headers=admin["auth"]).json()
        ids = [d["dispute_id"] for d in queue]
        assert ids.index(new["dispute_id"]) < ids.index(old["dispute_id"])
        about = client.get(
            f"/admin/v1/disputes?user_id={owner2['user_id']}", headers=admin["auth"]
        ).json()
        assert [d["dispute_id"] for d in about] == [new["dispute_id"]]
        kpis = client.get("/admin/v1/kpis", headers=admin["auth"]).json()
        assert kpis["open_disputes"] >= 2
        assert kpis["oldest_dispute_minutes"] >= 180


def _ask(client: Any, who: dict[str, Any], kind: str, message: str = WORDS, **more: Any) -> Any:
    body = {"kind": kind, "message": message} | more
    return client.post("/v1/disputes", json=body, headers=who["auth"])


@needs_db
def test_a_suspended_person_can_appeal_and_read_the_answer() -> None:
    with _client() as client:
        person, admin = _user(client, "Held Hari"), _staff(client)
        hold = {"reason": "secret staff note", "duration_days": 7}
        url = f"/admin/v1/users/{person['user_id']}/suspend"
        assert client.post(url, json=hold, headers=admin["auth"]).is_success
        r = _ask(client, person, "appeal", "This was my brother, not me.")
        assert r.status_code == 201, r.text
        case = r.json()
        assert (case["job_id"], case["job_title"], case["kind"]) == (None, None, "appeal")

        staff_url = f"/admin/v1/disputes/{case['dispute_id']}"
        seen = client.get(staff_url, headers=admin["auth"]).json()
        assert (seen["opened_as"], seen["against_id"], seen["against_other_cases"]) == (
            None,
            None,
            0,
        )
        answer = {"outcome": "upheld", "message": "Sorry, it is lifted."}
        refused = client.post(
            f"{staff_url}/resolve", json=answer | {"other_message": "x"}, headers=admin["auth"]
        )
        assert refused.status_code == 422  # there is no other person to write to
        done = client.post(f"{staff_url}/resolve", json=answer, headers=admin["auth"])
        assert done.status_code == 200, done.text
        _relay(client)
        assert [i["type"] for i in _inbox(client, person)] == ["case_decided"]
        # The decision doesn't lift it, and the staff note never reaches the person.
        assert client.get("/v1/me", headers=person["auth"]).json()["status"] == "suspended"
        mine = client.get(f"/v1/disputes/{case['dispute_id']}", headers=person["auth"])
        assert "secret staff note" not in mine.text


@needs_db
def test_one_running_account_case_per_kind() -> None:
    with _client() as client:
        person, stranger = _user(client, "Asking Anu"), _user(client, "Nosy Nia")
        first = _ask(client, person, "payment")
        assert first.status_code == 201, first.text
        assert _ask(client, person, "payment").json()["dispute_id"] == first.json()["dispute_id"]
        again = _ask(client, person, "payment", "A different payment problem.")
        assert (again.status_code, again.json()["code"]) == (409, "DISPUTE_OPEN")
        assert _ask(client, person, "account").status_code == 201  # another kind, another case
        assert _ask(client, stranger, "payment").status_code == 201  # and so is another person
        url = f"/v1/disputes/{first.json()['dispute_id']}"
        assert client.get(url, headers=stranger["auth"]).status_code == 404
        nobody = client.post("/v1/disputes", json={"kind": "app", "message": WORDS})
        assert nobody.status_code == 401
        assert len(client.get("/v1/disputes", headers=person["auth"]).json()) == 2


@needs_db
def test_the_kind_decides_whether_a_gig_is_needed() -> None:
    with _client() as client:
        _, worker, job_id = _gig(client)
        assert _ask(client, worker, "not_paid").status_code == 422
        assert _ask(client, worker, "appeal", job_id=job_id).status_code == 422
        about = {"about_user_id": worker["user_id"]}
        assert _ask(client, worker, "account", **about).status_code == 422
        assert _open(client, worker, job_id).status_code == 201
        assert _ask(client, worker, "app").status_code == 201  # next to a running gig case


@needs_db
def test_the_queue_can_show_only_one_sort() -> None:
    with _client() as client:
        _, worker, job_id = _gig(client)
        admin = _staff(client)
        gig = _open(client, worker, job_id).json()["dispute_id"]
        account = _ask(client, worker, "id_check").json()["dispute_id"]

        def ids(**params: str) -> set[str]:
            q = {"user_id": worker["user_id"]} | params
            r = client.get("/admin/v1/disputes", params=q, headers=admin["auth"])
            return {d["dispute_id"] for d in r.json()}

        assert ids() == {gig, account}
        assert ids(about="gig") == {gig}
        assert ids(about="account") == {account}


@needs_db
def test_the_database_refuses_a_case_that_is_half_a_gig_case() -> None:
    with _client() as client:
        person = uuid.UUID(_user(client, "Raw Ravi")["user_id"])
    for kind, opened_as in (("other", "worker"), ("appeal", "worker"), ("other", None)):
        with pytest.raises(Exception, match="disputes_gig_or_account"):
            _sql(
                "insert into safety.disputes (id, opened_by, opened_as, kind, waiting_since) "
                "values ($1, $2, $3, $4, now())",
                uuid.uuid4(),
                person,
                opened_as,
                kind,
            )


@needs_db
def test_export_and_erasure() -> None:
    with _client() as client:
        _, worker, job_id = _gig(client)
        case = _open(client, worker, job_id).json()
        safety = client.app.state.safety
        uid = uuid.UUID(worker["user_id"])
        assert [c["body"] for c in safety.export_for(uid)["cases"]] == [WORDS]
        safety.erase_user(uid)
        left = _sql(
            "select body from safety.dispute_messages where dispute_id = $1",
            uuid.UUID(case["dispute_id"]),
        )
        assert [m["body"] for m in left] == ["[deleted with the account]"]


def test_support_contact_is_sent_only_when_set() -> None:
    from gigssy.config import _support_email, _support_phone

    assert (_support_email(" "), _support_phone("")) == ("", "")
    assert _support_phone("+91 80-1234 5678") == "+918012345678"
    for bad in ("not an email", "a@b.com?subject=x"):
        with pytest.raises(ValueError):
            _support_email(bad)
    with pytest.raises(ValueError):
        _support_phone("call us")


@needs_db
def test_meta_support() -> None:
    from fastapi.testclient import TestClient

    from gigssy.main import create_app

    none = replace(
        get_settings(), app_env="test", support_email="", support_phone="", support_reply_hours=0
    )
    full = replace(none, support_email="help@example.com", support_reply_hours=24)
    for cfg, want in (
        (none, {"email": None, "phone": None, "reply_hours": None}),
        (full, {"email": "help@example.com", "phone": None, "reply_hours": 24}),
    ):
        with TestClient(create_app(cfg)) as client:
            assert client.get("/v1/meta").json()["support"] == want
