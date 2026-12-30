"""Hosted KYC provider adapters (the mock, and Cashfree: DigiLocker, liveness, face match).

``MockKycProvider`` stands in for the provider's page in local dev and tests. Its page
(``/v1/kyc/mock-provider/{ref}``, served only when ``KYC_PROVIDER=mock``) lets you pick an
outcome; it then sends itself a webhook signed exactly like a real one, so the same
verify-first code path runs. ``assert_safe_for_environment`` refuses the mock on servers.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import logging
import secrets
import uuid
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field, replace
from datetime import UTC, date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any

import httpx

from gigssy.modules.trust.application.use_cases import HostedSession, KycProvider, SelfieLookup
from gigssy.modules.trust.domain.models import (
    FACE_MATCH_AUTO_REJECT,
    CheckStatus,
    CheckType,
    EndReason,
    HostedResult,
    IdType,
    InvalidProviderSignature,
    ProviderReportNotFinal,
    VerificationCheck,
    VerificationUnavailable,
)
from gigssy.shared.kernel import DomainError
from gigssy.shared.links import is_kyc_return_page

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
    "expired": (False, None),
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
            "ended": None if finished else outcome,
            "document": {
                "type": "aadhaar",
                "number_masked": "XXXXXXXX4821",
                "name": "Test Person",
                "adult": True,
            }
            if finished
            else None,
            "checks": [
                {"type": t, "status": st, "score": sc}
                for t, (st, sc) in zip(_MOCK_CHECK_TYPES, checks or (), strict=False)
            ],
        }
        body = json.dumps(payload).encode("utf-8")
        return body, {MOCK_SIGNATURE_HEADER: sign(self._secret, body)}

    def fetch_result(self, provider_ref: str, selfie_of: SelfieLookup) -> HostedResult:
        """The mock page reports by webhook only."""
        raise ProviderReportNotFinal("the mock reports by webhook")

    def parse_webhook(
        self, body: bytes, headers: Mapping[str, str], selfie_of: SelfieLookup
    ) -> HostedResult:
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
        ended=EndReason.EXPIRED if data.get("ended") == "expired" else EndReason.CANCELLED,
        checks=checks,
        id_type=id_type,
        id_last4=masked[-4:].upper() if len(masked) >= 4 else None,
        verified_name=str(doc["name"]) if doc.get("name") else None,
        adult=doc["adult"] if isinstance(doc.get("adult"), bool) else None,
    )


# ---------------------------------------------------------------- Cashfree
#
# From Cashfree's public Secure ID docs (read 18 and 28 Dec 2026):
#   POST {base}/digilocker            -> a DigiLocker link (verification_id, url, status PENDING)
#   GET  {base}/digilocker?verification_id=...  -> PENDING | AUTHENTICATED | EXPIRED
#        | CONSENT_DENIED, plus document_consent and user_details.eaadhaar. AUTHENTICATED alone
#        does NOT mean the Aadhaar was shared: the docs show it with document_consent null.
#   GET  {base}/digilocker/document/AADHAAR     -> name, dob, masked uid, photo (base64)
#   POST {base}/face-liveness (image)           -> status, liveness, liveness_score 0-1
#   POST {base}/face-match (first_image, second_image) -> status, face_match_score 0-1
#   webhooks: x-webhook-signature = base64(HMAC-SHA256(x-webhook-timestamp + raw body, secret))
# There is no hosted page for the face checks, so the app takes the selfie and this adapter
# sends it. Results are ``staff_only``: a person approves, a clear failure is refused at once.

log = logging.getLogger(__name__)

CASHFREE_BASE_URLS = {
    "sandbox": "https://sandbox.cashfree.com/verification",
    "production": "https://api.cashfree.com/verification",
}
CASHFREE_SIGNATURE_HEADER = "x-webhook-signature"
CASHFREE_TIMESTAMP_HEADER = "x-webhook-timestamp"
_CF_SHARED = "AUTHENTICATED"
# Nothing was checked: the person can start again.
_CF_GAVE_UP = {"EXPIRED": EndReason.EXPIRED, "CONSENT_DENIED": EndReason.CANCELLED}
_CF_LINK_OVER = frozenset({"url_expired", "session_expired"})
_AADHAAR = "AADHAAR"
ADULT_YEARS = 18


@dataclass(frozen=True)
class CashfreeKycConfig:
    client_id: str
    client_secret: str
    env: str = "sandbox"  # sandbox | production
    api_version: str = "2024-12-01"  # x-api-version
    timeout_seconds: float = 10.0
    identity_pepper: str = field(default="", repr=False)  # keys the "same person" hash


class _Refused(VerificationUnavailable):
    """Cashfree answered with an error. ``cf_code`` is its code, for our own decisions only."""

    def __init__(self, status: int, cf_code: str) -> None:
        super().__init__("the verification service refused the request")
        self.status = status
        self.cf_code = cf_code

    @property
    def final(self) -> bool:
        """Asking again won't help (bad image, product not enabled, no balance)."""
        return 400 <= self.status < 500 and self.status not in {408, 409, 429}


class CashfreeKycProvider:
    """DigiLocker, face liveness and face match through Cashfree Secure ID.

    From the Aadhaar document Gigssy keeps the name, "18 or older", the last 4 digits, a keyed
    hash and the photo (deleted with the selfie, 30 days after the decision). The address and
    the full date of birth are read and dropped."""

    name = "cashfree"

    def __init__(
        self,
        config: CashfreeKycConfig,
        http: httpx.Client | None = None,
        today: Callable[[], date] = lambda: datetime.now(UTC).date(),
    ) -> None:
        if not (config.client_id and config.client_secret):
            raise ValueError("KYC_PROVIDER=cashfree needs CASHFREE_KYC_CLIENT_ID and _SECRET")
        if config.env not in CASHFREE_BASE_URLS:
            raise ValueError("CASHFREE_KYC_ENV must be sandbox or production")
        if not config.identity_pepper:
            raise ValueError("KYC_PROVIDER=cashfree needs a pepper for the identity hash")
        self._cfg = config
        self._base = CASHFREE_BASE_URLS[config.env]
        self._http = http or httpx.Client(timeout=config.timeout_seconds)
        self._today = today

    def _headers(self) -> dict[str, str]:
        return {
            "x-client-id": self._cfg.client_id,
            "x-client-secret": self._cfg.client_secret,
            "x-api-version": self._cfg.api_version,
        }

    def _call(self, method: str, path: str, **kwargs: Any) -> dict[str, Any]:
        """One request. Any failure is VerificationUnavailable (503): the app offers photo
        KYC, and for a webhook Cashfree retries later. Vendor text never reaches a user."""
        try:
            resp = self._http.request(method, self._base + path, headers=self._headers(), **kwargs)
        except httpx.HTTPError as exc:
            log.warning("cashfree kyc %s %s failed: %s", method, path, type(exc).__name__)
            raise VerificationUnavailable("the verification service did not answer") from exc
        try:
            data = resp.json()
        except ValueError:
            data = None
        if resp.status_code >= 400:
            code = str(data.get("code") or "") if isinstance(data, dict) else ""
            # 403 ip_validation_failed: this server's address is not whitelisted at Cashfree.
            log.warning(
                "cashfree kyc %s %s answered %s %s", method, path, resp.status_code, code[:64]
            )
            raise _Refused(resp.status_code, code[:64])
        if resp.status_code == 202:
            raise ProviderReportNotFinal("the verification service is still working on it")
        if not isinstance(data, dict):
            raise VerificationUnavailable("the verification service sent an unexpected answer")
        return data

    def create_session(
        self, submission_id: uuid.UUID, user_id: uuid.UUID, return_url: str
    ) -> HostedSession:
        if not is_kyc_return_page(return_url):
            # Not https: Cashfree answers 400. Another page: the person never gets back to the app.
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
                "document_requested": [_AADHAAR],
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

    def parse_webhook(
        self, body: bytes, headers: Mapping[str, str], selfie_of: SelfieLookup
    ) -> HostedResult:
        """Signature first. Then only the verification_id is taken from the webhook; the status
        is asked from Cashfree itself, so the result never rests on an event name or payload
        shape the public docs don't fix (and a replayed webhook only repeats that question)."""
        self._verify_signature(body, headers)
        return self.fetch_result(_verification_id(body), selfie_of)

    def fetch_result(self, provider_ref: str, selfie_of: SelfieLookup) -> HostedResult:
        status = self._call("GET", "/digilocker", params={"verification_id": provider_ref})
        result = result_from_digilocker_status(provider_ref, status)
        if not result.finished or result.checks[0].status is not CheckStatus.PASSED:
            return result
        selfie = selfie_of(provider_ref)  # stops here if this check was already recorded
        try:
            doc = self._call(
                "GET",
                f"/digilocker/document/{_AADHAAR}",
                params={"verification_id": provider_ref},
            )
        except _Refused as exc:
            if exc.cf_code in _CF_LINK_OVER:
                return HostedResult(
                    provider_ref=provider_ref, finished=False, ended=EndReason.EXPIRED
                )
            if exc.cf_code == "consent_not_granted":
                return _document_failed(provider_ref, "CONSENT_NOT_GRANTED")
            raise
        if str(doc.get("status", "")).upper() != "SUCCESS":
            return _document_failed(provider_ref, _code(doc.get("status")))
        born = _birth_date(doc.get("dob"))
        adult = None if born is None else _age(born, self._today()) >= ADULT_YEARS
        photo = _photo(doc.get("photo_link"))
        # An under-age person is refused anyway: don't send their face anywhere.
        faces = () if adult is False else self._face_checks(provider_ref, selfie, photo)
        name = " ".join(str(doc.get("name") or "").split())
        last4 = str(doc.get("uid") or "")[-4:]
        last4 = last4 if len(last4) == 4 and last4.isdigit() else ""
        return replace(
            result,
            checks=(*result.checks, *faces),
            id_last4=last4 or None,
            verified_name=name or None,
            adult=adult,
            identity_hash=self._identity_hash(last4, name, born, str(doc.get("gender") or "")),
            photo=photo,
        )

    def _identity_hash(self, last4: str, name: str, born: date | None, gender: str) -> str | None:
        """The same Aadhaar gives the same value on every account. Cashfree sends only the
        last 4 digits, so name, date of birth and gender make it specific. Keyed (HMAC): the
        value alone can't be turned back or guessed without our secret."""
        if not (last4 and name and born):
            return None
        parts = ("aadhaar", last4, name.casefold(), born.isoformat(), gender[:1].upper())
        key = b"kyc-identity:" + self._cfg.identity_pepper.encode("utf-8")
        return hmac.new(key, "|".join(parts).encode("utf-8"), hashlib.sha256).hexdigest()

    def _face_checks(
        self, ref: str, selfie: bytes | None, photo: bytes | None
    ) -> tuple[VerificationCheck, ...]:
        live = self._face_call(
            CheckType.LIVENESS, "/face-liveness", ref, {"image": selfie}, "liveness_score"
        )
        if live.status is CheckStatus.FAILED:
            return (live,)  # refused already: no second paid call
        face = self._face_call(
            CheckType.FACE_MATCH,
            "/face-match",
            ref,
            {"first_image": selfie, "second_image": photo},
            "face_match_score",
        )
        return (live, face)

    def _face_call(
        self,
        kind: CheckType,
        path: str,
        ref: str,
        images: dict[str, bytes | None],
        score_key: str,
    ) -> VerificationCheck:
        """ERROR (never PASSED) for anything not understood: a reviewer can't approve that."""
        files = {}
        for name, data in images.items():
            if data is None:
                return VerificationCheck(kind, CheckStatus.ERROR, None, "IMAGE_MISSING")
            ext = "png" if data.startswith(b"\x89PNG") else "jpeg"
            files[name] = (f"{name}.{ext}", data, f"image/{ext}")
        # Cashfree wants a new verification_id per call (at most 50 characters).
        call_id = f"{ref}-{secrets.token_hex(4)}"
        try:
            data_out = self._call("POST", path, data={"verification_id": call_id}, files=files)
        except _Refused as exc:
            if not exc.final:
                raise  # busy: the next status check asks again
            return VerificationCheck(kind, CheckStatus.ERROR, None, _code(exc.cf_code))
        code = _code(data_out.get("status"))
        score = _percent(data_out.get(score_key))
        if code != "SUCCESS":  # no face, several faces, not a real face
            return VerificationCheck(kind, CheckStatus.FAILED, score, code)
        if kind is CheckType.LIVENESS:
            verdict = data_out.get("liveness")
            passed = verdict is True or str(verdict).upper() == "YES"
        elif score is None:
            return VerificationCheck(kind, CheckStatus.ERROR, None, "SCORE_MISSING")
        else:
            passed = score >= FACE_MATCH_AUTO_REJECT  # 50-80: the reviewer looks closely
        return VerificationCheck(
            kind, CheckStatus.PASSED if passed else CheckStatus.FAILED, score, code
        )


def _code(raw: object) -> str:
    return (str(raw or "").upper() or "UNKNOWN")[:64]


def _percent(raw: object) -> Decimal | None:
    """Cashfree's 0-1 score as 0-100."""
    if isinstance(raw, bool) or not isinstance(raw, int | float | str):
        return None
    try:
        score = Decimal(str(raw)) * 100
    except InvalidOperation:
        return None
    return round(score, 2) if score.is_finite() and 0 <= score <= 100 else None


def _birth_date(raw: object) -> date | None:
    for shape in ("%d-%m-%Y", "%Y-%m-%d", "%d/%m/%Y"):
        try:
            return datetime.strptime(str(raw or ""), shape).date()
        except ValueError:
            continue
    return None


def _age(born: date, today: date) -> int:
    return today.year - born.year - ((today.month, today.day) < (born.month, born.day))


def _photo(raw: object) -> bytes | None:
    """The document's photo: JPEG or PNG bytes, or None."""
    if not isinstance(raw, str):
        return None
    try:
        data = base64.b64decode("".join(raw.rpartition(",")[2].split()), validate=True)
    except (binascii.Error, ValueError):
        return None
    return data if data.startswith((b"\xff\xd8\xff", b"\x89PNG\r\n\x1a\n")) else None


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


def _document_failed(ref: str, code: str) -> HostedResult:
    return HostedResult(
        provider_ref=ref,
        finished=True,
        checks=(VerificationCheck(CheckType.DIGILOCKER, CheckStatus.FAILED, None, code),),
        staff_only=True,
    )


def result_from_digilocker_status(ref: str, data: Mapping[str, Any]) -> HostedResult:
    """Cashfree's status answer -> the DigiLocker check. Passed only when the person logged in
    AND shared an Aadhaar that exists in their DigiLocker."""
    status = str(data.get("status", "")).upper()
    if status in _CF_GAVE_UP:
        return HostedResult(provider_ref=ref, finished=False, ended=_CF_GAVE_UP[status])
    if status != _CF_SHARED:  # PENDING, or something new
        raise ProviderReportNotFinal(f"digilocker status {status or 'missing'}")
    consent = data.get("document_consent")
    if not isinstance(consent, list) or _AADHAAR not in consent:
        return _document_failed(ref, "AADHAAR_NOT_SHARED")
    person = data.get("user_details")
    if isinstance(person, dict) and str(person.get("eaadhaar") or "").upper() == "N":
        return _document_failed(ref, "AADHAAR_NOT_LINKED")
    return HostedResult(
        provider_ref=ref,
        finished=True,
        checks=(VerificationCheck(CheckType.DIGILOCKER, CheckStatus.PASSED, None, status),),
        id_type=IdType.AADHAAR,  # the only document requested
        staff_only=True,
    )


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
