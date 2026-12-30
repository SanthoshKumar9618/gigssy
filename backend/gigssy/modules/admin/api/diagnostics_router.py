"""TEMPORARY (29 Dec 2026): admin-only server diagnostics. See ``infra/outbound_ip.py``.

Not in the OpenAPI contract: the app and the console never call it."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from gigssy.modules.admin.infra.outbound_ip import read_outbound_ip
from gigssy.shared.auth import CurrentStaff, current_staff
from gigssy.shared.kernel import Forbidden


def _admin(staff: CurrentStaff) -> None:
    if "admin" not in staff.roles:
        raise Forbidden("only admins can run diagnostics")


router = APIRouter(
    prefix="/internal/diagnostics",
    tags=["admin"],
    dependencies=[Depends(current_staff), Depends(_admin)],
    include_in_schema=False,
)


class OutboundIpOut(BaseModel):
    success: bool = True
    outbound_ip: str


@router.get("/outbound-ip", response_model=OutboundIpOut)
async def outbound_ip() -> OutboundIpOut:
    """Admin only. The public IP other companies see when this server calls them."""
    return OutboundIpOut(outbound_ip=await read_outbound_ip())
