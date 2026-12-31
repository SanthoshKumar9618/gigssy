"""Authentication dependencies shared by every module's router.

They live in ``shared`` because import-linter forbids modules importing each other (doc 2):
Media, Trust and Admin routers all need "who is calling?" without importing Identity.
Identity puts its token verifier on ``app.state.token_verifier`` at startup.
"""

from __future__ import annotations

import ipaddress
import uuid
from collections.abc import Callable
from dataclasses import dataclass, replace
from typing import Annotated, Protocol

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from gigssy.shared.kernel import Forbidden, Unauthorized

STAFF_ROLES = frozenset({"reviewer", "admin"})

_bearer = HTTPBearer(auto_error=False)


class TokenVerifier(Protocol):
    def verify(self, token: str) -> tuple[uuid.UUID, frozenset[str]]: ...
    def session_id(self, token: str) -> uuid.UUID | None: ...


class SecondStepNeeded(Forbidden):
    """Signed in, but the code from the authenticator app is missing (or 12 hours old)."""

    code = "SECOND_STEP_NEEDED"


@dataclass(frozen=True)
class Caller:
    user_id: uuid.UUID
    roles: frozenset[str]
    ip: str | None
    session_id: uuid.UUID | None = None  # filled for staff only


def client_ip(request: Request) -> str | None:
    """Client IP, or None if it is not a real IP (e.g. the test client).

    Behind Cloud Run (and Cloudflare) the socket peer is Google's front end, so every user
    would share one IP and the per-IP OTP limit would block everyone (audit O1). Each proxy
    APPENDS the address it saw to ``X-Forwarded-For``; with ``TRUSTED_PROXY_HOPS = n`` we take
    the n-th entry from the right. Entries further left were written by the client and can
    be faked, so they are never used.

    Railway's edge instead overwrites ``X-Real-IP`` with the caller's address
    (``client_ip_header``); if it is missing we return None, never the shared proxy address.
    """
    header: str = getattr(request.app.state, "client_ip_header", "")
    hops: int = getattr(request.app.state, "trusted_proxy_hops", 0)
    host = request.client.host if request.client else None
    if header:
        host = request.headers.get(header, "").strip() or None
    elif hops > 0:
        chain = [
            p.strip() for p in request.headers.get("x-forwarded-for", "").split(",") if p.strip()
        ]
        host = chain[-hops] if len(chain) >= hops else None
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


def staff_before_second_step(
    request: Request,
    caller: Annotated[Caller, Depends(current_caller)],
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> Caller:
    """Reviewer/admin, second step or not: only for the second-step endpoints themselves.

    The token says who was staff when it was made. Here the database is asked too, so a
    suspension or a removed role counts at once and not when the token runs out."""
    if not caller.roles & STAFF_ROLES:
        raise Forbidden("staff only")
    staff_roles: Callable[[uuid.UUID], frozenset[str]] = request.app.state.staff_roles
    roles = caller.roles & staff_roles(caller.user_id)
    if not roles:
        raise Forbidden("this account has no staff access now")
    assert credentials is not None  # current_caller has checked it
    verifier: TokenVerifier = request.app.state.token_verifier
    return replace(caller, roles=roles, session_id=verifier.session_id(credentials.credentials))


def current_staff(
    request: Request, staff: Annotated[Caller, Depends(staff_before_second_step)]
) -> Caller:
    """Reviewer/admin only (doc 3: staff-only role on /admin/v1), and past the second sign-in
    step (A5). The database is asked each time, so a sign-out or a reset counts at once."""
    if not request.app.state.second_step_required:
        return staff
    if staff.session_id is None:  # a token from before the step existed; a refresh brings a new one
        raise Unauthorized("sign in again")
    passed: Callable[[uuid.UUID, uuid.UUID], bool] = request.app.state.second_step_passed
    if not passed(staff.user_id, staff.session_id):
        raise SecondStepNeeded("enter the code from your authenticator app")
    return staff


CurrentCaller = Annotated[Caller, Depends(current_caller)]
CurrentUser = Annotated[uuid.UUID, Depends(current_user_id)]
CurrentStaff = Annotated[Caller, Depends(current_staff)]
StaffBeforeSecondStep = Annotated[Caller, Depends(staff_before_second_step)]
