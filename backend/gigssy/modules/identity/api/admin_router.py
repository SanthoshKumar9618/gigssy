"""Staff console endpoints for Identity under ``/admin/v1/users`` (doc 10, Phase 1 admin):
user search by phone, email or name, and user detail. Admins get the phone and email in full
(owner, 29 Dec 2026; every view is audited), reviewers a masked phone.

A user's posted jobs and applications come from Jobs' admin API
(``/admin/v1/jobs?client_id=`` and ``/admin/v1/applications?freelancer_id=``): the console
puts them on one page; the API keeps each module's data in its own module.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field

from gigssy.modules.identity.infra.account_extras import AdminUserRow
from gigssy.modules.identity.infra.wiring import IdentityServices
from gigssy.shared.auth import Caller, CurrentStaff, current_staff
from gigssy.shared.kernel import Forbidden

admin_router = APIRouter(
    prefix="/admin/v1", tags=["admin: users"], dependencies=[Depends(current_staff)]
)


def get_identity(request: Request) -> IdentityServices:
    services: IdentityServices = request.app.state.identity
    return services


Identity = Annotated[IdentityServices, Depends(get_identity)]


class AdminUserOut(BaseModel):
    user_id: uuid.UUID
    display_name: str
    phone_masked: str
    phone: str | None = Field(None, description="In full, admins only; null for a reviewer")
    email: str | None = Field(None, description="Admins only; null if there is none")
    status: str
    kyc_status: str
    police_status: str
    roles: list[str]
    created_at: datetime

    @classmethod
    def of(cls, r: AdminUserRow) -> AdminUserOut:
        return cls(**r.__dict__)


class AdminConsentOut(BaseModel):
    purpose: str
    version: str
    granted_at: datetime


class AdminUserDetailOut(AdminUserOut):
    verified_name: str | None = Field(
        None, description="The name on the ID (DigiLocker); null for photo checks"
    )
    home_city_code: str | None
    skills: list[str]
    rating_avg: float | None
    rating_count: int
    jobs_done: int
    consents: list[AdminConsentOut]
    devices: int


@admin_router.get("/users", response_model=list[AdminUserOut])
def search_users(
    identity: Identity,
    staff: CurrentStaff,
    q: Annotated[
        str | None,
        Query(min_length=2, max_length=80, description="Full phone, email or name"),
    ] = None,
    status: Literal["active", "suspended", "deletion_pending", "deleted"] | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[AdminUserOut]:
    """A phone or email is matched exactly through its hash (never a partial/LIKE match).
    No ``q`` = everyone. For an admin the page is audited as ``pii.contact``."""
    found = identity.admin_read.search(q, staff, limit, status, offset)
    return [AdminUserOut.of(r) for r in found]


@admin_router.get("/users/{user_id}", response_model=AdminUserDetailOut)
def user_detail(user_id: uuid.UUID, identity: Identity, staff: CurrentStaff) -> AdminUserDetailOut:
    """For an admin with phone and email in full, audited as ``pii.contact``."""
    d = identity.admin_read.detail(user_id, staff)
    return AdminUserDetailOut(
        **d.row.__dict__,
        verified_name=identity.verified_name(user_id) if identity.verified_name else None,
        home_city_code=d.home_city_code,
        skills=d.skills,
        rating_avg=d.rating_avg,
        rating_count=d.rating_count,
        jobs_done=d.jobs_done,
        consents=[
            AdminConsentOut(purpose=c.purpose, version=c.version, granted_at=c.granted_at)
            for c in d.consents
        ],
        devices=d.devices,
    )


# ---------------------------------------------------------------- staff and roles (6.3)
class StaffMemberOut(BaseModel):
    user_id: uuid.UUID
    display_name: str
    phone_masked: str
    status: str
    roles: list[str] = Field(description="Staff roles only")
    since: datetime = Field(description="When the first of them was given")
    last_active: datetime | None = Field(
        description="Last sign-in or token refresh, app or console; null = none on record"
    )


class ReviewerBody(BaseModel):
    on: bool
    reason: str = Field(..., min_length=3, max_length=300, description="Kept in the audit log")


class ReviewerOut(BaseModel):
    user_id: uuid.UUID
    changed: bool = Field(description="False = it already was so")


def _admin(staff: Caller) -> Caller:
    if "admin" not in staff.roles:
        raise Forbidden("only admins can see and change staff")
    return staff


@admin_router.get("/staff", response_model=list[StaffMemberOut])
def list_staff(identity: Identity, staff: CurrentStaff) -> list[StaffMemberOut]:
    """Admin only. Everybody with a staff role, admins first."""
    _admin(staff)
    return [StaffMemberOut(**m.__dict__) for m in identity.admin_read.staff()]


@admin_router.put("/staff/{user_id}/reviewer", response_model=ReviewerOut)
def set_reviewer(
    user_id: uuid.UUID, body: ReviewerBody, identity: Identity, staff: CurrentStaff
) -> ReviewerOut:
    """Admin only, audited. Makes an account a reviewer, or stops it. The admin role is only
    given and taken on the server (409 for an admin's account)."""
    s = _admin(staff)
    changed = identity.set_reviewer()(s.user_id, user_id, body.on, body.reason, s.ip)
    return ReviewerOut(user_id=user_id, changed=changed)


@admin_router.get("/deletion-requests")
def deletion_requests(
    identity: Identity,
    status: Annotated[str | None, Query(pattern=r"^[a-z_]{3,20}$")] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[dict[str, object]]:
    """DPDP erasure tracker: which modules finished (``steps``) and which requests are
    ``stuck`` (in progress for over an hour: replay the dead letter after fixing the cause)."""
    return identity.deletion().admin_list(status, limit, offset)
