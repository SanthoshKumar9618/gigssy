"""Admin: what the map provider is doing today (maps M7). Counts only, nothing about a person."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from gigssy.modules.maps.api.router import Maps
from gigssy.shared.auth import current_staff

admin_router = APIRouter(
    prefix="/admin/v1/maps", tags=["admin"], dependencies=[Depends(current_staff)]
)


class MapCallsOut(BaseModel):
    kind: str = Field(description="search | reverse | route")
    ok: int
    busy: int = Field(description="Refused because a limit was reached (ours or the provider's)")
    failed: int = Field(description="The provider was down, too slow or refused our account")


class MapUsageOut(BaseModel):
    search_on: bool = Field(description="Address search uses the provider")
    routes_on: bool
    counted: bool = Field(description="false: no Redis, so nothing is counted or limited")
    credits_used: float | None = Field(description="Our own count since 00:00 UTC")
    credits_limit: int | None
    calls: list[MapCallsOut]


@admin_router.get("/usage", response_model=MapUsageOut)
def map_usage(maps: Maps) -> MapUsageOut:
    """Map provider calls and credits today (UTC day = from 05:30 IST)."""
    today = maps.usage.today()
    return MapUsageOut(
        search_on=maps.usage.search_on,
        routes_on=maps.usage.routes_on,
        counted=today is not None,
        credits_used=today.credits_used if today else None,
        credits_limit=today.credits_limit if today else None,
        calls=[MapCallsOut(**vars(c)) for c in today.calls] if today else [],
    )
