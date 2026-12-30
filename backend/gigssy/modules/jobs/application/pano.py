"""Phase 3d: the 360° photo of the place (doc 10 Phase 3: "360° upload + unlock-gated read").

A client may attach ONE 360° photo to their job (their own ``job_360`` upload). Everyone sees
that a photo exists (``has_pano``: a reason to unlock), but only the client and freelancers
whose contact is UNLOCKED get a short-lived signed URL to view it: it shows the inside of a
home, like the address it belongs to (BR-06).
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Protocol

from gigssy.shared.kernel import Conflict, DomainError, Forbidden, NotFound

PANO_URL_TTL_SECONDS = 300  # long enough to load a large panorama, short enough not to share
REVEALED_STATUSES = frozenset({"unlocked", "completed", "no_show"})
OPEN_STATUSES = frozenset({"open", "filled", "in_progress"})


class PanoLocked(Forbidden):
    code = "PANO_LOCKED"


class ViewerSuspended(Forbidden):
    code = "ACCOUNT_SUSPENDED"


class MediaPort(Protocol):
    """Media's public gateway (wired by the composition root)."""

    def describe(self, media_id: uuid.UUID) -> Any: ...
    def signed_read_url(self, media_id: uuid.UUID, ttl_seconds: int = 60) -> str: ...


AccessLookup = Callable[[uuid.UUID, uuid.UUID], Any]  # (job_id, viewer) -> PanoAccess | None
PanoWriter = Callable[[uuid.UUID, uuid.UUID | None], None]


@dataclass(frozen=True)
class PanoUrl:
    url: str
    expires_in_seconds: int


@dataclass
class JobPano:
    access: AccessLookup
    write: PanoWriter
    media: MediaPort
    is_suspended: Callable[[uuid.UUID], bool]

    def attach(self, job_id: uuid.UUID, user_id: uuid.UUID, media_id: uuid.UUID) -> None:
        self._own_open_job(job_id, user_id)
        facts = self.media.describe(media_id)
        if facts is None or facts.owner_id != user_id:
            raise NotFound("media")  # not yours = doesn't exist, for you
        if facts.purpose != "job_360":
            raise DomainError("upload this photo with purpose job_360")
        if facts.status not in {"pending", "ready"}:
            raise Conflict(f"this upload is {facts.status}")
        self.write(job_id, media_id)

    def remove(self, job_id: uuid.UUID, user_id: uuid.UUID) -> None:
        self._own_open_job(job_id, user_id)
        self.write(job_id, None)

    def read(self, job_id: uuid.UUID, viewer_id: uuid.UUID) -> PanoUrl:
        a = self.access(job_id, viewer_id)
        if a is None:
            raise NotFound("job")
        if a.pano_media_id is None:
            raise NotFound("360 photo")
        if a.client_id != viewer_id and a.viewer_app_status not in REVEALED_STATUSES:
            raise PanoLocked("the 360° photo opens after you unlock the contact")
        if a.client_id != viewer_id and self.is_suspended(viewer_id):
            raise ViewerSuspended("your account is suspended")
        url = self.media.signed_read_url(a.pano_media_id, ttl_seconds=PANO_URL_TTL_SECONDS)
        return PanoUrl(url, PANO_URL_TTL_SECONDS)

    def _own_open_job(self, job_id: uuid.UUID, user_id: uuid.UUID) -> Any:
        a = self.access(job_id, user_id)
        if a is None:
            raise NotFound("job")
        if a.client_id != user_id:
            raise Forbidden("only the client who posted the job can change its photo")
        if a.status not in OPEN_STATUSES:
            raise Conflict(f"a {a.status} job can't be changed")
        return a
