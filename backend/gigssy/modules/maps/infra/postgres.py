"""Worker counts per map square. (Gigs per square come from the jobs module.)

The one place outside the admin reports that reads other modules' tables, and only reads:
alert spot (notify), account, role, ID check, notice and skills (identity) and last seen (chat)
must be true for the same person. Asking each module for lists of ids would send
thousands of ids around for every map move. Decision: docs/ARCHITECTURE.md, 22 Dec 2026.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import TYPE_CHECKING

from sqlalchemy import text

from gigssy.modules.maps.application.use_cases import Categories
from gigssy.modules.maps.domain.models import MIN_WORKERS, CellCount
from gigssy.shared.map_grid import IN_CELLS, CellRange, col_sql, near_box_sql, row_sql

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

ACTIVE_DAYS = 7

# Blocked people ARE counted, on purpose (owner, 22 Dec 2026): if a block changed the count, a
# client could block someone, watch a square drop and learn where that person is.
WORKER_COUNTS_SQL = f"""
SELECT cell_row, cell_col, count(*) AS workers
FROM (
    SELECT {row_sql("p.alert_location")} AS cell_row, {col_sql("p.alert_location")} AS cell_col
    FROM notify.preferences p
    JOIN identity.users u ON u.id = p.user_id
    JOIN chat.presence seen ON seen.user_id = p.user_id
    WHERE p.alert_location IS NOT NULL
      AND {near_box_sql("p.alert_location")}
      AND p.user_id <> :viewer
      AND u.status = 'active'
      AND u.kyc_status = 'verified'
      AND seen.last_seen_at > now() - make_interval(days => :active_days)
      AND EXISTS (SELECT 1 FROM identity.user_roles r
                  WHERE r.user_id = p.user_id AND r.role = 'freelancer')
      -- The privacy notice that tells workers about this count.
      AND EXISTS (SELECT 1 FROM identity.consents c
                  WHERE c.user_id = p.user_id AND c.purpose = 'privacy'
                    AND c.version = :notice AND c.withdrawn_at IS NULL)
      -- Same rule as gig alerts: no skills chosen = all categories.
      AND (CAST(:categories AS text[]) IS NULL
           OR NOT EXISTS (SELECT 1 FROM identity.user_skills k WHERE k.user_id = p.user_id)
           OR EXISTS (SELECT 1 FROM identity.user_skills k
                      WHERE k.user_id = p.user_id
                        AND k.category_code = ANY(CAST(:categories AS text[]))))
) spots
WHERE {IN_CELLS}
GROUP BY cell_row, cell_col
HAVING count(*) >= :min_workers
ORDER BY cell_row, cell_col
"""


def worker_counts_params(
    cells: CellRange, viewer: uuid.UUID, categories: Categories, notice: str
) -> dict[str, object]:
    return {
        **cells.sql_params(),
        "viewer": viewer,
        "categories": list(categories) if categories else None,
        "notice": notice,
        "active_days": ACTIVE_DAYS,
        "min_workers": MIN_WORKERS,
    }


@dataclass
class SqlWorkerCounts:
    """Implements ``WorkerCounts``."""

    session_factory: sessionmaker[Session]
    notice_version: str

    def count(self, cells: CellRange, viewer: uuid.UUID, categories: Categories) -> list[CellCount]:
        with self.session_factory() as s:
            rows = s.execute(
                text(WORKER_COUNTS_SQL),
                worker_counts_params(cells, viewer, categories, self.notice_version),
            )
            return [CellCount(r.cell_row, r.cell_col, r.workers) for r in rows]

    def sees_own_view(self, viewer: uuid.UUID) -> bool:
        with self.session_factory() as s:
            return bool(
                s.execute(
                    text(
                        "SELECT EXISTS (SELECT 1 FROM notify.preferences "
                        "WHERE user_id = :u AND alert_location IS NOT NULL)"
                    ),
                    {"u": viewer},
                ).scalar_one()
            )
