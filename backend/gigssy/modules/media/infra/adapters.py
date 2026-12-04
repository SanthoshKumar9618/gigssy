"""Media adapters: in-memory repo, local object store stub, Google Cloud Storage, and the
Pillow image sanitizer (EXIF/GPS strip)."""

from __future__ import annotations

import contextlib
import hashlib
import hmac
import io
import re
import time
import uuid
from collections import deque
from datetime import timedelta
from pathlib import Path
from typing import Any
from urllib.parse import quote

from gigssy.modules.media.domain.models import MediaBucket, MediaFile, UploadRejected
from gigssy.shared.kernel import NotFound


class InMemoryMediaRepository:
    def __init__(self) -> None:
        self.rows: dict[uuid.UUID, MediaFile] = {}

    def get(self, media_id: uuid.UUID) -> MediaFile:
        if media_id not in self.rows:
            raise NotFound("media")
        return self.rows[media_id]

    def save(self, media: MediaFile) -> None:
        self.rows[media.id] = media


class LocalObjectStore:
    """Dev/test stand-in for Google Cloud Storage (signed URLs never point to supabase.co)."""

    requires_object = False  # the app's PUT to the fake URL stores nothing

    def __init__(self) -> None:
        # Bounded: the worker runs for days; tests read the most recent deletes.
        self.deleted: deque[tuple[str, str]] = deque(maxlen=1000)
        # Bytes put here by tests (or a dev tool) stand in for what the app uploaded.
        self.objects: dict[tuple[str, str], bytes] = {}

    def signed_put(self, bucket: str, key: str, content_type: str, ttl_seconds: int = 600) -> str:
        return f"https://storage.googleapis.com/{bucket}/{key}?upload=1&ttl={ttl_seconds}"

    def signed_get(self, bucket: str, key: str, ttl_seconds: int = 60) -> str:
        return f"https://storage.googleapis.com/{bucket}/{key}?ttl={ttl_seconds}"

    def delete(self, bucket: str, key: str) -> None:
        self.deleted.append((bucket, key))
        self.objects.pop((bucket, key), None)

    def read(self, bucket: str, key: str) -> bytes | None:
        return self.objects.get((bucket, key))

    def write(self, bucket: str, key: str, data: bytes, content_type: str) -> None:
        self.objects[(bucket, key)] = data


_SAFE_KEY = re.compile(r"^[A-Za-z0-9_\-]+(/[A-Za-z0-9_\-.]+)*$")
_BUCKETS = frozenset(b.value for b in MediaBucket)


class BadDevStorageLink(Exception):
    """Unknown bucket, unsafe key, wrong or expired signature: the route answers 403/404."""


class DiskObjectStore:
    """Local development storage that a real phone can use (F1: KYC photos from the phone).

    Files live under ``root`` (``backend/.local-storage``, git-ignored). Signed links are
    *relative* paths on our own API, ``/v1/dev-storage/{bucket}/{key}?exp=..&sig=..``; the
    app and the console put their own API base in front, so the link follows the PC's
    Wi-Fi IP. The signature is an HMAC over method, bucket, key and expiry, so a PUT link
    can't be used to read, links expire like GCS ones, and nobody can guess a path.
    Never used in tests (``LocalObjectStore`` is) or outside APP_ENV=local.
    """

    requires_object = True  # the phone really PUTs the bytes, so "complete" checks them

    def __init__(self, root: Path, secret: bytes, now: Any = time.time) -> None:
        self.root = root
        self._secret = secret
        self._now = now

    # -- signing
    def _sig(self, method: str, bucket: str, key: str, exp: int) -> str:
        msg = f"{method}|{bucket}|{key}|{exp}".encode()
        return hmac.new(self._secret, msg, hashlib.sha256).hexdigest()

    def _link(self, method: str, bucket: str, key: str, ttl_seconds: int) -> str:
        exp = int(self._now()) + ttl_seconds
        sig = self._sig(method, bucket, key, exp)
        return f"/v1/dev-storage/{bucket}/{quote(key)}?exp={exp}&sig={sig}"

    def check(self, method: str, bucket: str, key: str, exp: int, sig: str) -> None:
        if bucket not in _BUCKETS or not _SAFE_KEY.match(key) or ".." in key:
            raise BadDevStorageLink("unknown object")
        if exp < int(self._now()):
            raise BadDevStorageLink("link expired")
        if not hmac.compare_digest(self._sig(method, bucket, key, exp), sig):
            raise BadDevStorageLink("bad signature")

    def _path(self, bucket: str, key: str) -> Path:
        if bucket not in _BUCKETS or not _SAFE_KEY.match(key) or ".." in key:
            raise BadDevStorageLink("unknown object")
        path = (self.root / bucket / key).resolve()
        if not path.is_relative_to(self.root.resolve()):
            raise BadDevStorageLink("unknown object")
        return path

    # -- ObjectStore
    def signed_put(self, bucket: str, key: str, content_type: str, ttl_seconds: int = 600) -> str:
        return self._link("PUT", bucket, key, ttl_seconds)

    def signed_get(self, bucket: str, key: str, ttl_seconds: int = 60) -> str:
        return self._link("GET", bucket, key, ttl_seconds)

    def delete(self, bucket: str, key: str) -> None:
        with contextlib.suppress(FileNotFoundError):
            self._path(bucket, key).unlink()

    def read(self, bucket: str, key: str) -> bytes | None:
        try:
            return self._path(bucket, key).read_bytes()
        except FileNotFoundError:
            return None

    def write(self, bucket: str, key: str, data: bytes, content_type: str) -> None:
        path = self._path(bucket, key)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)


class GcsObjectStore:
    """Google Cloud Storage (doc 9): private buckets, V4 signed URLs, no public objects.

    Our logical buckets (``kyc-private``, ``jobs-media``, ``avatars``) map to real bucket
    names with a per-environment prefix, e.g. ``gigssy-staging-kyc-private``: bucket names
    are global across all of GCP, and staging must never share a bucket with production.

    ``client`` is a ``google.cloud.storage.Client`` (or a fake with the same shape). On Cloud
    Run it authenticates as the service account; signing then goes through the IAM
    ``signBlob`` API, which needs ``roles/iam.serviceAccountTokenCreator`` on itself.
    """

    requires_object = True

    def __init__(self, client: Any, bucket_prefix: str, signer_email: str | None = None) -> None:
        self._client = client
        self._prefix = bucket_prefix
        self._signer_email = signer_email

    def bucket_name(self, bucket: str) -> str:
        return f"{self._prefix}-{bucket}"

    def _blob(self, bucket: str, key: str) -> Any:
        return self._client.bucket(self.bucket_name(bucket)).blob(key)

    def _sign(self, bucket: str, key: str, method: str, ttl: int, **extra: Any) -> str:
        kwargs: dict[str, Any] = {
            "version": "v4",
            "expiration": timedelta(seconds=ttl),
            "method": method,
            **extra,
        }
        if self._signer_email:  # Cloud Run: no private key on disk, sign via IAM
            from google.auth.transport.requests import Request  # type: ignore[import-not-found]

            creds = self._client._credentials
            creds.refresh(Request())
            kwargs["service_account_email"] = self._signer_email
            kwargs["access_token"] = creds.token
        return str(self._blob(bucket, key).generate_signed_url(**kwargs))

    def signed_put(self, bucket: str, key: str, content_type: str, ttl_seconds: int = 600) -> str:
        # Content-Type is part of the signature: the app must PUT with exactly this type.
        return self._sign(bucket, key, "PUT", ttl_seconds, content_type=content_type)

    def signed_get(self, bucket: str, key: str, ttl_seconds: int = 60) -> str:
        return self._sign(bucket, key, "GET", ttl_seconds)

    def delete(self, bucket: str, key: str) -> None:
        from google.api_core.exceptions import NotFound as GcsNotFound  # type: ignore[import-not-found]

        # Already gone is fine: deletes are retried, so this must be idempotent.
        with contextlib.suppress(GcsNotFound):
            self._blob(bucket, key).delete()

    def read(self, bucket: str, key: str) -> bytes | None:
        blob = self._blob(bucket, key)
        if not blob.exists():
            return None
        return bytes(blob.download_as_bytes())

    def write(self, bucket: str, key: str, data: bytes, content_type: str) -> None:
        self._blob(bucket, key).upload_from_string(data, content_type=content_type)


# Huge pixel counts are a decompression bomb, even inside an 8 MB file.
MAX_IMAGE_PIXELS = 40_000_000  # e.g. 8000 x 5000; a 360° pano is usually 8192 x 4096 = 33.5M
_PIL_FORMAT = {"image/jpeg": "JPEG", "image/png": "PNG", "image/webp": "WEBP"}


class PillowImageSanitizer:
    """Decode and re-encode, keeping pixels only: no EXIF (GPS, camera serial, time),
    no XMP, no ICC-embedded comments. The EXIF orientation is applied first, so a portrait
    photo is not turned on its side when its orientation tag disappears."""

    def sanitize(self, data: bytes, content_type: str) -> bytes:
        from PIL import Image, ImageOps

        fmt = _PIL_FORMAT.get(content_type)
        if fmt is None:
            raise UploadRejected("not an image type we clean")
        Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS
        try:
            with Image.open(io.BytesIO(data)) as img:
                if img.format != fmt:
                    raise UploadRejected("image format does not match its declared type")
                img.load()
                clean = ImageOps.exif_transpose(img)
                if fmt == "JPEG" and clean.mode not in ("RGB", "L"):
                    clean = clean.convert("RGB")
                out = io.BytesIO()
                # No exif=/icc_profile=/pnginfo= arguments: the new file carries pixels only.
                save_args: dict[str, Any] = {"quality": 90} if fmt in {"JPEG", "WEBP"} else {}
                clean.save(out, format=fmt, **save_args)
                return out.getvalue()
        except UploadRejected:
            raise
        except Exception as exc:  # truncated, corrupt, bomb (DecompressionBombError) ...
            raise UploadRejected("image could not be read") from exc
