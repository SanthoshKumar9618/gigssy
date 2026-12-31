"""A3: an account isn't erased while an admin, a serious report or a case holds it; and an admin
can read the chat behind one report, with every look in the audit log."""

from __future__ import annotations

import threading
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from tests.test_dpdp import _busy_client_account, _client, _relay, _sql, _uid, _user


def _db_ready() -> bool:
    try:
        return bool(_sql("select 1 from pg_tables where tablename = 'legal_holds'"))
    except Exception:
        return False


pytestmark = pytest.mark.skipif(not _db_ready(), reason="no Postgres at migration 0039")

WHY = "Police asked us to keep it."


def _due(client: Any, me: dict[str, Any]) -> None:
    """They asked for deletion and the 7 days are over."""
    client.post("/v1/me/deletion-request", headers=me["auth"])
    _sql(
        "update identity.deletion_requests set erase_after = now() - interval '1 minute' "
        "where user_id = $1 and status = 'requested'",
        _uid(me),
    )


def _run(client: Any) -> None:
    client.app.state.identity.deletion().start_due()
    _relay(client)


def _status(me: dict[str, Any]) -> str:
    rows = _sql(
        "select status from identity.deletion_requests where user_id = $1 "
        "order by requested_at desc limit 1",
        _uid(me),
    )
    return str(rows[0]["status"])


def _hold(client: Any, admin: dict[str, Any], me: dict[str, Any], **body: Any) -> Any:
    return client.post(
        f"/admin/v1/users/{me['user_id']}/holds",
        json={"reason": WHY, "days": 30} | body,
        headers=admin["auth"],
    )


def _tracker(client: Any, admin: dict[str, Any], me: dict[str, Any]) -> dict[str, Any]:
    rows = client.get(
        "/admin/v1/deletion-requests", params={"limit": 200}, headers=admin["auth"]
    ).json()
    return next(r for r in rows if r["user_id"] == me["user_id"])


def _report(client: Any, by: dict[str, Any], about: dict[str, Any], **body: Any) -> str:
    r = client.post(
        "/v1/reports",
        json={"reported_user_id": about["user_id"], "reason": "harassment"} | body,
        headers=by["auth"],
    )
    assert r.status_code == 201, r.text
    return str(r.json()["report_id"])


def test_a_hold_stops_the_erasure_until_another_admin_releases_it() -> None:
    with _client() as client:
        me = _user(client, "Held Hema")
        ada, bea = _user(client, "Admin Ada", "admin"), _user(client, "Admin Bea", "admin")
        _due(client, me)
        placed = _hold(client, ada, me)
        assert placed.status_code == 201, placed.text
        hold = placed.json()["holds"][0]
        assert (hold["active"], hold["placed_by_name"], hold["reason"]) == (True, "Admin Ada", WHY)
        _run(client)
        assert _status(me) == "requested"
        assert _tracker(client, ada, me)["held_for"] == "hold"

        url, note = f"/admin/v1/holds/{hold['hold_id']}/release", {"note": "case closed"}
        assert client.post(url, json=note, headers=ada["auth"]).status_code == 403
        assert client.post(url, json=note, headers=bea["auth"]).status_code == 204
        assert client.post(url, json=note, headers=bea["auth"]).status_code == 409
        assert _tracker(client, ada, me)["held_for"] is None
        _run(client)
        assert _status(me) == "completed"

        actions = _sql(
            "select action, actor_id from ops.audit_log where entity_id = $1 "
            "and action like 'user.hold%' order by id",
            _uid(me),
        )
        assert [(a["action"], a["actor_id"]) for a in actions] == [
            ("user.hold", _uid(ada)),
            ("user.hold_release", _uid(bea)),
        ]
        assert _hold(client, ada, me).status_code == 409  # nothing left to keep


def test_a_hold_ends_by_itself_and_only_the_last_one_counts() -> None:
    with _client() as client:
        me, ada = _user(client, "Ending Esha"), _user(client, "Admin Ada", "admin")
        _due(client, me)
        _hold(client, ada, me)
        _hold(client, ada, me, days=60)
        past = datetime.now(UTC) - timedelta(minutes=1)
        end_one = (
            "update identity.legal_holds set placed_at = $2::timestamptz - interval '1 day', "
            "until = $2 where id = (select id from identity.legal_holds where user_id = $1 "
            "and until > now() order by until limit 1)"
        )
        _sql(end_one, _uid(me), past)
        _run(client)
        assert _status(me) == "requested"
        _sql(end_one, _uid(me), past)
        _run(client)
        assert _status(me) == "completed"


def test_who_may_place_a_hold() -> None:
    with _client() as client:
        me = _user(client, "Plain Pia")
        ada, rev = _user(client, "Admin Ada", "admin"), _user(client, "Rev Ria", "reviewer")
        assert _hold(client, me, me).status_code == 403
        assert _hold(client, rev, me).status_code == 403
        assert _hold(client, ada, ada).status_code == 403
        assert _hold(client, ada, me, days=181).status_code == 422
        assert _hold(client, ada, me, reason="short").status_code == 422
        assert _hold(client, ada, {"user_id": str(uuid.uuid4())}).status_code == 404
        url = f"/admin/v1/users/{me['user_id']}/holds"
        assert client.get(url, headers=rev["auth"]).status_code == 403
        assert client.get(url, headers=ada["auth"]).json() == {"holds": [], "evidence": None}
        # The person can still change their mind while held, and their own data shows no hold.
        _due(client, me)
        _hold(client, ada, me)
        assert WHY not in client.get("/v1/me/data-export", headers=me["auth"]).text
        assert client.post("/v1/me/deletion-request/cancel", headers=me["auth"]).status_code == 204


def test_a_serious_report_holds_until_it_is_decided() -> None:
    with _client() as client:
        me, victim = _user(client, "Rude Raj"), _user(client, "Victim Vani")
        ada = _user(client, "Admin Ada", "admin")
        report = _report(client, victim, me)
        _due(client, me)
        _due(client, victim)  # reporting someone doesn't keep your own account
        _run(client)
        assert (_status(me), _status(victim)) == ("requested", "completed")
        assert _tracker(client, ada, me)["held_for"] == "report"
        url = f"/admin/v1/users/{me['user_id']}/holds"
        assert client.get(url, headers=ada["auth"]).json()["evidence"] == "report"
        done = client.post(
            f"/admin/v1/reports/{report}/resolve",
            json={"action": "suspend", "note": "clear case"},
            headers=ada["auth"],
        )
        assert done.is_success, done.text
        _run(client)
        assert _status(me) == "completed"


def test_a_case_holds_but_not_forever_when_nobody_answers() -> None:
    with _client() as client:
        me = _busy_client_account(client)  # the client; the worker opens a case about them
        r = client.post(
            "/v1/disputes",
            json={"job_id": me["job_id"], "kind": "not_paid", "message": "They never paid me."},
            headers=me["worker"]["auth"],
        )
        assert r.status_code == 201, r.text
        _due(client, me)
        _run(client)
        assert _status(me) == "requested"
        age = (
            "update safety.disputes set status = 'waiting', waiting_since = null, "
            "updated_at = now() - $2::interval where id = $1"
        )
        case = uuid.UUID(r.json()["dispute_id"])
        _sql(age, case, timedelta(days=29))
        _run(client)
        assert _status(me) == "requested"
        _sql(age, case, timedelta(days=31))
        _run(client)
        assert _status(me) == "completed"


def test_a_hold_placed_while_the_worker_runs_is_never_missed() -> None:
    """Either the hold is placed and nothing is erased, or it is refused: never both."""
    with _client() as client:
        ada = _user(client, "Admin Ada", "admin")
        identity = client.app.state.identity
        for i in range(12):
            me = _user(client, f"Racer {i}")
            _due(client, me)
            start, result = threading.Barrier(2), {}

            def place(who: uuid.UUID, out: dict[str, bool], start: threading.Barrier) -> None:
                start.wait()
                try:
                    identity.holds().place(_uid(ada), who, WHY, 5, None)
                    out["held"] = True
                except Exception:
                    out["held"] = False

            t = threading.Thread(target=place, args=(_uid(me), result, start))
            t.start()
            start.wait()
            identity.deletion().start_due()
            t.join()
            assert result["held"] == (_status(me) == "requested")


def test_an_admin_reads_only_the_chat_of_that_report() -> None:
    with _client() as client:
        me = _busy_client_account(client)  # wrote "Gate code is 4521" to their worker
        worker = me["worker"]
        ada, rev = _user(client, "Admin Ada", "admin"), _user(client, "Rev Ria", "reviewer")
        report = _report(client, worker, me, job_id=me["job_id"])
        url = f"/admin/v1/reports/{report}/chat"
        assert client.get(url, headers=rev["auth"]).status_code == 403
        assert client.get(url, headers=worker["auth"]).status_code == 403

        def looks() -> int:
            return int(
                _sql(
                    "select count(*) as n from ops.audit_log where entity_id = $1 "
                    "and action = 'report.chat_view' and actor_id = $2",
                    uuid.UUID(report),
                    _uid(ada),
                )[0]["n"]
            )

        assert looks() == 0
        chat = client.get(url, headers=ada["auth"]).json()
        said = [(m["sender"], m["body"]) for m in chat["messages"] if m["sender"] != "system"]
        assert said == [("reported", "Gate code is 4521")]
        assert chat["older_left_out"] is False
        client.get(url, headers=ada["auth"])
        assert looks() == 2

        # Somebody who never wrote with them on this gig: no words of the other two.
        stranger = _user(client, "Stranger Sam")
        other = _report(client, stranger, me, job_id=me["job_id"])
        r = client.get(f"/admin/v1/reports/{other}/chat", headers=ada["auth"])
        assert r.json() == {"messages": [], "older_left_out": False}
        no_gig = _report(client, _user(client, "Nogig Nila"), me)
        r = client.get(f"/admin/v1/reports/{no_gig}/chat", headers=ada["auth"])
        assert r.status_code == 422
        missing = client.get(f"/admin/v1/reports/{uuid.uuid4()}/chat", headers=ada["auth"])
        assert missing.status_code == 404


def test_an_admin_who_is_part_of_the_report_cant_read_its_chat() -> None:
    with _client() as client:
        me = _busy_client_account(client)
        ada = _user(client, "Admin Ada", "admin")
        report = _report(client, ada, me, job_id=me["job_id"])
        r = client.get(f"/admin/v1/reports/{report}/chat", headers=ada["auth"])
        assert r.status_code == 403
