"""Staff console endpoints for Identity under ``/admin/v1/users`` (doc 10, Phase 1 admin):
user search by phone or name, and user detail. Phones are only ever shown masked.

A user's posted jobs and applications come from Jobs' admin API
(``/admin/v1/jobs?client_id=`` and ``/admin/v1/applications?freelancer_id=``): the console
puts them on one page; the API keeps each module's data in its own module.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel

from gigssy.modules.identity.infra.account_extras import AdminUserRow
from gigssy.modules.identity.infra.wiring import IdentityServices
from gigssy.shared.auth import current_staff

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
    q: Annotated[str, Query(min_length=2, max_length=80, description="Full phone or name")],
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> list[AdminUserOut]:
    """A phone is matched exactly through its hash (never a partial/LIKE match on numbers)."""
    return [AdminUserOut.of(r) for r in identity.admin_read.search(q, limit)]


@admin_router.get("/users/{user_id}", response_model=AdminUserDetailOut)
def user_detail(user_id: uuid.UUID, identity: Identity) -> AdminUserDetailOut:
    d = identity.admin_read.detail(user_id)
    return AdminUserDetailOut(
        **d.row.__dict__,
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


@admin_router.get("/deletion-requests")
def deletion_requests(
    identity: Identity,
    status: Annotated[str | None, Query(pattern=r"^[a-z_]{3,20}$")] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
) -> list[dict[str, object]]:
    """DPDP erasure tracker: which modules finished (``steps``) and which requests are
    ``stuck`` (in progress for over an hour: replay the dead letter after fixing the cause)."""
    return identity.deletion().admin_list(status, limit)
