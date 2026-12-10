"""Authentication dependencies shared by every module's router.

They live in ``shared`` because import-linter forbids modules importing each other (doc 2):
Media, Trust and Admin routers all need "who is calling?" without importing Identity.
Identity puts its token verifier on ``app.state.token_verifier`` at startup.
"""

from __future__ import annotations

import ipaddress
import uuid
from dataclasses import dataclass
from typing import Annotated, Protocol

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from gigssy.shared.kernel import Forbidden, Unauthorized

STAFF_ROLES = frozenset({"reviewer", "admin"})

_bearer = HTTPBearer(auto_error=False)


class TokenVerifier(Protocol):
    def verify(self, token: str) -> tuple[uuid.UUID, frozenset[str]]: ...


@dataclass(frozen=True)
class Caller:
    user_id: uuid.UUID
    roles: frozenset[str]
    ip: str | None


def client_ip(request: Request) -> str | None:
    """Client IP, or None if it is not a real IP (e.g. the test client).

    Behind Cloudflare and Cloud Run, run uvicorn with ``--proxy-headers`` so this is the
    real client and not the load balancer (doc 9).
    """
    host = request.client.host if request.client else None
    try:
        return str(ipaddress.ip_address(host)) if host else None
    except ValueError:
        return None


def current_caller(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> Caller:
    """Authenticate ``Authorization: Bearer <access_token>``."""
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise Unauthorized("missing bearer token")
    verifier: TokenVerifier = request.app.state.token_verifier
    user_id, roles = verifier.verify(credentials.credentials)
    return Caller(user_id, roles, client_ip(request))


def current_user_id(caller: Annotated[Caller, Depends(current_caller)]) -> uuid.UUID:
    return caller.user_id


def current_staff(caller: Annotated[Caller, Depends(current_caller)]) -> Caller:
    """Reviewer/admin only (doc 3: staff-only role on /admin/v1)."""
    if not caller.roles & STAFF_ROLES:
        raise Forbidden("staff only")
    return caller


CurrentCaller = Annotated[Caller, Depends(current_caller)]
CurrentUser = Annotated[uuid.UUID, Depends(current_user_id)]
CurrentStaff = Annotated[Caller, Depends(current_staff)]
