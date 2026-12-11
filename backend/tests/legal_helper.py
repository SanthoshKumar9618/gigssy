"""Test helper: a new account accepts the current Terms + Privacy policy, as the app's terms
screen does right after sign-up. Posting gigs and applying refuse without it (TERMS_REQUIRED),
so every helper that makes a user who posts or applies calls this."""

from __future__ import annotations

from typing import Any

from gigssy.modules.identity.application.use_cases import LEGAL_VERSION


def accept_terms(client: Any, body: dict[str, Any]) -> None:
    resp = client.post(
        "/v1/me/legal",
        json={"version": LEGAL_VERSION},
        headers={"Authorization": f"Bearer {body['access_token']}"},
    )
    assert resp.status_code == 200, resp.text
