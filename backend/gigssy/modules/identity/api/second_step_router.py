"""``/admin/v1/second-step``: the authenticator code staff enter after signing in (A5).

The only staff endpoints that answer before the step is passed; all others are behind
``shared.auth.current_staff``.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from gigssy.modules.identity.api.admin_router import Identity
from gigssy.modules.identity.application.second_step import Who
from gigssy.shared.auth import (
    Caller,
    StaffBeforeSecondStep,
    staff_before_second_step,
)
from gigssy.shared.kernel import Unauthorized

second_step_router = APIRouter(
    prefix="/admin/v1/second-step",
    tags=["admin: second step"],
    dependencies=[Depends(staff_before_second_step)],
)

Code = Annotated[
    str,
    Field(min_length=6, max_length=20, description="6 digits from the app, or a recovery code"),
]


class SecondStepOut(BaseModel):
    required: bool = Field(description="False only on a developer's computer")
    set_up: bool
    passed: bool = Field(description="This session may open the staff pages")
    recovery_codes_left: int


class CodeBody(BaseModel):
    code: Code


class SetupBody(BaseModel):
    code: Code | None = Field(None, description="Needed when one is set up already")


class SetupOut(BaseModel):
    key: str = Field(description="To type into the authenticator app")
    link: str = Field(description="otpauth:// link, for the QR code")


class RecoveryCodesOut(BaseModel):
    recovery_codes: list[str] = Field(description="Shown once; each works once")


def _who(staff: Caller) -> Who:
    if staff.session_id is None:  # a token from before this step existed: refresh it
        raise Unauthorized("sign in again")
    return Who(staff.user_id, staff.session_id, staff.ip)


@second_step_router.get("", response_model=SecondStepOut)
def second_step_status(identity: Identity, staff: StaffBeforeSecondStep) -> SecondStepOut:
    set_up, left = identity.second_step().codes_left(staff.user_id)
    return SecondStepOut(
        required=identity.second_step_required,
        set_up=set_up,
        passed=not identity.second_step_required
        or identity.second_step_passed(staff.user_id, _who(staff).session_id),
        recovery_codes_left=left,
    )


@second_step_router.post("/setup", response_model=SetupOut)
def start_second_step_setup(
    body: SetupBody, identity: Identity, staff: StaffBeforeSecondStep
) -> SetupOut:
    """A new key; it counts after ``/setup/confirm``. 422 = ``code`` missing or wrong while an
    authenticator is set up."""
    key = identity.second_step().start(_who(staff), body.code)
    return SetupOut(key=key.key, link=key.link)


@second_step_router.post("/setup/confirm", response_model=RecoveryCodesOut)
def confirm_second_step_setup(
    body: CodeBody, identity: Identity, staff: StaffBeforeSecondStep
) -> RecoveryCodesOut:
    """The first code from the app switches it on and passes this session. Audited, and the
    person is told."""
    return RecoveryCodesOut(recovery_codes=identity.second_step().confirm(_who(staff), body.code))


@second_step_router.post("/verify", status_code=204)
def verify_second_step(body: CodeBody, identity: Identity, staff: StaffBeforeSecondStep) -> None:
    """422 SECOND_STEP_WRONG_CODE; five of them = 429 SECOND_STEP_LOCKED for 15 minutes."""
    identity.second_step().verify(_who(staff), body.code)


@second_step_router.post("/recovery-codes", response_model=RecoveryCodesOut)
def new_recovery_codes(
    body: CodeBody, identity: Identity, staff: StaffBeforeSecondStep
) -> RecoveryCodesOut:
    """Ten new ones; the old ones stop working. Audited."""
    return RecoveryCodesOut(recovery_codes=identity.second_step().new_codes(_who(staff), body.code))
