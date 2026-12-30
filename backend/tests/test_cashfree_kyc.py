"""The Cashfree Secure ID adapter: DigiLocker, then liveness and face match (28 Dec 2026).

No network: Cashfree's HTTP goes through ``httpx.MockTransport``. What must hold:
- a webhook is believed only with a valid signature, and even then the result comes from
  Cashfree's own status call, never from the webhook body;
- it is never approved by a machine, and a reviewer can't approve without all the evidence;
- any Cashfree trouble is VERIFICATION_UNAVAILABLE (the app offers photo KYC);
- the person's polling finishes a check even when no webhook ever comes.
"""

from __future__ import annotations

import base64
import json
import uuid
from dataclasses import replace
from datetime import date
from decimal import Decimal
from typing import Any

import httpx
import pytest

from gigssy.config import InsecureConfiguration, get_settings
from gigssy.modules.media.application.use_cases import InProcessMediaGateway
from gigssy.modules.media.infra.adapters import InMemoryMediaRepository, LocalObjectStore
from gigssy.modules.trust.application.use_cases import (
    DecideKyc,
    DecideKycCmd,
    FindSameIdentity,
    HandleKycWebhook,
    RefreshHostedKyc,
)
from gigssy.modules.trust.domain.models import (
    CheckStatus,
    CheckType,
    EndReason,
    IdType,
    InvalidProviderSignature,
    KycDuplicateIdentity,
    KycEvidenceMissing,
    KycStatus,
    KycSubmission,
    ProviderReportNotFinal,
    RejectReason,
    VerificationUnavailable,
)
from gigssy.modules.trust.infra.adapters import InMemoryTrustUoW
from gigssy.modules.trust.infra.kyc_providers import (
    CASHFREE_SIGNATURE_HEADER,
    CASHFREE_TIMESTAMP_HEADER,
    CashfreeKycConfig,
    CashfreeKycProvider,
    build_kyc_provider,
    cashfree_signature,
    result_from_digilocker_status,
)
from tests.test_hosted_kyc import Clock, _start

CLIENT_SECRET = "cf_test_client_secret_0123456789"
SELFIE = b"\xff\xd8\xff-selfie"
ID_PHOTO = b"\xff\xd8\xff-id-photo"
RETURN_URL = "https://api.example/v1/kyc/return"
CONFIG = CashfreeKycConfig(client_id="cf_client", client_secret=CLIENT_SECRET, identity_pepper="p")


class FakeCashfree:
    """Records requests; answers the DigiLocker create and status calls."""

    def __init__(self, status: str = "AUTHENTICATED") -> None:
        self.status = status
        self.requests: list[httpx.Request] = []
        self.fail_with: int | None = None
        self.consent: Any = ["AADHAAR"]
        self.eaadhaar = "Y"
        self.document: dict[str, Any] = {
            "status": "SUCCESS",
            "uid": "xxxxxxxx5647",
            "name": "Asha  Rao",
            "dob": "02-02-1995",
            "gender": "F",
            "photo_link": base64.b64encode(ID_PHOTO).decode(),
            "split_address": {"house": "12 Secret Street"},
        }
        self.live: dict[str, Any] = {"status": "SUCCESS", "liveness": True, "liveness_score": 0.98}
        self.face: dict[str, Any] = {"status": "SUCCESS", "face_match_score": 0.91}
        self.refuse: dict[str, tuple[int, str]] = {}  # path ending -> (status, code)

    def paths(self) -> list[str]:
        return [r.url.path.removeprefix("/verification") for r in self.requests]

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if self.fail_with:
            return httpx.Response(self.fail_with, json={"code": "ip_validation_failed"})
        for ending, (status, code) in self.refuse.items():
            if request.url.path.endswith(ending):
                return httpx.Response(status, json={"code": code})
        if request.url.path.endswith("/face-liveness"):
            return httpx.Response(200, json=self.live)
        if request.url.path.endswith("/face-match"):
            return httpx.Response(200, json=self.face)
        if request.url.path.endswith("/document/AADHAAR"):
            return httpx.Response(200, json=self.document)
        if request.method == "POST":
            body = json.loads(request.content)
            return httpx.Response(
                200,
                json={
                    "verification_id": body["verification_id"],
                    "reference_id": 1234,
                    "url": "https://verification-sandbox.cashfree.com/digilocker/abc",
                    "status": "PENDING",
                },
            )
        return httpx.Response(
            200,
            json={
                "status": self.status,
                "reference_id": 1234,
                "document_consent": self.consent,
                "user_details": {"name": "Asha Rao", "eaadhaar": self.eaadhaar},
            },
        )

    def provider(self) -> CashfreeKycProvider:
        return CashfreeKycProvider(
            CONFIG,
            http=httpx.Client(transport=httpx.MockTransport(self.handler)),
            today=lambda: date(2026, 12, 28),
        )


def _signed(body: dict[str, Any], secret: str = CLIENT_SECRET) -> tuple[bytes, dict[str, str]]:
    raw = json.dumps(body).encode()
    ts = "1734500000000"
    return raw, {
        CASHFREE_TIMESTAMP_HEADER: ts,
        CASHFREE_SIGNATURE_HEADER: cashfree_signature(secret, ts, raw),
    }


def _files() -> InProcessMediaGateway:
    return InProcessMediaGateway(InMemoryMediaRepository(), LocalObjectStore())


FILES = _files()


def _started(
    fake: FakeCashfree, uow: InMemoryTrustUoW | None = None
) -> tuple[InMemoryTrustUoW, CashfreeKycProvider, str, uuid.UUID]:
    uow = uow or InMemoryTrustUoW()
    provider = fake.provider()
    user = uuid.uuid4()
    started = _start(uow, provider, files=FILES)(user)
    selfie = FILES.repo.get(started.submission.selfie_media_id)  # type: ignore[arg-type]
    FILES.store.write(selfie.bucket.value, selfie.object_key, SELFIE, "image/jpeg")
    assert started.submission.provider_ref is not None
    return uow, provider, started.submission.provider_ref, user


def _finish(fake: FakeCashfree, uow: InMemoryTrustUoW | None = None) -> KycSubmission:
    """The whole check, as the app's status poll does it."""
    uow, provider, ref, user = _started(fake, uow)
    RefreshHostedKyc(uow, Clock(), provider, FILES)(user)
    return uow.kyc.by_provider_ref("cashfree", ref)


def _approve(uow: InMemoryTrustUoW, sub: KycSubmission) -> KycSubmission:
    return DecideKyc(uow, Clock())(DecideKycCmd(sub.id, uuid.uuid4(), approve=True))


# ================================================================ the adapter
def test_start_asks_for_a_digilocker_link_with_our_id_and_return_url() -> None:
    fake = FakeCashfree()
    uow, _, ref, _ = _started(fake)
    [req] = fake.requests
    assert (req.method, str(req.url)) == (
        "POST",
        "https://sandbox.cashfree.com/verification/digilocker",
    )
    assert req.headers["x-client-id"] == "cf_client"
    assert req.headers["x-client-secret"] == CLIENT_SECRET
    assert req.headers["x-api-version"] == "2024-12-01"
    assert json.loads(req.content) == {
        "verification_id": ref,
        "document_requested": ["AADHAAR"],
        "redirect_url": RETURN_URL,
        "user_flow": "signup",
    }
    sub = uow.kyc.by_provider_ref("cashfree", ref)
    assert (sub.status, str(sub.id)) == (KycStatus.PENDING, ref)


@pytest.mark.parametrize("status_code", [403, 500])
def test_any_cashfree_error_is_verification_unavailable(status_code: int) -> None:
    fake = FakeCashfree()
    fake.fail_with = status_code
    with pytest.raises(VerificationUnavailable):
        fake.provider().create_session(uuid.uuid4(), uuid.uuid4(), RETURN_URL)


@pytest.mark.parametrize(
    "url",
    [
        "",
        "gigssy://kyc/done",
        "http://192.168.1.5:8000/v1/kyc/return",
        "https://api.example",  # only the address: found in a real .env, 28 Dec 2026
        "https://api.example/kyc/return",
        "https:///v1/kyc/return",
    ],
)
def test_a_return_address_cashfree_refuses_is_never_sent(url: str) -> None:
    fake = FakeCashfree()
    with pytest.raises(VerificationUnavailable):
        fake.provider().create_session(uuid.uuid4(), uuid.uuid4(), url)
    assert fake.requests == []


def test_a_network_failure_or_a_link_that_is_not_https_is_unavailable() -> None:
    def down(_r: httpx.Request) -> httpx.Response:
        raise httpx.ConnectTimeout("slow")

    p = CashfreeKycProvider(CONFIG, http=httpx.Client(transport=httpx.MockTransport(down)))
    with pytest.raises(VerificationUnavailable):
        p.create_session(uuid.uuid4(), uuid.uuid4(), RETURN_URL)

    def plain(_r: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"url": "http://not-secure.example"})

    p = CashfreeKycProvider(CONFIG, http=httpx.Client(transport=httpx.MockTransport(plain)))
    with pytest.raises(VerificationUnavailable):
        p.create_session(uuid.uuid4(), uuid.uuid4(), RETURN_URL)


def test_digilocker_status_mapping() -> None:
    shared = {"status": "AUTHENTICATED", "document_consent": ["AADHAAR"]}
    ok = result_from_digilocker_status("r", shared)
    assert ok.finished and ok.staff_only and ok.id_type is IdType.AADHAAR
    assert [(c.check_type, c.status) for c in ok.checks] == [
        (CheckType.DIGILOCKER, CheckStatus.PASSED)
    ]
    # Logged in, but no Aadhaar was shared: the docs show exactly this answer.
    for bad in (
        {"status": "AUTHENTICATED", "document_consent": None},
        {"status": "AUTHENTICATED", "document_consent": ["PAN"]},
        {**shared, "user_details": {"eaadhaar": "N"}},
    ):
        assert result_from_digilocker_status("r", bad).checks[0].status is CheckStatus.FAILED
    for gave_up in ("EXPIRED", "CONSENT_DENIED"):
        assert not result_from_digilocker_status("r", {"status": gave_up}).finished
    for not_yet in ("PENDING", "", "SOMETHING_NEW"):
        with pytest.raises(ProviderReportNotFinal):
            result_from_digilocker_status("r", {"status": not_yet})


# ================================================================ the evidence
def test_a_full_check_gives_the_reviewer_the_name_both_photos_and_three_results() -> None:
    fake, uow = FakeCashfree(), InMemoryTrustUoW()
    sub = _finish(fake, uow)
    assert fake.paths() == [
        "/digilocker",
        "/digilocker",
        "/digilocker/document/AADHAAR",
        "/face-liveness",
        "/face-match",
    ]
    assert sub.status is KycStatus.IN_REVIEW  # never approved by a machine
    assert (sub.verified_name, sub.adult, sub.id_last4) == ("Asha Rao", True, "5647")
    assert {c.check_type.value: (c.status.value, c.score) for c in sub.checks} == {
        "digilocker": ("passed", None),
        "liveness": ("passed", Decimal(98)),
        "face_match": ("passed", Decimal(91)),
    }
    assert sub.front_media_id is not None and FILES.read_bytes(sub.front_media_id) == ID_PHOTO
    assert FILES.repo.get(sub.front_media_id).delete_after is not None  # never kept for ever
    match = fake.requests[-1].content
    assert SELFIE in match and ID_PHOTO in match  # the real pictures were compared
    assert "Asha" not in repr(sub) and "Secret Street" not in str(vars(sub))
    assert _approve(uow, sub).status is KycStatus.APPROVED
    event = uow.outbox.events[-1]
    assert str(sub.front_media_id) in event.payload["media_ids"]  # both deleted after 30 days
    assert str(sub.selfie_media_id) in event.payload["media_ids"]


def test_no_shared_aadhaar_is_refused_before_any_paid_check() -> None:
    fake = FakeCashfree()
    fake.consent = None
    sub = _finish(fake)
    assert (sub.status, sub.reject_reason) == (
        KycStatus.REJECTED,
        RejectReason.DOCUMENT_NOT_VERIFIED,
    )
    assert fake.paths() == ["/digilocker", "/digilocker"]


def test_under_18_is_refused_and_their_face_is_not_sent() -> None:
    fake = FakeCashfree()
    fake.document["dob"] = "29-12-2008"  # 18 tomorrow
    sub = _finish(fake)
    assert (sub.status, sub.reject_reason) == (KycStatus.REJECTED, RejectReason.UNDER_AGE)
    assert not any("face" in p for p in fake.paths())
    assert sub.verified_name is None and sub.front_media_id is None  # nothing kept
    fake.document["dob"] = "28-12-2008"  # 18 today
    assert _finish(fake).adult is True


def test_a_face_that_is_not_live_or_not_the_same_is_refused() -> None:
    fake = FakeCashfree()
    fake.live = {"status": "REAL_FACE_NOT_DETECTED", "liveness": False, "liveness_score": 0}
    sub = _finish(fake)
    assert sub.reject_reason is RejectReason.LIVENESS_FAILED
    assert "/face-match" not in fake.paths()  # already refused: no second paid call

    fake = FakeCashfree()
    fake.face = {"status": "SUCCESS", "face_match_score": 0.31}
    assert _finish(fake).reject_reason is RejectReason.MISMATCH_FACE


@pytest.mark.parametrize("missing", ["face_product_off", "no_id_photo", "no_dob"])
def test_a_reviewer_cannot_approve_without_the_evidence(missing: str) -> None:
    fake, uow = FakeCashfree(), InMemoryTrustUoW()
    if missing == "face_product_off":
        fake.refuse["/face-match"] = (403, "product_not_enabled")
    elif missing == "no_id_photo":
        fake.document["photo_link"] = "not a photo"
    else:
        fake.document["dob"] = "unknown"
    sub = _finish(fake, uow)
    assert sub.status is KycStatus.IN_REVIEW
    assert sub.approval_blockers() == ["age" if missing == "no_dob" else "face_match"]
    with pytest.raises(KycEvidenceMissing):
        _approve(uow, sub)


def test_a_busy_face_check_is_asked_again_later() -> None:
    fake = FakeCashfree()
    fake.refuse["/face-liveness"] = (429, "too_many_requests_per_ip")
    uow, provider, ref, user = _started(fake)
    refresh = RefreshHostedKyc(uow, Clock(), provider, FILES)
    refresh(user)
    assert uow.kyc.by_provider_ref("cashfree", ref).status is KycStatus.PENDING
    fake.refuse.clear()
    refresh(user)
    assert uow.kyc.by_provider_ref("cashfree", ref).status is KycStatus.IN_REVIEW


def test_one_aadhaar_verifies_one_account() -> None:
    uow = InMemoryTrustUoW()
    first, second = _finish(FakeCashfree(), uow), _finish(FakeCashfree(), uow)
    assert first.user_id != second.user_id and first.identity_hash == second.identity_hash
    _approve(uow, first)
    assert FindSameIdentity(uow)(second) == first.user_id  # shown to the reviewer
    with pytest.raises(KycDuplicateIdentity):
        _approve(uow, second)
    someone_else = FakeCashfree()
    someone_else.document["uid"] = "xxxxxxxx1111"
    _approve(uow, _finish(someone_else, uow))


def test_a_consent_session_that_ran_out_lets_them_start_again() -> None:
    fake = FakeCashfree()
    fake.refuse["/document/AADHAAR"] = (400, "session_expired")
    sub = _finish(fake)
    assert sub.status is KycStatus.SUPERSEDED and sub.selfie_media_id is not None
    assert sub.end_reason is EndReason.EXPIRED
    assert FILES.repo.get(sub.selfie_media_id).delete_after is not None  # selfie goes too


# ================================================================ webhooks
def test_signed_webhook_takes_the_result_from_the_status_call_and_goes_to_review() -> None:
    fake = FakeCashfree("AUTHENTICATED")
    uow, provider, ref, _ = _started(fake)
    # The body claims something else: only verification_id is read from it.
    body, headers = _signed(
        {"event_type": "X", "data": {"verification_id": ref, "status": "FAILED"}}
    )
    assert HandleKycWebhook(uow, Clock(), provider, FILES)("cashfree", body, headers) == "in_review"
    status_call = fake.requests[1]
    assert (status_call.method, status_call.url.params["verification_id"]) == ("GET", ref)
    sub = uow.kyc.by_provider_ref("cashfree", ref)
    assert sub.status is KycStatus.IN_REVIEW and sub.decided_by is None  # a person decides
    # a repeat delivery changes nothing
    assert HandleKycWebhook(uow, Clock(), provider, FILES)("cashfree", body, headers) == "ignored"


def test_webhook_signature_is_checked_before_anything_else() -> None:
    fake = FakeCashfree()
    uow, provider, ref, _ = _started(fake)
    calls = len(fake.requests)
    body, headers = _signed({"data": {"verification_id": ref}}, secret="someone_elses_secret_123")
    with pytest.raises(InvalidProviderSignature):
        HandleKycWebhook(uow, Clock(), provider, FILES)("cashfree", body, headers)
    with pytest.raises(InvalidProviderSignature):
        HandleKycWebhook(uow, Clock(), provider, FILES)("cashfree", body, {})
    assert len(fake.requests) == calls  # Cashfree was never asked


def test_pending_or_unrelated_webhooks_are_ignored_and_expired_lets_them_retry() -> None:
    fake = FakeCashfree("PENDING")
    uow, provider, ref, _ = _started(fake)
    handle = HandleKycWebhook(uow, Clock(), provider, FILES)
    assert handle("cashfree", *_signed({"data": {"verification_id": ref}})) == "ignored"
    assert (
        handle("cashfree", *_signed({"event_type": "BANK_ACCOUNT_VERIFICATION_SUCCESS"}))
        == "ignored"
    )
    fake.status = "EXPIRED"
    assert handle("cashfree", *_signed({"data": {"verification_id": ref}})) == "superseded"
    assert uow.kyc.by_provider_ref("cashfree", ref).end_reason is EndReason.EXPIRED


def test_saying_no_on_digilocker_is_told_apart_from_a_link_that_ran_out() -> None:
    uow, provider, ref, user = _started(FakeCashfree("CONSENT_DENIED"))
    RefreshHostedKyc(uow, Clock(), provider, FILES)(user)
    assert uow.kyc.by_provider_ref("cashfree", ref).end_reason is EndReason.CANCELLED


# ================================================================ no webhook needed
def test_the_persons_status_poll_finishes_the_check_without_a_webhook() -> None:
    fake = FakeCashfree("PENDING")
    uow, provider, ref, user = _started(fake)
    refresh = RefreshHostedKyc(uow, Clock(), provider, FILES)
    refresh(user)  # still on DigiLocker: nothing changes
    assert uow.kyc.by_provider_ref("cashfree", ref).status is KycStatus.PENDING
    fake.status = "AUTHENTICATED"
    refresh(user)
    assert uow.kyc.by_provider_ref("cashfree", ref).status is KycStatus.IN_REVIEW
    calls = len(fake.requests)
    refresh(user)  # nothing pending any more: Cashfree is not asked again
    assert len(fake.requests) == calls


def test_a_status_poll_survives_cashfree_being_down() -> None:
    fake = FakeCashfree()
    uow, provider, ref, user = _started(fake)
    fake.fail_with = 503
    RefreshHostedKyc(uow, Clock(), provider, FILES)(
        user
    )  # no exception: the app still gets a status
    assert uow.kyc.by_provider_ref("cashfree", ref).status is KycStatus.PENDING
    RefreshHostedKyc(uow, Clock(), None, FILES)(user)  # hosted KYC off: nothing to do


# ================================================================ settings
def test_build_and_server_settings_for_cashfree() -> None:
    from tests.test_safe_settings import _production

    with pytest.raises(ValueError, match="CASHFREE_KYC"):
        build_kyc_provider("cashfree", "")
    with pytest.raises(ValueError, match="CASHFREE_KYC_CLIENT_ID"):
        CashfreeKycProvider(CashfreeKycConfig(client_id="", client_secret="x"))
    assert isinstance(build_kyc_provider("cashfree", "", CONFIG), CashfreeKycProvider)

    prod = replace(
        _production(),
        kyc_provider="cashfree",
        cashfree_kyc_client_id="cf_live_client",
        cashfree_kyc_client_secret=CLIENT_SECRET,
        cashfree_kyc_env="production",
        kyc_return_url=RETURN_URL,
    )
    prod.assert_safe_for_environment()  # no KYC_WEBHOOK_SECRET needed: the client secret signs
    with pytest.raises(InsecureConfiguration, match="CASHFREE_KYC_ENV=production"):
        replace(prod, cashfree_kyc_env="sandbox").assert_safe_for_environment()
    with pytest.raises(InsecureConfiguration, match="CASHFREE_KYC_CLIENT_SECRET"):
        replace(prod, cashfree_kyc_client_secret="short").assert_safe_for_environment()
    with pytest.raises(InsecureConfiguration, match="CASHFREE_KYC_CLIENT_ID"):
        replace(prod, cashfree_kyc_client_id="").assert_safe_for_environment()
    with pytest.raises(InsecureConfiguration, match="KYC_RETURN_URL"):
        replace(prod, kyc_return_url="gigssy://kyc/done").assert_safe_for_environment()
    with pytest.raises(InsecureConfiguration, match="KYC_RETURN_URL"):
        replace(prod, kyc_return_url="https://api.example").assert_safe_for_environment()
    # staging may use the sandbox
    replace(prod, app_env="staging", cashfree_kyc_env="sandbox").assert_safe_for_environment()


def test_cashfree_env_is_read_and_checked(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CASHFREE_KYC_ENV", "Production")
    get_settings.cache_clear()
    try:
        assert get_settings().cashfree_kyc_env == "production"
        monkeypatch.setenv("CASHFREE_KYC_ENV", "live")
        get_settings.cache_clear()
        with pytest.raises(ValueError, match="CASHFREE_KYC_ENV"):
            get_settings()
    finally:
        monkeypatch.delenv("CASHFREE_KYC_ENV")
        get_settings.cache_clear()
