"""Notifications bounded context: inbox items & daily push-cap / quiet-hours rules (BR-19)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import time

from gigssy.shared.kernel import DomainError


@dataclass
class NotificationPreferences:
    user_id: uuid.UUID
    push_enabled: bool = True
    job_alert_radius_km: int = 5
    quiet_from: time | None = None
    quiet_to: time | None = None
    max_job_pushes_per_day: int = 20

    def __post_init__(self) -> None:
        if not 1 <= self.job_alert_radius_km <= 25:
            raise DomainError("job_alert_radius_km must be 1..25")

    def can_send_job_push(self, local_ist_time: time, sent_today: int) -> bool:
        if not self.push_enabled or sent_today >= self.max_job_pushes_per_day:
            return False
        if self.quiet_from and self.quiet_to:
            if self.quiet_from <= self.quiet_to:
                if self.quiet_from <= local_ist_time <= self.quiet_to:
                    return False
            elif local_ist_time >= self.quiet_from or local_ist_time <= self.quiet_to:
                return False
        return True
