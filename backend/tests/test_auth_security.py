"""JWT access tokens and role-based access, checked through the real FastAPI app.

Roles (identity.user_roles): ``freelancer`` and ``client`` are the app's two sides and the
user may switch them; ``reviewer`` and ``admin`` are staff, granted only by an admin. The
access token carries the roles; ``shared.auth`` turns them into 401 (who are you?) and 403
(not allowed). None of these requests reach the database: authentication runs first.
"""

from __future__ import annotations

import base64
import json
import uuid
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from gigssy.config import get_settings
from gigssy.modules.identity.domain.models import UserAccount, UserRole
from gigssy.modules.identity.infra.adapters import JwtAccessTokens
from gigssy.shared.kernel import DomainError, Unauthorized
from tests.test_identity import Clock

NO_DB = "postgresql+asyncpg://nobody:none@localhost:5999/none"


@pytest.fixture(scope="module")
def client() -> Any:
    from fastapi.testclient import TestClient

    from gigssy.main import create_app

    cfg = replace(get_settings(), app_env="test", database_url=NO_DB)
    with TestClient(create_app(cfg)) as c:
        yield c


def _tokens() -> JwtAccessTokens:
    return JwtAccessTokens(get_settings().jwt_secret)


def _bearer(*roles: str, tokens: JwtAccessTokens | None = None) -> dict[str, str]:
    token = (tokens or _tokens()).issue(uuid.uuid4(), frozenset(roles))
    return {"Authorization": f"Bearer {token}"}


def _b64(data: dict[str, Any]) -> str:
    return base64.urlsafe_b64encode(json.dumps(data).encode()).rstrip(b"=").decode()


# ================================================================ JWT
def test_a_token_with_edited_roles_is_refused() -> None:
    """Changing the payload (e.g. adding 'admin') breaks the signature."""
    header, payload, signature = _tokens().issue(uuid.uuid4(), frozenset({"client"})).split(".")
    claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
    claims["roles"] = ["admin", "client"]
    forged = f"{header}.{_b64(claims)}.{signature}"
    with pytest.raises(Unauthorized):
        _tokens().verify(forged)


def test_an_unsigned_alg_none_token_is_refused() -> None:
    now = int(datetime.now(UTC).timestamp())
    claims = {"sub": str(uuid.uuid4()), "aud": "gigssy-app", "roles": ["admin"], "exp": now + 60}
    unsigned = f"{_b64({'alg': 'none', 'typ': 'JWT'})}.{_b64(claims)}."
    with pytest.raises(Unauthorized):
        _tokens().verify(unsigned)


def test_a_token_signed_with_another_algorithm_is_refused() -> None:
    import jwt

    now = int(datetime.now(UTC).timestamp())
    claims = {"sub": str(uuid.uuid4()), "aud": "gigssy-app", "exp": now + 60}
    other = jwt.encode(claims, get_settings().jwt_secret, algorithm="HS512")
    with pytest.raises(Unauthorized):
        _tokens().verify(other)


@pytest.mark.parametrize("missing", ["sub", "exp", "aud"])
def test_a_token_missing_a_required_claim_is_refused(missing: str) -> None:
    import jwt

    now = int(datetime.now(UTC).timestamp())
    claims = {"sub": str(uuid.uuid4()), "aud": "gigssy-app", "exp": now + 60}
    del claims[missing]
    token = jwt.encode(claims, get_settings().jwt_secret, algorithm="HS256")
    with pytest.raises(Unauthorized):
        _tokens().verify(token)


def test_a_token_lives_15_minutes() -> None:
    issued = datetime.now(UTC)
    tokens = JwtAccessTokens(get_settings().jwt_secret, Clock(issued))
    token = tokens.issue(uuid.uuid4(), frozenset())
    assert tokens.ttl_seconds == 900
    claims = json.loads(base64.urlsafe_b64decode(token.split(".")[1] + "=="))
    assert claims["exp"] - claims["iat"] == 900
    old = JwtAccessTokens(get_settings().jwt_secret, Clock(issued - timedelta(minutes=16)))
    with pytest.raises(Unauthorized):
        _tokens().verify(old.issue(uuid.uuid4(), frozenset()))


def test_every_token_has_its_own_id() -> None:
    uid = uuid.uuid4()
    first, second = (_tokens().issue(uid, frozenset()) for _ in range(2))
    assert first != second  # jti differs even within the same second


# ================================================================ through the API
def test_no_token_or_a_bad_token_is_401(client: Any) -> None:
    for headers in (
        {},
        {"Authorization": "Bearer junk"},
        {"Authorization": "Basic dXNlcjpwYXNz"},
        _bearer("client", tokens=JwtAccessTokens("another-secret-that-is-32-bytes-long!")),
    ):
        resp = client.get("/v1/me", headers=headers)
        assert resp.status_code == 401, headers


def test_an_admin_console_token_does_not_work_in_the_app(client: Any) -> None:
    console = JwtAccessTokens(get_settings().jwt_secret, audience="gigssy-admin")
    assert client.get("/v1/me", headers=_bearer("admin", tokens=console)).status_code == 401


@pytest.mark.parametrize("path", ["/admin/v1/plan", "/admin/v1/categories", "/admin/v1/jobs"])
@pytest.mark.parametrize("roles", [(), ("freelancer",), ("client",), ("freelancer", "client")])
def test_app_users_are_403_on_staff_pages(client: Any, path: str, roles: tuple[str, ...]) -> None:
    resp = client.get(path, headers=_bearer(*roles))
    assert resp.status_code == 403
    assert resp.json()["code"] == "FORBIDDEN"


def test_a_reviewer_may_look_but_not_change_money(
    client: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    # No database here: the live answer is "still a reviewer" (test_safety.py checks the real one).
    monkeypatch.setattr(client.app.state, "staff_roles", lambda _user: frozenset({"reviewer"}))
    body = {"month_paise": 4900, "reason": "role check test"}
    resp = client.patch("/admin/v1/plan", json=body, headers=_bearer("reviewer"))
    assert resp.status_code == 403


# ================================================================ role rules
def _user() -> UserAccount:
    return UserAccount(id=uuid.uuid4(), phone_hash=b"h", phone_enc=b"e", display_name="Asha")


@pytest.mark.parametrize("asked", [{UserRole.ADMIN}, {UserRole.REVIEWER, UserRole.CLIENT}, set()])
def test_a_user_can_never_give_themselves_staff_roles(asked: set[UserRole]) -> None:
    user = _user()
    with pytest.raises(DomainError):
        user.set_roles(asked)
    assert user.roles == {UserRole.FREELANCER, UserRole.CLIENT}


def test_switching_sides_never_removes_staff_roles() -> None:
    user = _user()
    user.roles.add(UserRole.ADMIN)
    user.set_roles({UserRole.CLIENT})
    assert user.roles == {UserRole.CLIENT, UserRole.ADMIN}
