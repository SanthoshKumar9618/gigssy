"""Google service-account key from an environment variable (Railway, Render, Fly...).

On Google Cloud Run the libraries find credentials by themselves (metadata server). Hosts
like Railway can't mount a key file, so the key JSON goes into ``GOOGLE_CREDENTIALS_JSON``
(raw JSON or base64 of it). At start-up we write it to a private file (mode 600) and point
``GOOGLE_APPLICATION_CREDENTIALS`` at it; Cloud Storage (signed URLs) and FCM then work
unchanged. The key itself is never logged, and error messages never contain it.
"""

from __future__ import annotations

import base64
import binascii
import json
import os
import tempfile
from collections.abc import MutableMapping
from pathlib import Path

ENV_JSON = "GOOGLE_CREDENTIALS_JSON"
ENV_FILE = "GOOGLE_APPLICATION_CREDENTIALS"
FILE_NAME = "gigssy-google-credentials.json"


class GoogleCredentialsError(RuntimeError):
    """GOOGLE_CREDENTIALS_JSON is set but is not a service-account key."""


def _parse(raw: str) -> dict[str, object]:
    text = raw
    if not raw.startswith("{"):
        try:
            text = base64.b64decode(raw, validate=True).decode("utf-8")
        except (binascii.Error, UnicodeDecodeError):
            raise GoogleCredentialsError(
                f"{ENV_JSON} must be the key file's JSON, or base64 of it"
            ) from None
    try:
        data = json.loads(text)
    except ValueError:
        raise GoogleCredentialsError(f"{ENV_JSON} is not valid JSON") from None
    if not isinstance(data, dict) or data.get("type") != "service_account":
        raise GoogleCredentialsError(
            f"{ENV_JSON} must be a service-account key (type service_account)"
        )
    for field in ("client_email", "private_key"):
        if not data.get(field):
            raise GoogleCredentialsError(f"{ENV_JSON} has no {field}")
    return data


def install_google_credentials(
    env: MutableMapping[str, str] | None = None, directory: str | None = None
) -> str | None:
    """Write the key to a private file once and set GOOGLE_APPLICATION_CREDENTIALS.

    Returns the file path in use, or None when no Google key is configured (local dev,
    Cloud Run). An existing GOOGLE_APPLICATION_CREDENTIALS always wins."""
    env = os.environ if env is None else env
    existing = env.get(ENV_FILE, "").strip()
    if existing:
        return existing
    raw = env.get(ENV_JSON, "").strip()
    if not raw:
        return None
    data = _parse(raw)
    path = Path(directory or tempfile.gettempdir()) / FILE_NAME
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        json.dump(data, fh)
    env[ENV_FILE] = str(path)
    return str(path)
