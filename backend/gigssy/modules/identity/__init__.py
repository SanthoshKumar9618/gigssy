"""Identity public module interface and DTOs (doc 2 & 3)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import Protocol


@dataclass(frozen=True)
class PublicProfileDTO:
    """Safe public profile projection; never contains phone or PII."""

    user_id: uuid.UUID
    display_name: str
    avatar_media_id: uuid.UUID | None
    home_city_code: str | None
    id_verified: bool
    police_cleared: bool
    rating_avg: float | None
    rating_count: int
    jobs_done: int


@dataclass(frozen=True)
class UserBadgeStatusDTO:
    user_id: uuid.UUID
    kyc_verified: bool
    police_cleared: bool
    suspended: bool


class IdentityGateway(Protocol):
    def get_badges(self, user_id: uuid.UUID) -> UserBadgeStatusDTO: ...
    def public_profile(self, user_id: uuid.UUID) -> PublicProfileDTO: ...
    def phone_for_unlocked_party(self, user_id: uuid.UUID) -> str: ...
