"""K1 (18 Dec 2026): hosted KYC with DigiLocker, selfie liveness and face match.

Unit tests (no database) for the decision rule, the provider report and the use cases,
then the real journey on the local DB through the mock provider's page:
start -> provider page -> signed webhook -> status -> badge.
"""

from __future__ import annotations

import json
import uuid
from collections.abc import Callable
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any

import pytest

from gigssy.config import InsecureConfiguration, _kyc_app_link, get_settings
from gigssy.modules.media.application.use_cases import InProcessMediaGateway
from gigssy.modules.trust.application.use_cases import (
    DropAbandonedHostedKyc,
    GetMyKycEnding,
    HandleKycWebhook,
    HostedStart,
    StartHostedKyc,
    SubmitKyc,
)
from gigssy.modules.trust.domain.models import (
    CheckStatus,
    CheckType,
    EndReason,
    HostedResult,
    IdType,
    InvalidProviderSignature,
    KycAlreadyVerified,
    KycConsentRequired,
    KycStatus,
    RejectReason,
    VerificationCheck,
    VerificationUnavailable,
    decide_hosted,
    names_match,
)
from gigssy.modules.trust.infra.adapters import InMemoryTrustUoW
from gigssy.modules.trust.infra.kyc_providers import (
    MOCK_SIGNATURE_HEADER,
    MockKycProvider,
    build_kyc_provider,
)
from gigssy.shared.kernel import Conflict, DomainError, NotFound
from tests.test_trust import (
    _client,
    _kyc_cmd,
    _kyc_user,
    _make_reviewer,
    _media,
    _relay,
    _sql,
    _upload,
    _upload_http,
    needs_db,
)

T0 = datetime(2026, 12, 18, 10, 0, tzinfo=UTC)
SECRET = "kyc_test_secret_123456"


class Clock:
    def now(self) -> datetime:
        return T0


def _yes(_u: uuid.UUID, _p: str) -> bool:
    return True


def _no(_u: uuid.UUID, _p: str) -> bool:
    return False


def _check(kind: str, status: str, score: int | None = None) -> VerificationCheck:
    return VerificationCheck(
        CheckType(kind), CheckStatus(status), None if score is None else Decimal(score)
    )


def _result(
    doc: str = "passed",
    live: str = "passed",
    face: str = "passed",
    face_score: int | None = 92,
    id_type: IdType | None = IdType.AADHAAR,
    ref: str = "ref",
) -> HostedResult:
    return HostedResult(
        provider_ref=ref,
        finished=True,
        checks=(
            _check("digilocker", doc),
            _check("liveness", live, 97),
            _check("face_match", face, face_score),
        ),
        id_type=id_type,
        id_last4="4821",
        adult=True,
    )


FILES = _media()


def _start(
    uow: InMemoryTrustUoW,
    provider: Any = None,
    consent: Any = _yes,
    files: InProcessMediaGateway = FILES,
) -> Callable[[uuid.UUID], HostedStart]:
    """Takes a fresh selfie and starts, like the app."""
    start = StartHostedKyc(
        uow,
        Clock(),
        provider or MockKycProvider(SECRET),
        consent,
        "https://api.example/v1/kyc/return",
        files,
    )
    return lambda user: start(user, _upload(files, user, "kyc_selfie"))


def _deliver(uow: InMemoryTrustUoW, provider: MockKycProvider, ref: str, outcome: str) -> str:
    body, headers = provider.webhook_for(ref, outcome)
    return HandleKycWebhook(uow, Clock(), provider, FILES)("mock", body, headers)


# ================================================================ the decision rule
@pytest.mark.parametrize(
    ("result", "status", "reason"),
    [
        (_result(), KycStatus.APPROVED, None),
        (_result(face_score=80), KycStatus.APPROVED, None),  # 80 is a match
        (_result(face_score=79), KycStatus.IN_REVIEW, None),  # just under: a person looks
        (_result(face_score=50), KycStatus.IN_REVIEW, None),
        (_result(face="failed", face_score=49), KycStatus.REJECTED, RejectReason.MISMATCH_FACE),
        (_result(doc="failed"), KycStatus.REJECTED, RejectReason.DOCUMENT_NOT_VERIFIED),
        (_result(live="failed"), KycStatus.REJECTED, RejectReason.LIVENESS_FAILED),
        (_result(face="error", face_score=None), KycStatus.IN_REVIEW, None),
        (_result(face_score=None), KycStatus.IN_REVIEW, None),  # "passed" without a score
        (_result(id_type=None), KycStatus.IN_REVIEW, None),  # which document? a person checks
    ],
)
def test_verified_only_when_document_liveness_and_face_match_all_pass(
    result: HostedResult, status: KycStatus, reason: RejectReason | None
) -> None:
    decision = decide_hosted(result)
    assert (decision.status, decision.reason) == (status, reason)


def test_a_missing_check_is_never_approved() -> None:
    only_two = replace(_result(), checks=_result().checks[:2])  # no face match reported
    assert decide_hosted(only_two).status is KycStatus.IN_REVIEW


def test_check_scores_must_be_0_to_100() -> None:
    with pytest.raises(DomainError):
        VerificationCheck(CheckType.FACE_MATCH, CheckStatus.PASSED, Decimal(101))


def test_under_18_is_refused_and_an_unknown_age_is_never_approved() -> None:
    young = decide_hosted(replace(_result(), adult=False))
    assert (young.status, young.reason) == (KycStatus.REJECTED, RejectReason.UNDER_AGE)
    assert decide_hosted(replace(_result(), adult=None)).status is KycStatus.IN_REVIEW
    assert decide_hosted(replace(_result(), staff_only=True)).status is KycStatus.IN_REVIEW


@pytest.mark.parametrize(
    ("profile", "document", "same"),
    [
        ("Santhosh Kumar", "SANTHOSH KUMAR T", True),
        ("T. Santhosh Kumar", "Santhosh Kumar T", True),
        ("Santhosh Kumar", "Ravi Kumar", False),
        ("S K", "Santhosh Kumar", False),  # initials alone say nothing
        ("X Santhosh", "Santhosh Kumar", False),
    ],
)
def test_names_match(profile: str, document: str, same: bool) -> None:
    assert names_match(profile, document) is same


# ================================================================ use cases (in memory)
def test_an_abandoned_check_is_closed_after_a_day_and_its_selfie_deleted() -> None:
    uow, files = InMemoryTrustUoW(), _media()
    sub = _start(uow, files=files)(uuid.uuid4()).submission

    class Later:
        def __init__(self, hours: int) -> None:
            self.hours = hours

        def now(self) -> datetime:
            return T0 + timedelta(hours=self.hours)

    assert DropAbandonedHostedKyc(uow, Later(23), files)() == 0
    assert DropAbandonedHostedKyc(uow, Later(25), files)() == 1
    assert GetMyKycEnding(uow)(sub.user_id) is EndReason.ABANDONED
    assert sub.status is KycStatus.SUPERSEDED and sub.selfie_media_id is not None
    assert files.repo.get(sub.selfie_media_id).delete_after is not None


def test_start_needs_a_provider_and_the_kyc_consent() -> None:
    uow = InMemoryTrustUoW()
    with pytest.raises(VerificationUnavailable):
        StartHostedKyc(uow, Clock(), None, _yes, "gigssy://kyc/done", FILES)(
            uuid.uuid4(), uuid.uuid4()
        )
    with pytest.raises(KycConsentRequired):
        _start(uow, consent=_no)(uuid.uuid4())
    assert uow.kyc.rows == {}


def test_start_gives_a_pending_link_and_a_second_start_replaces_it() -> None:
    uow, me = InMemoryTrustUoW(), uuid.uuid4()
    first = _start(uow)(me)
    assert first.submission.status is KycStatus.PENDING
    assert first.url == f"/v1/kyc/mock-provider/{first.submission.provider_ref}"
    second = _start(uow)(me)
    assert uow.kyc.rows[first.submission.id].status is KycStatus.SUPERSEDED
    assert uow.kyc.latest_for_user(me) is second.submission
    assert second.submission.provider_ref != first.submission.provider_ref


def test_all_three_passing_approves_automatically_and_is_audited() -> None:
    uow, me, mock = InMemoryTrustUoW(), uuid.uuid4(), MockKycProvider(SECRET)
    ref = _start(uow, mock)(me).submission.provider_ref
    assert ref is not None
    assert _deliver(uow, mock, ref, "verified") == "approved"
    sub = uow.kyc.latest_for_user(me)
    assert sub is not None
    assert (sub.status, sub.decided_by, sub.reviewer_id) == (KycStatus.APPROVED, "auto", None)
    assert (sub.id_type, sub.id_last4) == (IdType.AADHAAR, "4821")  # last 4 only
    assert {c.check_type for c in sub.checks} == set(CheckType)
    [event] = uow.outbox.events
    assert event.type == "KycDecided" and event.payload["outcome"] == "approved"
    assert event.payload["decided_by"] == "auto" and event.payload["media_ids"] == str(
        sub.selfie_media_id
    )
    [audit] = uow.audit.entries
    assert (audit.action, audit.actor_kind, audit.actor_id) == ("kyc.auto_approve", "system", None)


def test_a_repeated_webhook_changes_nothing() -> None:
    uow, me, mock = InMemoryTrustUoW(), uuid.uuid4(), MockKycProvider(SECRET)
    ref = _start(uow, mock)(me).submission.provider_ref
    assert ref is not None
    assert _deliver(uow, mock, ref, "face_mismatch") == "rejected"
    assert _deliver(uow, mock, ref, "verified") == "duplicate"  # can't flip a decision
    sub = uow.kyc.latest_for_user(me)
    assert sub is not None and sub.reject_reason is RejectReason.MISMATCH_FACE
    assert len(uow.outbox.events) == 1


def test_unclear_result_goes_to_the_reviewer_queue_as_in_review() -> None:
    uow, me, mock = InMemoryTrustUoW(), uuid.uuid4(), MockKycProvider(SECRET)
    ref = _start(uow, mock)(me).submission.provider_ref
    assert ref is not None
    assert _deliver(uow, mock, ref, "needs_review") == "in_review"
    assert [s.user_id for s in uow.kyc.review_queue(10)] == [me]
    [event] = uow.outbox.events
    assert event.type == "KycSubmitted"  # badge shows "in review", no decision yet
    assert uow.audit.entries == []


def test_cancelled_on_the_provider_page_lets_the_person_start_again() -> None:
    uow, me, mock = InMemoryTrustUoW(), uuid.uuid4(), MockKycProvider(SECRET)
    ref = _start(uow, mock)(me).submission.provider_ref
    assert ref is not None
    assert _deliver(uow, mock, ref, "cancelled") == "superseded"
    assert uow.kyc.latest_for_user(me) is None  # status reads "none" again
    assert uow.outbox.events == []  # no badge change, no "not accepted" message
    assert GetMyKycEnding(uow)(me) is EndReason.CANCELLED  # but the app can say what happened
    second = _start(uow, mock)(me).submission.provider_ref
    assert GetMyKycEnding(uow)(me) is None  # a new check is running
    assert second is not None and _deliver(uow, mock, second, "expired") == "superseded"
    assert GetMyKycEnding(uow)(me) is EndReason.EXPIRED


def test_a_check_replaced_by_photos_is_not_told_as_an_ending() -> None:
    uow, me, media = InMemoryTrustUoW(), uuid.uuid4(), _media()
    old = _start(uow)(me).submission
    SubmitKyc(uow, Clock(), media, _yes)(_kyc_cmd(media, me))
    assert old.end_reason is EndReason.REPLACED
    assert GetMyKycEnding(uow)(me) is None


def test_bad_signature_wrong_provider_and_unknown_ref() -> None:
    uow, mock = InMemoryTrustUoW(), MockKycProvider(SECRET)
    body, headers = mock.webhook_for("nobody", "verified")
    handle = HandleKycWebhook(uow, Clock(), mock, FILES)
    with pytest.raises(InvalidProviderSignature):
        handle("mock", body, {MOCK_SIGNATURE_HEADER: "0" * 64})
    with pytest.raises(InvalidProviderSignature):
        handle("mock", body.replace(b"passed", b"failed", 1), headers)  # changed after signing
    with pytest.raises(InvalidProviderSignature):  # signed with another secret
        handle("mock", *MockKycProvider("another_secret_123456").webhook_for("x", "verified"))
    with pytest.raises(NotFound):
        handle("cashfree", body, headers)
    assert handle("mock", body, headers) == "unknown"


def test_verified_people_and_open_reviews_cannot_start_again() -> None:
    uow, me, mock = InMemoryTrustUoW(), uuid.uuid4(), MockKycProvider(SECRET)
    ref = _start(uow, mock)(me).submission.provider_ref
    assert ref is not None
    _deliver(uow, mock, ref, "verified")
    with pytest.raises(KycAlreadyVerified):
        _start(uow, mock)(me)

    other, media = uuid.uuid4(), _media()
    SubmitKyc(uow, Clock(), media, _yes)(_kyc_cmd(media, other))  # photo KYC in review
    with pytest.raises(Conflict):
        _start(uow, mock)(other)


def test_photo_kyc_replaces_an_unfinished_provider_link() -> None:
    uow, me, media = InMemoryTrustUoW(), uuid.uuid4(), _media()
    pending = _start(uow)(me).submission
    photo = SubmitKyc(uow, Clock(), media, _yes)(_kyc_cmd(media, me))
    assert pending.status is KycStatus.SUPERSEDED
    assert uow.kyc.latest_for_user(me) is photo


def _no_selfie(_ref: str) -> bytes | None:
    return None


def test_mock_payload_keeps_only_the_outcome_and_last_four() -> None:
    mock = MockKycProvider(SECRET)
    body, headers = mock.webhook_for("r1", "verified")
    data = json.loads(body)
    data["document"]["photo_base64"] = "AAAA"  # whatever else a provider sends is dropped
    raw = json.dumps(data).encode()
    from gigssy.modules.trust.infra.kyc_providers import sign

    result = mock.parse_webhook(raw, {MOCK_SIGNATURE_HEADER: sign(SECRET, raw)}, _no_selfie)
    assert result.id_last4 == "4821" and not hasattr(result, "photo_base64")
    with pytest.raises(DomainError):
        mock.parse_webhook(b"[]", {MOCK_SIGNATURE_HEADER: sign(SECRET, b"[]")}, _no_selfie)


def test_provider_settings() -> None:
    assert build_kyc_provider("none", "") is None
    with pytest.raises(ValueError, match="KYC_WEBHOOK_SECRET"):
        build_kyc_provider("mock", "")
    assert get_settings().kyc_provider == "mock"  # tests run as local/test


def test_servers_refuse_the_mock_provider_and_a_weak_kyc_secret() -> None:
    from tests.test_safe_settings import _production

    prod = _production()
    prod.assert_safe_for_environment()  # "none": photo KYC only, starts fine
    with pytest.raises(InsecureConfiguration, match="KYC_PROVIDER=mock"):
        replace(
            prod, kyc_provider="mock", kyc_webhook_secret="s" * 32
        ).assert_safe_for_environment()
    with pytest.raises(InsecureConfiguration, match="KYC_WEBHOOK_SECRET"):
        replace(prod, kyc_provider="mock", kyc_webhook_secret="short").assert_safe_for_environment()


# ================================================================ the return page
def test_the_return_page_opens_the_app_and_ignores_the_address() -> None:
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from gigssy.modules.trust.api.router import get_trust, router
    from gigssy.modules.trust.infra.wiring import TrustServices

    app = FastAPI()
    app.include_router(router, prefix="/v1")
    services = TrustServices(None, None, None, kyc_app_link="gigssy-staging://kyc/done")  # type: ignore[arg-type]
    app.dependency_overrides[get_trust] = lambda: services
    r = TestClient(app).get("/v1/kyc/return?status=approved&url=https://evil.example")
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/html")
    assert "content='0;url=gigssy-staging://kyc/done'" in r.text  # by itself
    assert "href='gigssy-staging://kyc/done'" in r.text  # or with a tap
    assert "evil" not in r.text and "approved" not in r.text
    assert r.headers["cache-control"] == "no-store"


@pytest.mark.parametrize(
    ("app_env", "raw", "link"),
    [
        ("production", "", "gigssy://kyc/done"),
        ("staging", "", "gigssy-staging://kyc/done"),
        ("local", "", "gigssy-dev://kyc/done"),
        ("local", " exp://192.168.1.5:8081/--/kyc/done ", "exp://192.168.1.5:8081/--/kyc/done"),
    ],
)
def test_the_app_link_follows_the_app_build(app_env: str, raw: str, link: str) -> None:
    assert _kyc_app_link(raw, app_env) == link


@pytest.mark.parametrize("raw", ["https://evil.example", "javascript:alert(1)", "gigssy://a'b"])
def test_the_app_link_must_be_our_app(raw: str) -> None:
    with pytest.raises(ValueError, match="KYC_APP_LINK"):
        _kyc_app_link(raw, "local")


# ================================================================ end-to-end (real Postgres)
def _selfie(client: Any, auth: dict[str, str]) -> dict[str, str]:
    return {"selfie_media_id": _upload_http(client, auth, "kyc_selfie")}


def _start_http(client: Any, auth: dict[str, str]) -> dict[str, Any]:
    r = client.post("/v1/kyc/hosted/start", json=_selfie(client, auth), headers=auth)
    assert r.status_code == 201, r.text
    body: dict[str, Any] = r.json()
    return body


def _finish_on_mock_page(client: Any, verify_url: str, outcome: str) -> str:
    path = verify_url.removeprefix(str(client.base_url))
    page = client.get(path)
    assert page.status_code == 200 and "Not a real check" in page.text
    done = client.post(
        path, content=f"outcome={outcome}",
        headers={"content-type": "application/x-www-form-urlencoded"},
    )  # fmt: skip
    assert done.status_code == 200, done.text
    return str(done.text)


@needs_db
def test_hosted_journey_verified_by_all_three_checks() -> None:
    with _client() as client:
        user = _kyc_user(client, "Meena Freelancer")
        started = _start_http(client, user["auth"])
        assert started["status"] == "pending" and started["provider"] == "mock"
        assert started["verify_url"].startswith(str(client.base_url) + "/v1/kyc/mock-provider/")
        status = client.get("/v1/kyc/status", headers=user["auth"]).json()
        assert (status["status"], status["method"]) == ("pending", "hosted")

        page = _finish_on_mock_page(client, started["verify_url"], "verified")
        assert "approved" in page and "gigssy-dev://kyc/done" in page

        status = client.get("/v1/kyc/status", headers=user["auth"]).json()
        assert (status["status"], status["decided_by"], status["id_type"]) == (
            "approved", "auto", "aadhaar"
        )  # fmt: skip
        assert {c["check_type"]: c["status"] for c in status["checks"]} == {
            "digilocker": "passed", "liveness": "passed", "face_match": "passed"
        }  # fmt: skip
        assert "score" not in status["checks"][0]  # scores are for reviewers only

        _relay(client)  # KycDecided -> Identity badge + inbox
        assert client.get("/v1/me", headers=user["auth"]).json()["kyc_status"] == "verified"
        again = client.post(
            "/v1/kyc/hosted/start", json=_selfie(client, user["auth"]), headers=user["auth"]
        )
        assert again.status_code == 409 and again.json()["code"] == "KYC_ALREADY_VERIFIED"

    sid = uuid.UUID(started["submission_id"])
    rows = _sql(
        "select method, id_last4, decided_by, reviewer_id, front_media_id "
        "from trust.kyc_submissions where id = $1",
        sid,
    )
    assert dict(rows[0]) == {
        "method": "hosted", "id_last4": "4821", "decided_by": "auto",
        "reviewer_id": None, "front_media_id": None,  # the mock sends no document photo
    }  # fmt: skip
    checks = _sql(
        "select check_type, status, score from trust.verification_checks "
        "where submission_id = $1 order by check_type",
        sid,
    )
    assert [(r["check_type"], r["status"]) for r in checks] == [
        ("digilocker", "passed"), ("face_match", "passed"), ("liveness", "passed")
    ]  # fmt: skip
    audit = _sql("select action, actor_kind from ops.audit_log where entity_id = $1", sid)
    assert [(r["action"], r["actor_kind"]) for r in audit] == [("kyc.auto_approve", "system")]


@needs_db
def test_hosted_needs_review_reaches_the_reviewer_who_decides() -> None:
    with _client() as client:
        user = _kyc_user(client, "Ravi Helper")
        started = _start_http(client, user["auth"])
        _finish_on_mock_page(client, started["verify_url"], "needs_review")
        assert client.get("/v1/kyc/status", headers=user["auth"]).json()["status"] == "in_review"
        _relay(client)
        assert client.get("/v1/me", headers=user["auth"]).json()["kyc_status"] == "in_review"

        reviewer = _make_reviewer(client)
        queue = client.get("/admin/v1/kyc/queue?limit=200", headers=reviewer["auth"]).json()
        [item] = [i for i in queue["items"] if i["submission_id"] == started["submission_id"]]
        assert item["method"] == "hosted" and item["id_type"] == "aadhaar"
        detail = client.get(
            f"/admin/v1/kyc/{started['submission_id']}", headers=reviewer["auth"]
        ).json()
        assert set(detail["image_urls"]) == {"selfie"} and len(detail["checks"]) == 3
        assert (detail["verified_name"], detail["adult"]) == ("Test Person", True)
        assert detail["name_matches"] is False and detail["approve_blockers"] == []
        # K3: the reviewer sees each result with its score, in the provider's order
        assert detail["provider"] == "mock" and detail["submitted_at"]
        assert [(c["check_type"], c["status"], c["score"]) for c in detail["checks"]] == [
            ("digilocker", "passed", None),
            ("liveness", "passed", 95.0),
            ("face_match", "passed", 66.0),
        ]  # fmt: skip
        assert {"result_code"} <= set(detail["checks"][0])
        assert detail["face_match_limits"] == {"auto_approve": 80.0, "auto_reject": 50.0}
        # ...but the person's own status never carries scores
        own = client.get("/v1/kyc/status", headers=user["auth"]).json()["checks"]
        assert all(set(c) == {"check_type", "status"} for c in own)

        decided = client.post(
            f"/admin/v1/kyc/{started['submission_id']}/decision",
            json={"approve": True},
            headers=reviewer["auth"],
        )
        assert decided.status_code == 200 and decided.json()["decided_by"] == "staff"
        _relay(client)
        assert client.get("/v1/me", headers=user["auth"]).json()["kyc_status"] == "verified"
        renamed = client.patch("/v1/me", json={"display_name": "New Name"}, headers=user["auth"])
        assert renamed.status_code == 409 and renamed.json()["code"] == "NAME_LOCKED"

        url = f"/admin/v1/kyc/{started['submission_id']}/revoke"
        body = {"reason": "mismatch_face", "note": "someone else in the selfie"}
        assert client.post(url, json=body, headers=user["auth"]).status_code == 403
        assert client.post(url, json=body, headers=reviewer["auth"]).status_code == 200
        assert client.post(url, json=body, headers=reviewer["auth"]).status_code == 409
        _relay(client)
        assert client.get("/v1/me", headers=user["auth"]).json()["kyc_status"] == "rejected"


@needs_db
def test_hosted_failure_shows_the_reason_and_the_person_can_retry() -> None:
    with _client() as client:
        user = _kyc_user(client, "Asha Retry")
        started = _start_http(client, user["auth"])
        _finish_on_mock_page(client, started["verify_url"], "liveness_failed")
        status = client.get("/v1/kyc/status", headers=user["auth"]).json()
        assert (status["status"], status["reject_reason"]) == ("rejected", "liveness_failed")

        retry = _start_http(client, user["auth"])  # "Try again"
        assert retry["submission_id"] != started["submission_id"]
        _finish_on_mock_page(client, retry["verify_url"], "cancelled")
        # gave up on the page: back to the last real result, not "superseded"
        after = client.get("/v1/kyc/status", headers=user["auth"]).json()
        assert (after["status"], after["ended_reason"]) == ("rejected", "cancelled")

        third = _start_http(client, user["auth"])
        running = client.get("/v1/kyc/status", headers=user["auth"]).json()
        assert (running["status"], running["ended_reason"]) == ("pending", None)
        _finish_on_mock_page(client, third["verify_url"], "expired")
        after = client.get("/v1/kyc/status", headers=user["auth"]).json()
        assert after["ended_reason"] == "expired"


@needs_db
def test_hosted_webhook_rejects_a_bad_signature_and_ignores_repeats() -> None:
    with _client() as client:
        user = _kyc_user(client, "Sig Check")
        started = _start_http(client, user["auth"])
        ref = started["verify_url"].rsplit("/", 1)[-1]
        mock = client.app.state.trust.kyc_provider
        body, headers = mock.webhook_for(ref, "verified")

        bad = client.post(
            "/v1/kyc/webhooks/mock", content=body, headers={MOCK_SIGNATURE_HEADER: "f" * 64}
        )
        assert bad.status_code == 400 and bad.json()["code"] == "INVALID_SIGNATURE"
        ok = client.post("/v1/kyc/webhooks/mock", content=body, headers=headers)
        assert ok.json() == {"provider": "mock", "status": "approved"}
        again = client.post("/v1/kyc/webhooks/mock", content=body, headers=headers)
        assert again.json()["status"] == "duplicate"
        assert client.post("/v1/kyc/webhooks/cashfree", content=body).status_code == 404


@needs_db
def test_photo_kyc_still_works_after_an_unfinished_hosted_start() -> None:
    with _client() as client:
        user = _kyc_user(client, "Both Ways")
        _start_http(client, user["auth"])
        sub = client.post(
            "/v1/kyc/submissions",
            json={
                "id_type": "pan",
                "id_last4": "1234",
                "front_media_id": _upload_http(client, user["auth"], "kyc_id_front"),
                "selfie_media_id": _upload_http(client, user["auth"], "kyc_selfie"),
            },
            headers=user["auth"],
        )
        assert sub.status_code == 201, sub.text
        status = client.get("/v1/kyc/status", headers=user["auth"]).json()
        assert (status["status"], status["method"]) == ("in_review", "manual")


@needs_db
def test_hosted_start_needs_login_and_consent() -> None:
    with _client() as client:
        assert client.post("/v1/kyc/hosted/start").status_code == 401
        from tests.test_trust import _login, _phone

        user = _login(client, _phone(), "No Consent")
        r = client.post(
            "/v1/kyc/hosted/start", json=_selfie(client, user["auth"]), headers=user["auth"]
        )
        assert r.status_code == 422 and r.json()["code"] == "KYC_CONSENT_REQUIRED"
