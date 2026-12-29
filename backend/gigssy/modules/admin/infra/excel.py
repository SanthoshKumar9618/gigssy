"""Builds the Excel files of the console's "Excel reports" page (owner, 29 Dec 2026).

The rows are read and the download is written to the audit log in ONE transaction, so a copy
of people's data never leaves without a trace. Decrypting and building the file come after it,
so no database connection waits for them.

Every text goes in with ``write_string``: a name such as ``=HYPERLINK(...)`` stays a text and
can never run as a formula on the computer of whoever opens the file.
"""

from __future__ import annotations

import io
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Any
from zoneinfo import ZoneInfo

from sqlalchemy import text

from gigssy.modules.admin.infra.excel_data import ExportFilter, Sheet, query, sheets_for
from gigssy.shared.audit import AuditEntry, SqlAuditLog
from gigssy.shared.kernel import DomainError

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

    from gigssy.shared.auth import Caller

IST = ZoneInfo("Asia/Kolkata")
MAX_ROWS = 50_000  # per sheet: keeps one download within the API's memory
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

_FORMATS = {
    "time": "d mmm yyyy, h:mm am/pm",
    "month": "mmm yyyy",
    "rupees": "#,##0.00",
}


class ExportTooBig(DomainError):
    code = "EXPORT_TOO_BIG"


@dataclass(frozen=True)
class Decrypt:
    phone: Callable[[bytes], str]
    email: Callable[[bytes], str]


@dataclass(frozen=True)
class ExcelFile:
    name: str
    content: bytes
    rows: int


Rows = list[tuple[Any, ...]]


def _read(s: Session, sheet: Sheet, f: ExportFilter) -> Rows:
    sql, values = query(sheet, f)
    found = s.execute(text(f"{sql} LIMIT :max"), {**values, "max": MAX_ROWS + 1})
    rows = [tuple(r) for r in found]
    if len(rows) > MAX_ROWS:
        raise ExportTooBig(f"{sheet.title} has more than {MAX_ROWS:,} rows. Choose fewer days")
    return rows


def _cell(kind: str, value: Any, decrypt: Decrypt) -> Any:
    if value is None:
        return None
    if kind in ("phone", "email"):
        raw = bytes(value)  # empty once the account is erased
        return getattr(decrypt, kind)(raw) if raw else "(erased)"
    if kind == "rupees":
        return int(value) / 100
    if kind == "number":
        return float(value)
    if kind == "time":
        return value.astimezone(IST).replace(tzinfo=None)  # Excel knows no time zones
    if kind == "month":
        return value
    return str(value)


def _about(kind: str, f: ExportFilter, sheets: list[tuple[Sheet, Rows]], by: str) -> Rows:
    names = {"first_day": "From", "last_day": "To", "user_id": "Person (ID)"}
    lines: Rows = [
        ("Report", kind),
        ("Made on", f"{datetime.now(IST):%d %b %Y, %H:%M} (India time)"),
        ("Made by", by),
        *((names.get(k, k.capitalize()), str(v)) for k, v in f.used().items()),
        ("", ""),
        ("Sheet", "Rows"),
        *((sheet.title, f"{len(rows)}") for sheet, rows in sheets),
        ("", ""),
        ("Private", "This file holds people's personal data. Share it only with who needs it, "),
        ("", "and delete it when you are done. The download is in the audit log."),
    ]
    return lines


def build_workbook(
    kind: str, f: ExportFilter, sheets: list[tuple[Sheet, Rows]], decrypt: Decrypt, by: str
) -> bytes:
    from xlsxwriter import Workbook  # type: ignore[import-untyped, unused-ignore]

    out = io.BytesIO()
    book = Workbook(out, {"in_memory": True})
    head = book.add_format({"bold": True, "bg_color": "#F1E4DA", "bottom": 1})
    formats = {k: book.add_format({"num_format": v}) for k, v in _FORMATS.items()}
    for sheet, rows in sheets:
        page = book.add_worksheet(sheet.title)
        page.freeze_panes(1, 1)
        for x, c in enumerate(sheet.columns):
            page.write_string(0, x, c.title, head)
            page.set_column(x, x, max(c.width, 20 if c.kind == "time" else len(c.title) + 2))
        for y, row in enumerate(rows, start=1):
            for x, (c, value) in enumerate(zip(sheet.columns, row, strict=True)):
                cell = _cell(c.kind, value, decrypt)
                if cell is None:
                    continue
                if c.kind in ("time", "month"):
                    page.write_datetime(y, x, cell, formats[c.kind])
                elif c.kind in ("rupees", "number"):
                    page.write_number(y, x, cell, formats.get(c.kind))
                else:
                    page.write_string(y, x, cell)
        if rows:
            page.autofilter(0, 0, len(rows), len(sheet.columns) - 1)
    about = book.add_worksheet("About this file")
    about.set_column(0, 0, 28)
    about.set_column(1, 1, 70)
    for y, (left, right) in enumerate(_about(kind, f, sheets, by)):
        about.write_string(y, 0, left)
        about.write_string(y, 1, right)
    book.close()
    return out.getvalue()


def export_excel(
    session_factory: sessionmaker[Session],
    kind: str,
    f: ExportFilter,
    staff: Caller,
    decrypt: Decrypt,
) -> ExcelFile:
    with session_factory.begin() as s:
        # A year of rows takes longer than a page may (3 s); both end with this transaction.
        s.execute(text("SET LOCAL statement_timeout = 20000"))
        s.execute(text("SET LOCAL jit = off"))
        found = [(sheet, _read(s, sheet, f)) for sheet in sheets_for(kind, f)]
        by = s.execute(
            text("SELECT display_name FROM identity.users WHERE id = :id"), {"id": staff.user_id}
        ).scalar_one_or_none()
        total = sum(len(rows) for _, rows in found)
        SqlAuditLog(s).append(
            AuditEntry(
                staff.user_id,
                "staff",
                "export.excel",
                "user" if f.user_id else "excel_report",
                f.user_id,
                {
                    "report": kind,
                    "rows": total,
                    "filters": {k: str(v) for k, v in f.used().items() if k != "user_id"},
                },
                staff.ip,
            )
        )
    who = "person-" if f.user_id else ""
    return ExcelFile(
        f"gigssy-{who}{kind.replace('_', '-')}-{datetime.now(IST):%Y-%m-%d}.xlsx",
        build_workbook(kind, f, found, decrypt, by or "staff"),
        total,
    )
