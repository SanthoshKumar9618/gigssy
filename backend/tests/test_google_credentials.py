"""Google key from an environment variable (Railway): no database needed."""

from __future__ import annotations

import base64
import json
import os
import stat
from pathlib import Path

import pytest

from gigssy.shared.google_credentials import (
    ENV_FILE,
    ENV_JSON,
    GoogleCredentialsError,
    install_google_credentials,
)

KEY = {
    "type": "service_account",
    "client_email": "gigssy-api@example.iam.gserviceaccount.com",
    "private_key": "-----BEGIN PRIVATE KEY-----\nnot-a-real-key\n-----END PRIVATE KEY-----\n",
}


def test_nothing_configured_changes_nothing(tmp_path: Path) -> None:
    env: dict[str, str] = {}
    assert install_google_credentials(env, str(tmp_path)) is None
    assert env == {} and list(tmp_path.iterdir()) == []


def test_raw_json_becomes_a_private_key_file(tmp_path: Path) -> None:
    env = {ENV_JSON: json.dumps(KEY)}
    path = install_google_credentials(env, str(tmp_path))
    assert path is not None and env[ENV_FILE] == path
    assert json.loads(Path(path).read_text(encoding="utf-8")) == KEY
    if os.name != "nt":  # Windows has no Unix permission bits
        assert stat.S_IMODE(Path(path).stat().st_mode) == 0o600


def test_base64_is_accepted(tmp_path: Path) -> None:
    env = {ENV_JSON: base64.b64encode(json.dumps(KEY).encode()).decode()}
    path = install_google_credentials(env, str(tmp_path))
    assert path is not None
    assert json.loads(Path(path).read_text(encoding="utf-8"))["client_email"] == KEY["client_email"]


def test_an_existing_key_file_setting_wins(tmp_path: Path) -> None:
    env = {ENV_FILE: "/secrets/key.json", ENV_JSON: json.dumps(KEY)}
    assert install_google_credentials(env, str(tmp_path)) == "/secrets/key.json"
    assert list(tmp_path.iterdir()) == []


@pytest.mark.parametrize(
    "raw",
    [
        "not json at all",
        "{broken",
        json.dumps({"type": "authorized_user"}),
        json.dumps({**KEY, "private_key": ""}),
    ],
)
def test_a_wrong_value_fails_at_start_without_echoing_it(raw: str, tmp_path: Path) -> None:
    with pytest.raises(GoogleCredentialsError) as err:
        install_google_credentials({ENV_JSON: raw}, str(tmp_path))
    assert "not-a-real-key" not in str(err.value) and raw not in str(err.value)
