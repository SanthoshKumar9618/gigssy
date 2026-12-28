"""K4 (18 Dec 2026): the Cashfree Secure ID adapter, DigiLocker only.

No network: Cashfree's HTTP goes through ``httpx.MockTransport``. What must hold:
- a webhook is believed only with a valid signature, and even then the result comes from
  Cashfree's own status call, never from the webhook body;
- DigiLocker alone is never approved by a machine: it goes to a reviewer;
- any Cashfree trouble is VERIFICATION_UNAVAILABLE (the app offers photo KYC);
- the person's polling finishes a check even when no webhook ever comes.
"""

from __future__ import annotations

import json
import uuid
from dataclasses import replace
from typing import Any

import httpx
import pytest

from gigssy.config import InsecureConfiguration, get_settings
from gigssy.modules.trust.application.use_cases import HandleKycWebhook, RefreshHostedKyc
from gigssy.modules.trust.domain.models import (
    CheckStatus,
    CheckType,
    IdType,
    InvalidProviderSignature,
    KycStatus,
    ProviderReportNotFinal,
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
RETURN_URL = "https://api.example/v1/kyc/return"
CONFIG = CashfreeKycConfig(client_id="cf_client", client_secret=CLIENT_SECRET)


class FakeCashfree:
    """Records requests; answers the DigiLocker create and status calls."""

    def __init__(self, status: str = "AUTHENTICATED") -> None:
        self.status = status
        self.requests: list[httpx.Request] = []
        self.fail_with: int | None = None

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if self.fail_with:
            return httpx.Response(self.fail_with, json={"code": "ip_validation_failed"})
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
        return httpx.Response(200, json={"status": self.status, "reference_id": 1234})

    def provider(self) -> CashfreeKycProvider:
        return CashfreeKycProvider(
            CONFIG, http=httpx.Client(transport=httpx.MockTransport(self.handler))
        )


def _signed(body: dict[str, Any], secret: str = CLIENT_SECRET) -> tuple[bytes, dict[str, str]]:
    raw = json.dumps(body).encode()
    ts = "1734500000000"
    return raw, {
        CASHFREE_TIMESTAMP_HEADER: ts,
        CASHFREE_SIGNATURE_HEADER: cashfree_signature(secret, ts, raw),
    }


def _started(fake: FakeCashfree) -> tuple[InMemoryTrustUoW, CashfreeKycProvider, str, uuid.UUID]:
    uow = InMemoryTrustUoW()
    provider = fake.provider()
    user = uuid.uuid4()
    started = _start(uow, provider)(user)  # type: ignore[arg-type]
    assert started.submission.provider_ref is not None
    return uow, provider, started.submission.provider_ref, user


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


@pytest.mark.parametrize("url", ["", "gigssy://kyc/done", "http://192.168.1.5:8000/v1/kyc/return"])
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


def test_digilocker_status_mapping_never_approves_on_its_own() -> None:
    shared = result_from_digilocker_status("r", "AUTHENTICATED")
    assert shared.finished and shared.id_type is IdType.AADHAAR and shared.id_last4 is None
    assert [(c.check_type, c.status) for c in shared.checks] == [
        (CheckType.DIGILOCKER, CheckStatus.PASSED)
    ]
    for gave_up in ("EXPIRED", "CONSENT_DENIED"):
        assert not result_from_digilocker_status("r", gave_up).finished
    for not_yet in ("PENDING", "", "SOMETHING_NEW"):
        with pytest.raises(ProviderReportNotFinal):
            result_from_digilocker_status("r", not_yet)


# ================================================================ webhooks
def test_signed_webhook_takes_the_result_from_the_status_call_and_goes_to_review() -> None:
    fake = FakeCashfree("AUTHENTICATED")
    uow, provider, ref, _ = _started(fake)
    # The body claims something else: only verification_id is read from it.
    body, headers = _signed(
        {"event_type": "X", "data": {"verification_id": ref, "status": "FAILED"}}
    )
    assert HandleKycWebhook(uow, Clock(), provider)("cashfree", body, headers) == "in_review"
    status_call = fake.requests[-1]
    assert (status_call.method, status_call.url.params["verification_id"]) == ("GET", ref)
    sub = uow.kyc.by_provider_ref("cashfree", ref)
    assert sub.status is KycStatus.IN_REVIEW and sub.decided_by is None  # a person decides
    # a repeat delivery changes nothing
    assert HandleKycWebhook(uow, Clock(), provider)("cashfree", body, headers) == "duplicate"


def test_webhook_signature_is_checked_before_anything_else() -> None:
    fake = FakeCashfree()
    uow, provider, ref, _ = _started(fake)
    calls = len(fake.requests)
    body, headers = _signed({"data": {"verification_id": ref}}, secret="someone_elses_secret_123")
    with pytest.raises(InvalidProviderSignature):
        HandleKycWebhook(uow, Clock(), provider)("cashfree", body, headers)
    with pytest.raises(InvalidProviderSignature):
        HandleKycWebhook(uow, Clock(), provider)("cashfree", body, {})
    assert len(fake.requests) == calls  # Cashfree was never asked


def test_pending_or_unrelated_webhooks_are_ignored_and_expired_lets_them_retry() -> None:
    fake = FakeCashfree("PENDING")
    uow, provider, ref, _ = _started(fake)
    handle = HandleKycWebhook(uow, Clock(), provider)
    assert handle("cashfree", *_signed({"data": {"verification_id": ref}})) == "ignored"
    assert (
        handle("cashfree", *_signed({"event_type": "BANK_ACCOUNT_VERIFICATION_SUCCESS"}))
        == "ignored"
    )
    fake.status = "EXPIRED"
    assert handle("cashfree", *_signed({"data": {"verification_id": ref}})) == "superseded"


# ================================================================ no webhook needed
def test_the_persons_status_poll_finishes_the_check_without_a_webhook() -> None:
    fake = FakeCashfree("PENDING")
    uow, provider, ref, user = _started(fake)
    refresh = RefreshHostedKyc(uow, Clock(), provider)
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
    RefreshHostedKyc(uow, Clock(), provider)(user)  # no exception: the app still gets a status
    assert uow.kyc.by_provider_ref("cashfree", ref).status is KycStatus.PENDING
    RefreshHostedKyc(uow, Clock(), None)(user)  # hosted KYC off: nothing to do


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
