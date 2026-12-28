"""What the System health and Settings pages show. The composition root fills these in, because
the values belong to other modules and to the server's settings."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal


@dataclass(frozen=True)
class Integration:
    """An outside service. ``state``: 'live' = real account set up; 'test' = a local stand-in or
    the provider's test mode; 'off' = nothing set up."""

    key: Literal[
        "payments", "codes", "push", "storage", "id_check", "maps", "redis", "error_tracking"
    ]
    provider: str
    state: Literal["live", "test", "off"]


@dataclass(frozen=True)
class Rules:
    """The numbers the whole platform follows, read from the code that enforces them."""

    no_show_limit: int
    no_show_window_days: int
    apply_pause_days: int
    auto_hide_reporters: int
    auto_hide_window_hours: int
    kyc_image_seconds: int
    rating_window_hours: int
    default_alert_km: int
    draft_days: int
    deletion_undo_days: int
    terms_version: str
    min_app_version: str
    code_channel: str
    support_email: str | None
    support_phone: str | None
    support_reply_hours: int | None
