"""Phase 1 Trust / KYC: unit tests (in-memory) and the full KYC journey (real Postgres).

End-to-end, exactly as the app and the reviewer console will do it:
login -> 3 uploads -> submit KYC -> badge 'in_review' -> reviewer opens it (pii.view audited)
-> approves (audited) -> worker relays KycDecided -> badge 'verified'.
"""

from __future__ import annotations

import asyncio
import random
import uuid
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest

from gigssy.config import get_settings
from gigssy.modules.identity.domain.models import NameLocked, UserAccount, UserRole
from gigssy.modules.media.application.use_cases import CompleteUpload, InProcessMediaGateway
from gigssy.modules.media.infra.adapters import InMemoryMediaRepository, LocalObjectStore
from gigssy.modules.trust.application.use_cases import (
    DecideKyc,
    DecideKycCmd,
    DecidePoliceCheck,
    DecidePoliceCheckCmd,
    InProcessTrustGateway,
    RequestPoliceCheck,
    RevokeKyc,
    RevokeKycCmd,
    SubmitKyc,
    SubmitKycCmd,
    ViewKycSubmission,
)
from gigssy.modules.trust.domain.models import (
    IdType,
    KycAlreadyVerified,
    KycConsentRequired,
    KycMediaInvalid,
    KycStatus,
    RejectReason,
)
from gigssy.modules.trust.infra.adapters import InMemoryTrustUoW
from gigssy.shared.kernel import Conflict, DomainError
from tests.legal_helper import accept_terms

T0 = datetime(2026, 12, 6, 9, 0, tzinfo=UTC)


class Clock:
    def now(self) -> datetime:
        return T0


def _media() -> InProcessMediaGateway:
    return InProcessMediaGateway(InMemoryMediaRepository(), LocalObjectStore())


def _upload(media: InProcessMediaGateway, owner: uuid.UUID, purpose: str) -> uuid.UUID:
    media_id = media.signed_upload_url(owner, purpose, "image/jpeg", 50_000).media_id
    CompleteUpload(media.repo)(media_id, owner)
    return media_id


def _kyc_cmd(media: InProcessMediaGateway, user: uuid.UUID) -> SubmitKycCmd:
    return SubmitKycCmd(
        user,
        IdType.DRIVING_LICENCE,
        "1234",
        front_media_id=_upload(media, user, "kyc_id_front"),
        selfie_media_id=_upload(media, user, "kyc_selfie"),
        back_media_id=_upload(media, user, "kyc_id_back"),
    )


def _consented(_user_id: uuid.UUID, _purpose: str) -> bool:
    return True


# ================================================================ unit tests
def test_kyc_needs_the_kyc_processing_consent_first() -> None:
    media, uow, me = _media(), InMemoryTrustUoW(), uuid.uuid4()
    asked: list[str] = []

    def no_consent(_user_id: uuid.UUID, purpose: str) -> bool:
        asked.append(purpose)
        return False

    with pytest.raises(KycConsentRequired) as exc:
        SubmitKyc(uow, Clock(), media, no_consent)(_kyc_cmd(media, me))
    assert asked == ["kyc_processing"] and exc.value.http_status == 422
    assert uow.kyc.open_for_user(me) is None  # nothing was stored


def test_kyc_rejects_someone_elses_photo() -> None:
    media, me, stranger = _media(), uuid.uuid4(), uuid.uuid4()
    cmd = replace(_kyc_cmd(media, me), selfie_media_id=_upload(media, stranger, "kyc_selfie"))
    with pytest.raises(KycMediaInvalid, match="selfie: file not found"):
        SubmitKyc(InMemoryTrustUoW(), Clock(), media, _consented)(cmd)


def test_kyc_rejects_photo_in_wrong_slot_and_unknown_ids() -> None:
    media, me = _media(), uuid.uuid4()
    swapped = replace(_kyc_cmd(media, me), front_media_id=_upload(media, me, "avatar"))
    with pytest.raises(KycMediaInvalid, match="expected a kyc_id_front"):
        SubmitKyc(InMemoryTrustUoW(), Clock(), media, _consented)(swapped)
    unknown = replace(_kyc_cmd(media, me), back_media_id=uuid.uuid4())
    with pytest.raises(KycMediaInvalid, match="back: file not found"):
        SubmitKyc(InMemoryTrustUoW(), Clock(), media, _consented)(unknown)


def test_kyc_refuses_an_upload_that_never_finished() -> None:
    media, me = _media(), uuid.uuid4()
    half = media.signed_upload_url(me, "kyc_selfie", "image/jpeg", 50_000).media_id
    cmd = replace(_kyc_cmd(media, me), selfie_media_id=half)
    with pytest.raises(KycMediaInvalid, match="did not finish"):
        SubmitKyc(InMemoryTrustUoW(), Clock(), media, _consented)(cmd)


def test_a_verified_person_cannot_submit_again_and_staff_can_take_it_back() -> None:
    media, uow, me, reviewer = _media(), InMemoryTrustUoW(), uuid.uuid4(), uuid.uuid4()
    submit = SubmitKyc(uow, Clock(), media, _consented)
    first = submit(_kyc_cmd(media, me))
    take_back = RevokeKycCmd(first.id, reviewer, RejectReason.TAMPERED, "edited photo")
    with pytest.raises(Conflict, match="only an approved"):
        RevokeKyc(uow, Clock())(take_back)
    DecideKyc(uow, Clock())(DecideKycCmd(first.id, reviewer, approve=True))
    with pytest.raises(KycAlreadyVerified):
        submit(_kyc_cmd(media, me))
    with pytest.raises(Conflict, match="own KYC"):
        RevokeKyc(uow, Clock())(replace(take_back, reviewer_id=me))

    gone = RevokeKyc(uow, Clock())(take_back)
    assert (gone.status, gone.reject_reason) == (KycStatus.REJECTED, RejectReason.TAMPERED)
    assert uow.outbox.events[-1].payload["outcome"] == "rejected"  # the badge follows this
    assert uow.audit.entries[-1].action == "kyc.revoke"
    submit(_kyc_cmd(media, me))  # and they can verify again


def test_the_name_is_locked_while_verified() -> None:
    user = UserAccount(uuid.uuid4(), b"h", b"e", "Rita Rao")
    user.update_profile(set(), display_name="Rita R Rao")
    user.apply_kyc_decision("approved")
    user.update_profile(set(), display_name="rita  r RAO", bio="hi")  # case and spaces only
    with pytest.raises(NameLocked):
        user.update_profile(set(), display_name="Someone Else")
    user.apply_kyc_decision("rejected")
    user.update_profile(set(), display_name="Someone Else")


def test_one_open_kyc_per_user_and_decision_is_final() -> None:
    media, uow, user, reviewer = _media(), InMemoryTrustUoW(), uuid.uuid4(), uuid.uuid4()
    sub = SubmitKyc(uow, Clock(), media, _consented)(_kyc_cmd(media, user))
    with pytest.raises(Conflict, match="already in review"):
        SubmitKyc(uow, Clock(), media, _consented)(_kyc_cmd(media, user))
    DecideKyc(uow, Clock())(DecideKycCmd(sub.id, reviewer, approve=True))
    with pytest.raises(Conflict, match="already decided"):
        DecideKyc(uow, Clock())(DecideKycCmd(sub.id, reviewer, approve=True))
    assert [e.action for e in uow.audit.entries] == ["kyc.approve"]


def test_rejection_needs_reason_and_reviewer_cannot_decide_own_kyc() -> None:
    media, uow, user = _media(), InMemoryTrustUoW(), uuid.uuid4()
    sub = SubmitKyc(uow, Clock(), media, _consented)(_kyc_cmd(media, user))
    with pytest.raises(DomainError, match="reason"):
        DecideKyc(uow, Clock())(DecideKycCmd(sub.id, uuid.uuid4(), approve=False))
    with pytest.raises(Conflict, match="own KYC"):
        DecideKyc(uow, Clock())(DecideKycCmd(sub.id, user, approve=True))
    rejected = DecideKyc(uow, Clock())(
        DecideKycCmd(sub.id, uuid.uuid4(), approve=False, reject_reason=RejectReason.BLURRY)
    )
    assert rejected.reject_reason is RejectReason.BLURRY


def test_viewing_a_submission_is_audited_as_pii_view() -> None:
    media, uow = _media(), InMemoryTrustUoW()
    sub = SubmitKyc(uow, Clock(), media, _consented)(_kyc_cmd(media, uuid.uuid4()))
    reviewer = uuid.uuid4()
    ViewKycSubmission(uow)(sub.id, reviewer, "203.0.113.9")
    (entry,) = uow.audit.entries
    assert (entry.action, entry.actor_id, entry.ip) == ("pii.view", reviewer, "203.0.113.9")


def test_kyc_status_is_none_before_any_submission() -> None:
    uow = InMemoryTrustUoW()
    gateway = InProcessTrustGateway(uow.kyc, uow.police, Clock())
    assert gateway.kyc_status(uuid.uuid4()) == "none"  # was wrongly 'in_review'


def test_police_check_lifecycle_and_clearance_expiry() -> None:
    media, uow, user, reviewer = _media(), InMemoryTrustUoW(), uuid.uuid4(), uuid.uuid4()
    cert = _upload(media, user, "police_certificate")
    check = RequestPoliceCheck(uow, Clock(), media)(user, cert)
    with pytest.raises(Conflict, match="already open"):
        RequestPoliceCheck(uow, Clock(), media)(user)
    with pytest.raises(DomainError, match="valid_until"):
        DecidePoliceCheck(uow, Clock())(DecidePoliceCheckCmd(check.id, reviewer, clear=True))
    DecidePoliceCheck(uow, Clock())(
        DecidePoliceCheckCmd(check.id, reviewer, clear=True, valid_until=date(2027, 12, 31))
    )
    gateway = InProcessTrustGateway(uow.kyc, uow.police, Clock())
    assert gateway.has_police_clearance(user) is True

    class Later:
        def now(self) -> datetime:
            return datetime(2028, 1, 1, tzinfo=UTC)

    assert InProcessTrustGateway(uow.kyc, uow.police, Later()).has_police_clearance(user) is False


def test_role_toggle_keeps_staff_roles() -> None:
    user = UserAccount(uuid.uuid4(), b"h", b"e", "Rita Reviewer")
    user.roles = {UserRole.FREELANCER, UserRole.CLIENT, UserRole.REVIEWER}
    user.set_roles({UserRole.FREELANCER})
    assert user.roles == {UserRole.FREELANCER, UserRole.REVIEWER}  # reviewer survives


# ================================================================ end-to-end (real Postgres)
def _dsn() -> str:
    return get_settings().database_url.replace("postgresql+asyncpg://", "postgresql://")


def _sql(query: str, *args: object) -> Any:
    import asyncpg

    async def run() -> Any:
        conn = await asyncpg.connect(_dsn(), timeout=15)
        try:
            return await conn.fetch(query, *args)
        finally:
            await conn.close()

    return asyncio.run(run())


def _db_has_schema() -> bool:
    try:
        return bool(_sql("select to_regclass('trust.kyc_submissions') is not null as ok")[0]["ok"])
    except Exception:
        return False


needs_db = pytest.mark.skipif(not _db_has_schema(), reason="no Postgres with the Gigssy schema")


def _client() -> Any:
    from fastapi.testclient import TestClient

    from gigssy.main import create_app

    return TestClient(create_app(replace(get_settings(), app_env="test")))


def _login(client: Any, phone: str, name: str) -> dict[str, Any]:
    client.post("/v1/auth/otp/request", json={"phone_e164": phone})
    _, code = client.app.state.identity.sender.sent[-1]
    body: dict[str, Any] = client.post(
        "/v1/auth/otp/verify", json={"phone_e164": phone, "code": code, "display_name": name}
    ).json()
    accept_terms(client, body)
    body["auth"] = {"Authorization": f"Bearer {body['access_token']}"}
    return body


def _phone() -> str:
    return f"+9196{random.randint(0, 99_999_999):08d}"


def _kyc_user(client: Any, name: str) -> dict[str, Any]:
    """A signed-in user who ticked the KYC consent box (what the app sends first)."""
    user = _login(client, _phone(), name)
    r = client.post(
        "/v1/me/consents",
        json={"purpose": "kyc_processing", "version": "2026-12"},
        headers=user["auth"],
    )
    assert r.status_code == 201, r.text
    return user


def _upload_http(client: Any, auth: dict[str, str], purpose: str) -> str:
    resp = client.post(
        "/v1/media/upload-url",
        json={"purpose": purpose, "content_type": "image/jpeg", "size_bytes": 120_000},
        headers=auth,
    )
    assert resp.status_code == 201, resp.text
    assert "supabase.co" not in resp.json()["upload_url"]  # doc 1: never a vendor domain
    media_id: str = resp.json()["media_id"]
    done = client.post(f"/v1/media/{media_id}/complete", headers=auth)
    assert done.status_code < 300, done.text
    return media_id


def _make_reviewer(client: Any) -> dict[str, Any]:
    phone = _phone()
    first = _login(client, phone, "Rita Reviewer")
    _sql(
        "insert into identity.user_roles (user_id, role) values ($1, 'reviewer')",
        uuid.UUID(first["user_id"]),
    )
    return _login(client, phone, "Rita Reviewer")  # new token now carries the reviewer role


def _relay(client: Any) -> None:
    client.app.state.container.relay.drain()  # what the worker does every second


@needs_db
def test_full_kyc_journey_badge_goes_in_review_then_verified() -> None:
    with _client() as client:
        user = _kyc_user(client, "Kavya Client")
        front = _upload_http(client, user["auth"], "kyc_id_front")
        back = _upload_http(client, user["auth"], "kyc_id_back")
        selfie = _upload_http(client, user["auth"], "kyc_selfie")

        submit = client.post(
            "/v1/kyc/submissions",
            json={
                "id_type": "driving_licence",
                "id_last4": "4321",
                "front_media_id": front,
                "back_media_id": back,
                "selfie_media_id": selfie,
            },
            headers=user["auth"],
        )
        assert submit.status_code == 201, submit.text
        submission_id = submit.json()["submission_id"]
        assert client.get("/v1/kyc/status", headers=user["auth"]).json()["status"] == "in_review"

        _relay(client)  # KycSubmitted -> Identity badge
        assert client.get("/v1/me", headers=user["auth"]).json()["kyc_status"] == "in_review"

        # A normal user cannot see the reviewer queue.
        assert client.get("/admin/v1/kyc/queue", headers=user["auth"]).status_code == 403

        reviewer = _make_reviewer(client)
        queue = client.get("/admin/v1/kyc/queue?limit=200", headers=reviewer["auth"]).json()
        item = next(i for i in queue["items"] if i["submission_id"] == submission_id)
        assert item["display_name"] == "Kavya Client"

        detail = client.get(f"/admin/v1/kyc/{submission_id}", headers=reviewer["auth"]).json()
        assert set(detail["image_urls"]) == {"front", "back", "selfie"}
        assert detail["urls_expire_in_seconds"] == 60 and detail["id_last4"] == "4321"

        decision = client.post(
            f"/admin/v1/kyc/{submission_id}/decision",
            json={"approve": True},
            headers=reviewer["auth"],
        )
        assert decision.status_code == 200 and decision.json()["status"] == "approved"

        # It moves from the queue to the Approved list, with who decided it and no ID digits.
        decided = "/admin/v1/kyc/decided"
        done = client.get(f"{decided}?status=approved&limit=1", headers=reviewer["auth"]).json()
        assert [d["submission_id"] for d in done] == [submission_id]  # newest decision first
        assert done[0]["display_name"] == "Kavya Client"
        assert done[0]["reviewer_id"] == reviewer["user_id"] and done[0]["decided_by"] == "staff"
        assert "id_last4" not in done[0] and "image_urls" not in done[0]
        nxt = client.get(f"{decided}?limit=1&offset=1", headers=reviewer["auth"]).json()
        assert submission_id not in [d["submission_id"] for d in nxt]
        no = client.get(f"{decided}?status=rejected&limit=200", headers=reviewer["auth"]).json()
        assert submission_id not in [d["submission_id"] for d in no]
        assert client.get(decided, headers=user["auth"]).status_code == 403
        bad = client.get(f"{decided}?status=pending", headers=reviewer["auth"])
        assert bad.status_code == 422

        _relay(client)  # KycDecided -> Identity badge
        me = client.get("/v1/me", headers=user["auth"]).json()
        assert me["kyc_status"] == "verified"
        assert (
            client.get(f"/v1/users/{user['user_id']}/public", headers=user["auth"]).json()[
                "id_verified"
            ]
            is True
        )
        # ... and the person is told (F1): one inbox item, sent once even if relayed again
        _relay(client)
        items = client.get("/v1/inbox", headers=user["auth"]).json()["items"]
        kyc = [i for i in items if i["type"] == "kyc_decided"]
        assert [i["title"] for i in kyc] == ["You're verified"]

    audit = _sql(
        "select action, actor_id from ops.audit_log where entity_id = $1 order by id",
        uuid.UUID(submission_id),
    )
    assert [r["action"] for r in audit] == ["pii.view", "kyc.approve"]
    assert all(str(r["actor_id"]) == reviewer["user_id"] for r in audit)


@needs_db
def test_rejection_with_reason_reaches_the_user() -> None:
    with _client() as client:
        user = _kyc_user(client, "Arun Freelancer")
        sub = client.post(
            "/v1/kyc/submissions",
            json={
                "id_type": "pan",
                "id_last4": "AB12",
                "front_media_id": _upload_http(client, user["auth"], "kyc_id_front"),
                "selfie_media_id": _upload_http(client, user["auth"], "kyc_selfie"),
            },
            headers=user["auth"],
        ).json()
        reviewer = _make_reviewer(client)
        no_reason = client.post(
            f"/admin/v1/kyc/{sub['submission_id']}/decision",
            json={"approve": False},
            headers=reviewer["auth"],
        )
        assert no_reason.status_code == 422
        client.post(
            f"/admin/v1/kyc/{sub['submission_id']}/decision",
            json={"approve": False, "reject_reason": "blurry"},
            headers=reviewer["auth"],
        )
        _relay(client)
        status = client.get("/v1/kyc/status", headers=user["auth"]).json()
        assert (status["status"], status["reject_reason"]) == ("rejected", "blurry")
        assert client.get("/v1/me", headers=user["auth"]).json()["kyc_status"] == "rejected"
        # The alert says what happened but not why: lock screens are public.
        items = client.get("/v1/inbox", headers=user["auth"]).json()["items"]
        (alert,) = [i for i in items if i["type"] == "kyc_decided"]
        assert alert["title"] == "Verification not accepted"
        assert "blurry" not in (alert["title"] + alert["body"]).lower()
        # After a rejection the user may submit again (one *open* KYC at a time).
        again = client.post(
            "/v1/kyc/submissions",
            json={
                "id_type": "pan",
                "id_last4": "AB12",
                "front_media_id": _upload_http(client, user["auth"], "kyc_id_front"),
                "selfie_media_id": _upload_http(client, user["auth"], "kyc_selfie"),
            },
            headers=user["auth"],
        )
        assert again.status_code == 201


@needs_db
def test_kyc_is_refused_without_consent_and_after_withdrawing_it() -> None:
    with _client() as client:
        user = _login(client, _phone(), "Nandini No-Consent")

        def submit() -> Any:
            return client.post(
                "/v1/kyc/submissions",
                json={
                    "id_type": "pan",
                    "id_last4": "ZX90",
                    "front_media_id": _upload_http(client, user["auth"], "kyc_id_front"),
                    "selfie_media_id": _upload_http(client, user["auth"], "kyc_selfie"),
                },
                headers=user["auth"],
            )

        first = submit()
        assert first.status_code == 422 and first.json()["code"] == "KYC_CONSENT_REQUIRED"
        h = user["auth"]
        client.post(
            "/v1/me/consents", json={"purpose": "kyc_processing", "version": "v1"}, headers=h
        )
        client.delete("/v1/me/consents/kyc_processing", headers=h)
        assert submit().json()["code"] == "KYC_CONSENT_REQUIRED"  # withdrawn = no consent
        assert client.get("/v1/kyc/status", headers=h).json()["status"] == "none"


@needs_db
def test_cannot_submit_kyc_with_another_users_photo() -> None:
    with _client() as client:
        victim = _login(client, _phone(), "Victim User")
        attacker = _kyc_user(client, "Attacker User")
        stolen = _upload_http(client, victim["auth"], "kyc_selfie")
        resp = client.post(
            "/v1/kyc/submissions",
            json={
                "id_type": "pan",
                "id_last4": "ZZ99",
                "front_media_id": _upload_http(client, attacker["auth"], "kyc_id_front"),
                "selfie_media_id": stolen,
            },
            headers=attacker["auth"],
        )
    assert resp.status_code == 422 and resp.json()["code"] == "KYC_MEDIA_INVALID"


@needs_db
def test_police_check_clear_updates_police_badge() -> None:
    with _client() as client:
        user = _login(client, _phone(), "Tuition Teacher")
        cert = _upload_http(client, user["auth"], "police_certificate")
        check = client.post(
            "/v1/police-checks", json={"certificate_media_id": cert}, headers=user["auth"]
        ).json()
        assert check["status"] == "requested"
        reviewer = _make_reviewer(client)
        valid_until = (datetime.now(UTC).date() + timedelta(days=365)).isoformat()
        cleared = client.post(
            f"/admin/v1/police-checks/{check['check_id']}/decision",
            json={"clear": True, "valid_until": valid_until},
            headers=reviewer["auth"],
        )
        assert cleared.status_code == 200 and cleared.json()["status"] == "cleared"
        _relay(client)
        assert client.get("/v1/me", headers=user["auth"]).json()["police_status"] == "cleared"


@needs_db
def test_uploads_and_kyc_require_login() -> None:
    with _client() as client:
        assert client.post("/v1/media/upload-url", json={}).status_code == 401
        assert client.get("/v1/kyc/status").status_code == 401
        assert client.get("/admin/v1/kyc/queue").status_code == 401


@needs_db
@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("get", "/admin/v1/kpis"),
        ("get", "/admin/v1/reports"),
        ("get", "/admin/v1/orders"),
        ("post", "/admin/v1/dead-letters/1/replay"),
        ("post", f"/admin/v1/users/{uuid.uuid4()}/suspend"),
    ],
)
def test_every_admin_endpoint_is_staff_only(method: str, path: str) -> None:
    """These were open to anyone before; the whole /admin/v1 router now needs a staff token."""
    with _client() as client:
        user = _login(client, _phone(), "Not Staff")
        assert getattr(client, method)(path).status_code == 401  # no token
        assert getattr(client, method)(path, headers=user["auth"]).status_code == 403  # not staff
        reviewer = _make_reviewer(client)
        if (method, path) == ("get", "/admin/v1/kpis"):
            assert client.get(path, headers=reviewer["auth"]).status_code == 200
