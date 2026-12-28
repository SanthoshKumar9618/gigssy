"""Hosted KYC provider adapters (K1: the mock; K4: Cashfree, DigiLocker only).

``MockKycProvider`` stands in for the provider's page in local dev and tests. Its page
(``/v1/kyc/mock-provider/{ref}``, served only when ``KYC_PROVIDER=mock``) lets you pick an
outcome; it then sends itself a webhook signed exactly like a real one, so the same
verify-first code path runs. ``assert_safe_for_environment`` refuses the mock on servers.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import secrets
import uuid
from collections.abc import Mapping
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from typing import Any

import httpx

from gigssy.modules.trust.application.use_cases import HostedSession, KycProvider
from gigssy.modules.trust.domain.models import (
    CheckStatus,
    CheckType,
    HostedResult,
    IdType,
    InvalidProviderSignature,
    ProviderReportNotFinal,
    VerificationCheck,
    VerificationUnavailable,
)
from gigssy.shared.kernel import DomainError

MOCK_SIGNATURE_HEADER = "x-kyc-signature"

# What the mock page offers: outcome -> (finished, (document, liveness, face match)),
# each check as (status, score). Face 66 sits between the two face thresholds: a reviewer.
_Check = tuple[str, int | None]
MOCK_OUTCOMES: dict[str, tuple[bool, tuple[_Check, _Check, _Check] | None]] = {
    "verified": (True, (("passed", None), ("passed", 98), ("passed", 93))),
    "needs_review": (True, (("passed", None), ("passed", 95), ("passed", 66))),
    "face_mismatch": (True, (("passed", None), ("passed", 97), ("failed", 21))),
    "liveness_failed": (True, (("passed", None), ("failed", 12), ("error", None))),
    "document_failed": (True, (("failed", None), ("passed", 96), ("error", None))),
    "cancelled": (False, None),
}
_MOCK_CHECK_TYPES = ("digilocker", "liveness", "face_match")


def sign(secret: str, body: bytes) -> str:
    return hmac.new(secret.encode("utf-8"), body, hashlib.sha256).hexdigest()


class MockKycProvider:
    name = "mock"

    def __init__(self, webhook_secret: str) -> None:
        if not webhook_secret:
            raise ValueError("the mock KYC provider needs KYC_WEBHOOK_SECRET")
        self._secret = webhook_secret

    def create_session(
        self, submission_id: uuid.UUID, user_id: uuid.UUID, return_url: str
    ) -> HostedSession:
        ref = f"mock_{secrets.token_hex(12)}"  # unguessable: the page has no login
        return HostedSession(provider_ref=ref, url=f"/v1/kyc/mock-provider/{ref}")

    def webhook_for(self, provider_ref: str, outcome: str) -> tuple[bytes, dict[str, str]]:
        """What the mock page sends when you tap an outcome."""
        finished, checks = MOCK_OUTCOMES[outcome]
        payload: dict[str, Any] = {
            "provider_ref": provider_ref,
            "finished": finished,
            "document": {"type": "aadhaar", "number_masked": "XXXXXXXX4821"} if finished else None,
            "checks": [
                {"type": t, "status": st, "score": sc}
                for t, (st, sc) in zip(_MOCK_CHECK_TYPES, checks or (), strict=False)
            ],
        }
        body = json.dumps(payload).encode("utf-8")
        return body, {MOCK_SIGNATURE_HEADER: sign(self._secret, body)}

    def fetch_result(self, provider_ref: str) -> HostedResult:
        """The mock page reports by webhook only."""
        raise ProviderReportNotFinal("the mock reports by webhook")

    def parse_webhook(self, body: bytes, headers: Mapping[str, str]) -> HostedResult:
        got = {k.lower(): v for k, v in headers.items()}.get(MOCK_SIGNATURE_HEADER, "")
        if not hmac.compare_digest(got, sign(self._secret, body)):
            raise InvalidProviderSignature("KYC webhook signature does not match")
        return parse_mock_payload(body)


def parse_mock_payload(body: bytes) -> HostedResult:
    """Only the outcome is read; anything else in the payload is ignored, never stored."""
    try:
        data = json.loads(body)
        ref = str(data["provider_ref"])
        doc = data.get("document") or {}
        id_type = IdType(doc["type"]) if doc.get("type") else None
        masked = str(doc.get("number_masked") or "")
        checks = tuple(
            VerificationCheck(
                CheckType(c["type"]),
                CheckStatus(c["status"]),
                None if c.get("score") is None else Decimal(str(c["score"])),
                c.get("code"),
            )
            for c in data.get("checks", [])
        )
    except (KeyError, TypeError, ValueError, InvalidOperation) as exc:
        raise DomainError("KYC webhook body is not in the expected shape") from exc
    return HostedResult(
        provider_ref=ref,
        finished=bool(data.get("finished")),
        checks=checks,
        id_type=id_type,
        id_last4=masked[-4:].upper() if len(masked) >= 4 else None,
    )


# ---------------------------------------------------------------- Cashfree (K4)
#
# From Cashfree's public Secure ID docs (read 18 Dec 2026, see DEVELOPER_GUIDE 101):
#   POST {base}/digilocker            -> a DigiLocker link (verification_id, url, status PENDING)
#   GET  {base}/digilocker?verification_id=...  -> PENDING | AUTHENTICATED | EXPIRED
#                                                  | CONSENT_DENIED
#   webhooks: x-webhook-signature = base64(HMAC-SHA256(x-webhook-timestamp + raw body, secret))
# Not in the public docs: one hosted page that also does liveness and face match. So this
# adapter reports the DigiLocker check only; decide_hosted then sends every result to a
# reviewer (liveness and face match are missing). Nothing is approved by a machine.

log = logging.getLogger(__name__)

CASHFREE_BASE_URLS = {
    "sandbox": "https://sandbox.cashfree.com/verification",
    "production": "https://api.cashfree.com/verification",
}
CASHFREE_SIGNATURE_HEADER = "x-webhook-signature"
CASHFREE_TIMESTAMP_HEADER = "x-webhook-timestamp"
# Final DigiLocker states. AUTHENTICATED: the person logged in to DigiLocker and shared the
# document. The other two mean nothing was checked: the person can start again.
_CF_SHARED = "AUTHENTICATED"
_CF_GAVE_UP = frozenset({"EXPIRED", "CONSENT_DENIED"})


@dataclass(frozen=True)
class CashfreeKycConfig:
    client_id: str
    client_secret: str
    env: str = "sandbox"  # sandbox | production
    api_version: str = "2024-12-01"  # x-api-version; confirm with Cashfree (docs disagree)
    timeout_seconds: float = 10.0


class CashfreeKycProvider:
    """DigiLocker through Cashfree Secure ID. Gigssy gets only the status, never the
    document: the document endpoint (name, address, Aadhaar number) is never called."""

    name = "cashfree"

    def __init__(self, config: CashfreeKycConfig, http: httpx.Client | None = None) -> None:
        if not (config.client_id and config.client_secret):
            raise ValueError("KYC_PROVIDER=cashfree needs CASHFREE_KYC_CLIENT_ID and _SECRET")
        if config.env not in CASHFREE_BASE_URLS:
            raise ValueError("CASHFREE_KYC_ENV must be sandbox or production")
        self._cfg = config
        self._base = CASHFREE_BASE_URLS[config.env]
        self._http = http or httpx.Client(timeout=config.timeout_seconds)

    def _headers(self) -> dict[str, str]:
        return {
            "x-client-id": self._cfg.client_id,
            "x-client-secret": self._cfg.client_secret,
            "x-api-version": self._cfg.api_version,
            "content-type": "application/json",
        }

    def _call(self, method: str, path: str, **kwargs: Any) -> dict[str, Any]:
        """One request. Any failure is VerificationUnavailable (503): the app offers photo
        KYC, and for a webhook Cashfree retries later. Vendor text never reaches a user."""
        try:
            resp = self._http.request(method, self._base + path, headers=self._headers(), **kwargs)
        except httpx.HTTPError as exc:
            log.warning("cashfree kyc %s %s failed: %s", method, path, type(exc).__name__)
            raise VerificationUnavailable("the verification service did not answer") from exc
        if resp.status_code >= 400:
            # 403 ip_validation_failed: this server's address is not whitelisted at Cashfree.
            log.warning("cashfree kyc %s %s answered %s", method, path, resp.status_code)
            raise VerificationUnavailable("the verification service refused the request")
        try:
            data = resp.json()
        except ValueError as exc:
            raise VerificationUnavailable("the verification service sent no JSON") from exc
        if not isinstance(data, dict):
            raise VerificationUnavailable("the verification service sent an unexpected answer")
        return data

    def create_session(
        self, submission_id: uuid.UUID, user_id: uuid.UUID, return_url: str
    ) -> HostedSession:
        if not return_url.startswith("https://"):
            # Cashfree answers 400 redirect_url_value_invalid; say what to fix instead.
            log.error(
                "KYC_RETURN_URL must be https://<api>/v1/kyc/return for KYC_PROVIDER=cashfree"
            )
            raise VerificationUnavailable("the return page is not set up")
        # verification_id is ours (the submission id): the webhook and the status call name it.
        ref = str(submission_id)
        data = self._call(
            "POST",
            "/digilocker",
            json={
                "verification_id": ref,
                "document_requested": ["AADHAAR"],
                "redirect_url": return_url,
                "user_flow": "signup",
            },
        )
        url = data.get("url")
        if not isinstance(url, str) or not url.startswith("https://"):
            raise VerificationUnavailable("the verification service sent no link")
        return HostedSession(provider_ref=ref, url=url)

    def _verify_signature(self, body: bytes, headers: Mapping[str, str]) -> None:
        lower = {k.lower(): v for k, v in headers.items()}
        timestamp = lower.get(CASHFREE_TIMESTAMP_HEADER, "")
        got = lower.get(CASHFREE_SIGNATURE_HEADER, "")
        if not (timestamp and got):
            raise InvalidProviderSignature("KYC webhook signature is missing")
        if not hmac.compare_digest(
            got, cashfree_signature(self._cfg.client_secret, timestamp, body)
        ):
            raise InvalidProviderSignature("KYC webhook signature does not match")

    def parse_webhook(self, body: bytes, headers: Mapping[str, str]) -> HostedResult:
        """Signature first. Then only the verification_id is taken from the webhook; the status
        is asked from Cashfree itself, so the result never rests on an event name or payload
        shape the public docs don't fix (and a replayed webhook only repeats that question)."""
        self._verify_signature(body, headers)
        return self.fetch_result(_verification_id(body))

    def fetch_result(self, provider_ref: str) -> HostedResult:
        data = self._call("GET", "/digilocker", params={"verification_id": provider_ref})
        return result_from_digilocker_status(provider_ref, str(data.get("status", "")).upper())


def cashfree_signature(secret: str, timestamp: str, body: bytes) -> str:
    mac = hmac.new(secret.encode("utf-8"), timestamp.encode("utf-8") + body, hashlib.sha256)
    return base64.b64encode(mac.digest()).decode("ascii")


def _verification_id(body: bytes) -> str:
    try:
        data = json.loads(body)
    except ValueError as exc:
        raise DomainError("KYC webhook body is not JSON") from exc
    inner = data.get("data") if isinstance(data, dict) else None
    for source in (inner, data):
        if isinstance(source, dict) and isinstance(source.get("verification_id"), str):
            return str(source["verification_id"])
    raise ProviderReportNotFinal("webhook without a verification_id")  # another product's event


def result_from_digilocker_status(ref: str, status: str) -> HostedResult:
    """Cashfree DigiLocker status -> what Gigssy records. Only the DigiLocker check: a
    reviewer decides (decide_hosted wants liveness and face match too)."""
    if status == _CF_SHARED:
        return HostedResult(
            provider_ref=ref,
            finished=True,
            checks=(VerificationCheck(CheckType.DIGILOCKER, CheckStatus.PASSED, None, status),),
            id_type=IdType.AADHAAR,  # the only document requested
        )
    if status in _CF_GAVE_UP:
        return HostedResult(provider_ref=ref, finished=False)
    raise ProviderReportNotFinal(f"digilocker status {status or 'missing'}")  # PENDING, new ones


def build_kyc_provider(
    name: str, webhook_secret: str, cashfree: CashfreeKycConfig | None = None
) -> KycProvider | None:
    """``none``: hosted KYC is off (photo KYC only); the start call answers 503."""
    if name == "mock":
        return MockKycProvider(webhook_secret)
    if name == "cashfree":
        if cashfree is None:
            raise ValueError("KYC_PROVIDER=cashfree needs the CASHFREE_KYC_* settings")
        return CashfreeKycProvider(cashfree)
    return None
