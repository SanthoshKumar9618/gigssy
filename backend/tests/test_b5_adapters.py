"""B5 vendor adapters, tested offline: media checks + EXIF strip, GCS store, MSG91, FCM.

No network: vendor HTTP goes through ``httpx.MockTransport`` and the GCS client is a fake
with the same shape, so these run in CI without any account.
"""

from __future__ import annotations

import dataclasses
import io
import json
import uuid
from datetime import timedelta
from typing import Any

import httpx
import pytest
from PIL import Image

from gigssy.config import InsecureConfiguration, get_settings
from gigssy.modules.identity.infra.adapters import Msg91OtpSender, SmsUnavailable
from gigssy.modules.media.application.use_cases import CompleteUpload, CreateSignedUploadUrl
from gigssy.modules.media.domain.models import (
    MediaPurpose,
    MediaStatus,
    UploadMissing,
    UploadRejected,
    sniff_content_type,
)
from gigssy.modules.media.infra.adapters import (
    GcsObjectStore,
    InMemoryMediaRepository,
    LocalObjectStore,
    PillowImageSanitizer,
)
from gigssy.modules.notifications.infra.adapters import FcmPushChannel
from gigssy.shared.errors import DomainError
from gigssy.shared.resilience import TransientError

GPS_IFD = 0x8825
ORIENTATION = 0x0112


def _jpeg_with_gps(orientation: int = 1) -> bytes:
    img = Image.new("RGB", (40, 20), "red")
    exif = Image.Exif()
    exif[ORIENTATION] = orientation
    exif[0x010F] = "PhoneMaker"  # camera make
    exif.get_ifd(GPS_IFD).update({1: "N", 2: (12.0, 58.0, 0.0), 3: "E", 4: (77.0, 38.0, 0.0)})
    out = io.BytesIO()
    img.save(out, format="JPEG", exif=exif)
    return out.getvalue()


def _png() -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (4, 4), "blue").save(out, format="PNG")
    return out.getvalue()


# ---------------------------------------------------------------- magic bytes
def test_sniff_content_type_trusts_the_file_header_not_the_name() -> None:
    assert sniff_content_type(_jpeg_with_gps()[:16]) == "image/jpeg"
    assert sniff_content_type(_png()[:16]) == "image/png"
    assert sniff_content_type(b"RIFF\x00\x00\x00\x00WEBPVP8 ") == "image/webp"
    assert sniff_content_type(b"%PDF-1.7\n") == "application/pdf"
    assert sniff_content_type(b"<html><script>") is None
    assert sniff_content_type(b"RIFF\x00\x00\x00\x00WAVEfmt ") is None


# ---------------------------------------------------------------- EXIF strip
def test_sanitizer_removes_gps_and_camera_tags() -> None:
    raw = _jpeg_with_gps()
    assert Image.open(io.BytesIO(raw)).getexif().get_ifd(GPS_IFD)  # GPS really was there

    clean = PillowImageSanitizer().sanitize(raw, "image/jpeg")

    exif = Image.open(io.BytesIO(clean)).getexif()
    assert not exif.get_ifd(GPS_IFD)
    assert 0x010F not in exif
    assert b"PhoneMaker" not in clean


def test_sanitizer_applies_orientation_before_dropping_it() -> None:
    # Orientation 6 = "rotate 90° to display": a 40x20 sensor image is a 20x40 portrait.
    clean = PillowImageSanitizer().sanitize(_jpeg_with_gps(orientation=6), "image/jpeg")
    img = Image.open(io.BytesIO(clean))
    assert img.size == (20, 40)
    assert ORIENTATION not in img.getexif()


def test_sanitizer_rejects_garbage_and_type_mismatch() -> None:
    with pytest.raises(UploadRejected):
        PillowImageSanitizer().sanitize(b"\xff\xd8\xff" + b"0" * 100, "image/jpeg")
    with pytest.raises(UploadRejected):
        PillowImageSanitizer().sanitize(_png(), "image/jpeg")


# ---------------------------------------------------------------- CompleteUpload
def _pending(repo: InMemoryMediaRepository, store: Any, content_type: str, size: int) -> Any:
    owner = uuid.uuid4()
    pdf = content_type == "application/pdf"  # an ID may be a PDF, a selfie may not
    purpose = MediaPurpose.KYC_ID_FRONT if pdf else MediaPurpose.KYC_SELFIE
    dto = CreateSignedUploadUrl(repo, store)(owner, purpose, content_type, size)
    return owner, repo.get(dto.media_id)


def test_complete_upload_cleans_the_photo_in_the_bucket() -> None:
    repo, store = InMemoryMediaRepository(), LocalObjectStore()
    raw = _jpeg_with_gps()
    owner, rec = _pending(repo, store, "image/jpeg", len(raw))
    store.write(rec.bucket.value, rec.object_key, raw, "image/jpeg")

    CompleteUpload(repo, store, PillowImageSanitizer())(rec.id, owner)

    assert repo.get(rec.id).status is MediaStatus.READY
    stored = store.read(rec.bucket.value, rec.object_key)
    assert stored is not None
    assert not Image.open(io.BytesIO(stored)).getexif().get_ifd(GPS_IFD)


def test_complete_upload_rejects_a_disguised_file_and_deletes_it() -> None:
    repo, store = InMemoryMediaRepository(), LocalObjectStore()
    owner, rec = _pending(repo, store, "image/jpeg", 100)
    store.write(rec.bucket.value, rec.object_key, b"<html>evil</html>", "image/jpeg")

    with pytest.raises(UploadRejected):
        CompleteUpload(repo, store, PillowImageSanitizer())(rec.id, owner)

    assert repo.get(rec.id).status is MediaStatus.REJECTED
    assert store.read(rec.bucket.value, rec.object_key) is None
    assert (rec.bucket.value, rec.object_key) in store.deleted


def test_complete_upload_rejects_bytes_larger_than_declared() -> None:
    repo, store = InMemoryMediaRepository(), LocalObjectStore()
    raw = _jpeg_with_gps()
    owner, rec = _pending(repo, store, "image/jpeg", len(raw) - 1)
    store.write(rec.bucket.value, rec.object_key, raw, "image/jpeg")
    with pytest.raises(UploadRejected):
        CompleteUpload(repo, store, PillowImageSanitizer())(rec.id, owner)


def test_complete_upload_on_real_storage_needs_the_object() -> None:
    repo, store = InMemoryMediaRepository(), LocalObjectStore()
    store.requires_object = True  # what GcsObjectStore says
    owner, rec = _pending(repo, store, "image/jpeg", 100)
    with pytest.raises(UploadMissing):
        CompleteUpload(repo, store, PillowImageSanitizer())(rec.id, owner)
    assert repo.get(rec.id).status is MediaStatus.PENDING  # can still finish the upload


def test_a_selfie_must_be_a_photo() -> None:
    start = CreateSignedUploadUrl(InMemoryMediaRepository(), LocalObjectStore())
    with pytest.raises(DomainError):
        start(uuid.uuid4(), MediaPurpose.KYC_SELFIE, "application/pdf", 1000)


def test_pdf_is_type_checked_but_not_reencoded() -> None:
    repo, store = InMemoryMediaRepository(), LocalObjectStore()
    pdf = b"%PDF-1.7\n%stuff\n"
    owner, rec = _pending(repo, store, "application/pdf", len(pdf))
    store.write(rec.bucket.value, rec.object_key, pdf, "application/pdf")
    CompleteUpload(repo, store, PillowImageSanitizer())(rec.id, owner)
    assert store.read(rec.bucket.value, rec.object_key) == pdf


# ---------------------------------------------------------------- GCS store (fake client)
class _FakeBlob:
    def __init__(self, bucket: str, key: str, objects: dict[tuple[str, str], bytes]) -> None:
        self.bucket, self.key, self.objects = bucket, key, objects
        self.signed: dict[str, Any] = {}

    def generate_signed_url(self, **kwargs: Any) -> str:
        self.signed = kwargs
        return f"https://storage.googleapis.com/{self.bucket}/{self.key}?X-Goog-Signature=x"

    def exists(self) -> bool:
        return (self.bucket, self.key) in self.objects

    def download_as_bytes(self) -> bytes:
        return self.objects[(self.bucket, self.key)]

    def upload_from_string(self, data: bytes, content_type: str) -> None:
        self.objects[(self.bucket, self.key)] = data


class _FakeGcsClient:
    def __init__(self) -> None:
        self.objects: dict[tuple[str, str], bytes] = {}
        self.blobs: list[_FakeBlob] = []

    def bucket(self, name: str) -> Any:
        client = self

        class _Bucket:
            def blob(self, key: str) -> _FakeBlob:
                b = _FakeBlob(name, key, client.objects)
                client.blobs.append(b)
                return b

        return _Bucket()


def test_gcs_store_prefixes_buckets_and_signs_v4_with_content_type() -> None:
    client = _FakeGcsClient()
    store = GcsObjectStore(client, "gigssy-staging")
    url = store.signed_put("kyc-private", "u/kyc_selfie/m1", "image/jpeg", ttl_seconds=600)
    assert "gigssy-staging-kyc-private" in url
    signed = client.blobs[-1].signed
    assert signed["version"] == "v4"
    assert signed["method"] == "PUT"
    assert signed["content_type"] == "image/jpeg"
    assert signed["expiration"] == timedelta(seconds=600)
    assert store.requires_object is True

    assert store.read("kyc-private", "missing") is None
    store.write("kyc-private", "k", b"abc", "image/jpeg")
    assert store.read("kyc-private", "k") == b"abc"
    assert ("gigssy-staging-kyc-private", "k") in client.objects


# ---------------------------------------------------------------- MSG91
def _msg91(handler: Any) -> Msg91OtpSender:
    return Msg91OtpSender(
        "auth-key", "tmpl-1", http=httpx.Client(transport=httpx.MockTransport(handler))
    )


def test_msg91_sends_dlt_template_with_otp_variable() -> None:
    seen: list[httpx.Request] = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(req)
        return httpx.Response(200, json={"type": "success", "message": "ok"})

    _msg91(handler).send("+919876543210", "482913")

    assert len(seen) == 1
    assert seen[0].headers["authkey"] == "auth-key"
    body = json.loads(seen[0].content)
    assert body["template_id"] == "tmpl-1"
    assert body["recipients"] == [{"mobiles": "919876543210", "otp": "482913"}]


def test_msg91_retries_once_on_5xx_then_gives_a_clean_503() -> None:
    calls = []

    def handler(req: httpx.Request) -> httpx.Response:
        calls.append(1)
        return httpx.Response(502)

    with pytest.raises(SmsUnavailable) as err:
        _msg91(handler).send("+919876543210", "111111")
    assert len(calls) == 2
    assert err.value.http_status == 503


def test_msg91_does_not_retry_a_rejected_request() -> None:
    calls = []

    def handler(req: httpx.Request) -> httpx.Response:
        calls.append(1)
        return httpx.Response(401, json={"type": "error", "message": "bad authkey"})

    with pytest.raises(SmsUnavailable):
        _msg91(handler).send("+919876543210", "111111")
    assert len(calls) == 1


# ---------------------------------------------------------------- FCM
def _fcm(handler: Any, tokens: list[str], forgotten: list[str]) -> FcmPushChannel:
    return FcmPushChannel(
        "gigssy-test",
        tokens_for=lambda _u: tokens,
        forget_token=forgotten.append,
        access_token=lambda: "ya29.test",
        http=httpx.Client(transport=httpx.MockTransport(handler)),
    )


def test_fcm_sends_one_message_per_device() -> None:
    seen: list[dict[str, Any]] = []

    def handler(req: httpx.Request) -> httpx.Response:
        assert req.headers["Authorization"] == "Bearer ya29.test"
        assert req.url.path == "/v1/projects/gigssy-test/messages:send"
        seen.append(json.loads(req.content))
        return httpx.Response(200, json={"name": "projects/x/messages/1"})

    _fcm(handler, ["tok-phone", "tok-tablet"], []).send(uuid.uuid4(), "New job", "Near you")
    assert [m["message"]["token"] for m in seen] == ["tok-phone", "tok-tablet"]
    assert seen[0]["message"]["notification"] == {"title": "New job", "body": "Near you"}


def test_fcm_forgets_dead_tokens_without_failing() -> None:
    def handler(req: httpx.Request) -> httpx.Response:
        token = json.loads(req.content)["message"]["token"]
        if token == "dead":
            return httpx.Response(
                404,
                json={
                    "error": {
                        "status": "NOT_FOUND",
                        "details": [{"errorCode": "UNREGISTERED"}],
                    }
                },
            )
        return httpx.Response(200, json={})

    forgotten: list[str] = []
    _fcm(handler, ["dead", "alive"], forgotten).send(uuid.uuid4(), "t", "b")
    assert forgotten == ["dead"]


def test_fcm_outage_is_transient_so_the_breaker_counts_it() -> None:
    with pytest.raises(TransientError):
        _fcm(lambda req: httpx.Response(503), ["a"], []).send(uuid.uuid4(), "t", "b")


def test_fcm_with_no_devices_sends_nothing() -> None:
    def handler(req: httpx.Request) -> httpx.Response:
        raise AssertionError("no call expected")

    _fcm(handler, [], []).send(uuid.uuid4(), "t", "b")


# ---------------------------------------------------------------- config guard
def test_production_refuses_console_push_and_local_storage() -> None:
    base = dataclasses.replace(
        get_settings(),
        app_env="production",
        jwt_secret="x" * 40,
        phone_pepper="p" * 40,
        pii_key_b64="cHJvZC1rZXktMzItYnl0ZXMtISEhISEhISEhISEhISE=",
        sms_provider="msg91",
        email_provider="msg91",  # password resets always go by email
        payment_gateway="razorpay",
        razorpay_key_id="rzp_live_abc123",
        razorpay_key_secret="k" * 24,
        razorpay_webhook_secret="whsec_live_real_0001",
        kyc_provider="none",  # K1: tests default to the local-only mock
        redis_url="redis://redis:6379",  # S7: production needs rate limits
        cors_origins=("https://admin.gigssy.com",),
        staff_second_step=True,
    )
    with pytest.raises(InsecureConfiguration) as err:
        dataclasses.replace(
            base, push_provider="console", storage_backend="gcs"
        ).assert_safe_for_environment()
    assert "PUSH_PROVIDER" in str(err.value)
    with pytest.raises(InsecureConfiguration) as err:
        dataclasses.replace(
            base, push_provider="fcm", storage_backend="local"
        ).assert_safe_for_environment()
    assert "STORAGE_BACKEND" in str(err.value)
    dataclasses.replace(
        base, push_provider="fcm", storage_backend="gcs"
    ).assert_safe_for_environment()


def test_production_refuses_wildcard_or_http_cors_origins() -> None:
    safe = dataclasses.replace(
        get_settings(),
        app_env="production",
        jwt_secret="x" * 40,
        phone_pepper="p" * 40,
        pii_key_b64="cHJvZC1rZXktMzItYnl0ZXMtISEhISEhISEhISEhISE=",
        sms_provider="msg91",
        email_provider="msg91",  # password resets always go by email
        push_provider="fcm",
        staff_second_step=True,
        storage_backend="gcs",
        payment_gateway="razorpay",
        razorpay_key_id="rzp_live_abc123",
        razorpay_key_secret="k" * 24,
        razorpay_webhook_secret="whsec_live_real_0001",
        kyc_provider="none",  # K1: tests default to the local-only mock
        redis_url="redis://redis:6379",  # S7: production needs rate limits
        cors_origins=("https://admin.gigssy.com",),
    )
    safe.assert_safe_for_environment()
    dataclasses.replace(safe, cors_origins=()).assert_safe_for_environment()  # no browser access
    for bad in (("*",), ("https://admin.gigssy.com", "http://localhost:5173")):
        with pytest.raises(InsecureConfiguration) as err:
            dataclasses.replace(safe, cors_origins=bad).assert_safe_for_environment()
        assert "CORS_ORIGINS" in str(err.value) and bad[-1] in str(err.value)
    # local/test keep their http dev servers
    dataclasses.replace(safe, app_env="local", cors_origins=("*",)).assert_safe_for_environment()
