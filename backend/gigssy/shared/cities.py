"""Cities Gigssy is open in: ``kernel.cities``, reference data every module may read (doc 3)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING

from sqlalchemy import text

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker


@dataclass
class SqlCities:
    session_factory: sessionmaker[Session]

    def public_list(self) -> list[dict[str, object]]:
        """For /v1/meta: open cities by name, with their centre, so the phone can find the
        nearest one itself and its exact location never has to be sent for that."""
        with self.session_factory() as s:
            rows = s.execute(
                text(
                    "SELECT code, name, state, is_live, lat, lng FROM kernel.cities "
                    "WHERE is_live ORDER BY name"
                )
            ).mappings()
            return [dict(r) for r in rows]

    def nearest(self, lat: float, lng: float) -> str | None:
        """Code of the open city closest to a point. About 130 rows, so no index is needed."""
        with self.session_factory() as s:
            code = s.execute(
                text(
                    "SELECT code FROM kernel.cities WHERE is_live ORDER BY ST_Distance("
                    "ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography, "
                    "ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)::geography) LIMIT 1"
                ),
                {"lat": lat, "lng": lng},
            ).scalar_one_or_none()
        return None if code is None else str(code)
