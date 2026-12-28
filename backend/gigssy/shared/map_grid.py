"""The fixed world grid behind every count on a map (maps M4 and M5).

Shared by the modules that count things per square, so Python and SQL always agree on where a
square begins. Rows start at 90 south, columns at 180 west.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class CellRange:
    """Whole grid squares: every one the asked box touches."""

    size: float
    row_from: int
    row_to: int
    col_from: int
    col_to: int

    def sql_params(self) -> dict[str, float]:
        """For ``IN_BOX`` and ``row_sql`` / ``col_sql``."""
        size = self.size
        return {
            "size": size,
            "west": max(-180.0, (self.col_from - 1) * size - 180),
            "south": max(-90.0, (self.row_from - 1) * size - 90),
            "east": min(180.0, (self.col_to + 2) * size - 180),
            "north": min(90.0, (self.row_to + 2) * size - 90),
            "row_from": self.row_from,
            "row_to": self.row_to,
            "col_from": self.col_from,
            "col_to": self.col_to,
        }


def row_sql(column: str) -> str:
    return f"floor((ST_Y({column}::geometry) + 90) / CAST(:size AS float8))::int"


def col_sql(column: str) -> str:
    return f"floor((ST_X({column}::geometry) + 180) / CAST(:size AS float8))::int"


def near_box_sql(column: str) -> str:
    """Only narrows the search so a spatial index can be used. It is one square wider on each side
    because the edges of a geography box are curved; ``IN_CELLS`` decides."""
    return (
        f"ST_Intersects({column}, ST_MakeEnvelope(:west, :south, :east, :north, 4326)::geography)"
    )


IN_CELLS = "cell_row BETWEEN :row_from AND :row_to AND cell_col BETWEEN :col_from AND :col_to"
