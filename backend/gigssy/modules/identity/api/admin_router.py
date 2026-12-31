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
from pydantic import BaseModel, ConfigDict, Field

from gigssy.modules.identity.application.holds import MAX_HOLD_DAYS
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
    bio: str | None
    avatar_url: str | None = Field(description="Signed link to the profile photo, one hour")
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
    online: Annotated[
        bool | None, Query(description="Has the app open now, or not. Admins only")
    ] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[AdminUserOut]:
    """A phone or email is matched exactly through its hash (never a partial/LIKE match).
    No ``q`` = everyone. For an admin the page is audited as ``pii.contact``."""
    among = not_among = None
    if online is not None:
        # The list would name people who hide it, and that only an admin may see.
        if "admin" not in staff.roles:
            raise Forbidden("only an admin can list who is online")
        if identity.online_now is None:
            raise RuntimeError("identity.online_now is not wired")
        among, not_among = (
            (identity.online_now(), None) if online else (None, identity.online_now())
        )
    found = identity.admin_read.search(q, staff, limit, status, offset, among, not_among)
    return [AdminUserOut.of(r) for r in found]


@admin_router.get("/users/{user_id}", response_model=AdminUserDetailOut)
def user_detail(user_id: uuid.UUID, identity: Identity, staff: CurrentStaff) -> AdminUserDetailOut:
    """For an admin with phone and email in full, audited as ``pii.contact``."""
    d = identity.admin_read.detail(user_id, staff)
    return AdminUserDetailOut(
        **d.row.__dict__,
        verified_name=identity.verified_name(user_id) if identity.verified_name else None,
        home_city_code=d.home_city_code,
        bio=d.bio,
        avatar_url=identity.avatar_url(d.avatar_media_id),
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


class RemoveProfileBody(BaseModel):
    parts: set[Literal["photo", "name", "bio"]] = Field(..., min_length=1)
    reason: str = Field(..., min_length=3, max_length=300, description="Kept in the audit log")


@admin_router.post("/users/{user_id}/profile/remove", status_code=204)
def remove_profile_parts(
    user_id: uuid.UUID, body: RemoveProfileBody, identity: Identity, staff: CurrentStaff
) -> None:
    """Admin only, audited (A7). The person is told what was removed, not the reason. Without a
    name or photo the app asks for a new one. 409 = already empty, or a name checked with an ID."""
    if "admin" not in staff.roles:
        raise Forbidden("only admins can remove parts of a profile")
    identity.remove_profile_parts()(staff.user_id, user_id, set(body.parts), body.reason, staff.ip)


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
    second_step_since: datetime | None = Field(
        description="When they set up the authenticator app; null = not yet"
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


class SecondStepResetBody(BaseModel):
    reason: str = Field(..., min_length=3, max_length=300, description="Kept in the audit log")


@admin_router.post("/staff/{user_id}/second-step/reset", status_code=204)
def reset_second_step(
    user_id: uuid.UUID, body: SecondStepResetBody, identity: Identity, staff: CurrentStaff
) -> None:
    """Admin only, audited: for a lost phone and lost recovery codes. The person is signed out
    everywhere, told, and sets it up again. 403 = your own; 409 = they have none."""
    s = _admin(staff)
    identity.second_step().reset(s.user_id, user_id, body.reason, s.ip)


@admin_router.get("/deletion-requests")
def deletion_requests(
    identity: Identity,
    status: Annotated[str | None, Query(pattern=r"^[a-z_]{3,20}$")] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[dict[str, object]]:
    """DPDP erasure tracker: which modules finished (``steps``) and which requests are
    ``stuck`` (in progress for over an hour: replay the dead letter after fixing the cause).
    ``held_for`` = why a waiting one doesn't start: ``hold`` (an admin's, until ``hold_until``),
    ``report`` or ``case`` (open, about this person)."""
    return identity.deletion().admin_list(status, limit, offset)


# ---------------------------------------------------------------- legal holds (A3)
class HoldOut(BaseModel):
    hold_id: uuid.UUID
    reason: str
    placed_by: uuid.UUID
    placed_by_name: str
    placed_at: datetime
    until: datetime
    released_by: uuid.UUID | None
    released_by_name: str | None
    released_at: datetime | None
    release_note: str | None
    active: bool


class HoldsOut(BaseModel):
    holds: list[HoldOut] = Field(description="Newest first")
    evidence: Literal["report", "case"] | None = Field(
        description="An open serious report or a running case about them also holds the erasure"
    )


class HoldBody(BaseModel):
    reason: str = Field(..., min_length=10, max_length=300, description="Staff only, audited")
    days: int = Field(..., ge=1, le=MAX_HOLD_DAYS)


class HoldReleaseBody(BaseModel):
    note: str = Field(..., min_length=3, max_length=300, description="Kept in the audit log")


def _hold_admin(staff: Caller) -> Caller:
    if "admin" not in staff.roles:
        raise Forbidden("only admins can see and change holds")
    return staff


@admin_router.get("/users/{user_id}/holds", response_model=HoldsOut)
def user_holds(user_id: uuid.UUID, identity: Identity, staff: CurrentStaff) -> dict[str, object]:
    """Admin only. What keeps this account from being erased, now and before."""
    _hold_admin(staff)
    return {
        "holds": identity.holds().of(user_id),
        "evidence": identity.held_by_evidence(user_id),
    }


@admin_router.post("/users/{user_id}/holds", status_code=201, response_model=HoldsOut)
def place_hold(
    user_id: uuid.UUID, body: HoldBody, identity: Identity, staff: CurrentStaff
) -> dict[str, object]:
    """Admin only, audited. The account can still ask for deletion and undo it; the erasure waits.
    The person isn't told. 409 = already erased or being erased."""
    s = _hold_admin(staff)
    identity.holds().place(s.user_id, user_id, body.reason, body.days, s.ip)
    return user_holds(user_id, identity, staff)


@admin_router.post("/holds/{hold_id}/release", status_code=204)
def release_hold(
    hold_id: uuid.UUID, body: HoldReleaseBody, identity: Identity, staff: CurrentStaff
) -> None:
    """Admin only, audited. 403 = the admin who placed it; 409 = it has already ended."""
    s = _hold_admin(staff)
    identity.holds().release(s.user_id, hold_id, body.note, s.ip)


# ---------------------------------------------------------------- staff notes (A10)
class NoteOut(BaseModel):
    note_id: uuid.UUID
    body: str
    author_id: uuid.UUID
    author_name: str
    created_at: datetime


class NoteBody(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    body: str = Field(..., min_length=3, max_length=1000)


@admin_router.get("/users/{user_id}/notes", response_model=list[NoteOut])
def notes_of(user_id: uuid.UUID, identity: Identity, staff: CurrentStaff) -> object:
    """All staff, newest first. The person never sees them; nobody reads notes about themselves."""
    return identity.notes().of(staff.user_id, user_id)


@admin_router.post("/users/{user_id}/notes", status_code=204)
def add_note(user_id: uuid.UUID, body: NoteBody, identity: Identity, staff: CurrentStaff) -> None:
    """All staff, audited without the text. Notes can't be changed or taken back."""
    identity.notes().add(staff.user_id, user_id, body.body, staff.ip)


# ---------------------------------------------------------------- phone and email (A4)
class ContactChangeOut(BaseModel):
    change_id: uuid.UUID
    user_id: uuid.UUID
    user_name: str
    kind: Literal["phone", "email", "phone_removed"]
    source: Literal["self", "staff", "proved"] = Field(
        description="proved = removed because somebody else showed the number is theirs"
    )
    status: Literal["requested", "applied", "rejected"]
    old: str | None
    new: str | None
    reason: str | None
    requested_by: uuid.UUID | None
    requested_by_name: str | None
    requested_at: datetime
    decided_by: uuid.UUID | None
    decided_by_name: str | None
    decided_at: datetime | None
    decision_note: str | None


class NewEmailBody(BaseModel):
    email: str = Field(..., min_length=3, max_length=254)
    reason: str = Field(..., min_length=10, max_length=300, description="Staff only, audited")
    id_compared: Literal[True] = Field(
        description="You compared the person with the approved ID check of this account"
    )


class RemovePhoneBody(BaseModel):
    reason: str = Field(..., min_length=10, max_length=300, description="Staff only, audited")


class ContactDecisionBody(BaseModel):
    approve: bool
    note: str = Field(..., min_length=3, max_length=300, description="Kept in the audit log")


class ContactAskedOut(BaseModel):
    change_id: uuid.UUID


def _contact_admin(staff: Caller) -> Caller:
    if "admin" not in staff.roles:
        raise Forbidden("only admins can see and change contacts")
    return staff


@admin_router.get("/contact-changes", response_model=list[ContactChangeOut])
def contact_changes(
    identity: Identity,
    staff: CurrentStaff,
    status: Literal["requested", "applied", "rejected"] | None = None,
    user_id: uuid.UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[dict[str, object]]:
    """Admin only, newest first, contacts in full: audited as ``pii.contact``. 180 days kept."""
    return identity.contact_changes.rows(_contact_admin(staff), status, user_id, limit, offset)


@admin_router.post(
    "/users/{user_id}/contact/email", status_code=201, response_model=ContactAskedOut
)
def ask_new_email(
    user_id: uuid.UUID, body: NewEmailBody, identity: Identity, staff: CurrentStaff
) -> ContactAskedOut:
    """For somebody who lost both phone and email. Nothing changes until a second admin approves.
    409 = no approved ID, a staff account, EMAIL_TAKEN, or one is already waiting."""
    s = _contact_admin(staff)
    ask = identity.staff_contact_changes().ask_email
    return ContactAskedOut(change_id=ask(s.user_id, user_id, body.email, body.reason, s.ip))


@admin_router.post(
    "/users/{user_id}/contact/remove-phone", status_code=201, response_model=ContactAskedOut
)
def ask_phone_removal(
    user_id: uuid.UUID, body: RemovePhoneBody, identity: Identity, staff: CurrentStaff
) -> ContactAskedOut:
    """The number belongs to somebody else now. Needs a second admin. 409 = the account has no
    email (nobody could sign in any more) or no number."""
    s = _contact_admin(staff)
    ask = identity.staff_contact_changes().ask_phone_removal
    return ContactAskedOut(change_id=ask(s.user_id, user_id, body.reason, s.ip))


@admin_router.post("/contact-changes/{change_id}/decision", status_code=204)
def decide_contact_change(
    change_id: uuid.UUID, body: ContactDecisionBody, identity: Identity, staff: CurrentStaff
) -> None:
    """Approving needs a different admin than the one who asked (403 TWO_PERSON_RULE); rejecting
    doesn't. A new email also takes the lost number and the password off, and signs
    out every device."""
    s = _contact_admin(staff)
    identity.staff_contact_changes().decide(s.user_id, change_id, body.approve, body.note, s.ip)
