"""Production SQL repository template for Jobs (SELECT ... FOR UPDATE & PostGIS)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass

from gigssy.modules.jobs.application.use_cases import InMemoryJobs, InMemoryUoW
from gigssy.shared.kernel import GeoPoint

NEARBY_JOBS_SQL = """
SELECT j.id, j.title, j.category_code, j.pay_amount_paise, j.pay_unit,
       j.area_label, j.urgency, j.starts_at, j.ends_at, j.slots, j.filled_slots,
       ST_Distance(
           j.location, ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)::geography
       ) / 1000.0 AS distance_km,
       p.display_name AS client_name, p.id_verified, p.rating_avg
FROM jobs.jobs j
JOIN identity.public_profiles p ON p.id = j.client_id
WHERE j.status = 'open'
  AND ST_DWithin(j.location, ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)::geography, :radius_meters)
ORDER BY (j.urgency = 'urgent') DESC, (j.urgency = 'today') DESC, distance_km ASC
LIMIT :limit;
"""


@dataclass(frozen=True)
class NearbyQueryParams:
    point: GeoPoint
    radius_km: float = 10.0
    limit: int = 20
    category: str | None = None
    job_id_cursor: uuid.UUID | None = None


__all__ = ["InMemoryJobs", "InMemoryUoW", "NEARBY_JOBS_SQL", "NearbyQueryParams"]
