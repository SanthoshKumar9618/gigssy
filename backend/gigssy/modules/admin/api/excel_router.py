"""Excel downloads for the console (owner, 29 Dec 2026). Admins only, every one audited."""

from __future__ import annotations

import datetime as dt
import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel, Field

from gigssy.modules.admin.infra.excel import XLSX, Decrypt, export_excel
from gigssy.modules.admin.infra.excel_data import REPORT_SHEETS, ExportFilter, sheets_for
from gigssy.shared.auth import Caller, CurrentStaff, current_staff
from gigssy.shared.kernel import DomainError, Forbidden

router = APIRouter(
    prefix="/admin/v1/excel", tags=["admin: excel"], dependencies=[Depends(current_staff)]
)

Kind = Literal[
    "monthly", "monthly_jobs", "users", "jobs", "applications", "payments", "refunds",
    "id_checks", "reports",
    "disputes", "no_shows", "suspensions", "ratings", "all",
]  # fmt: skip
FilterName = Literal["status", "city", "category", "user_id"]


class WrongFilter(DomainError):
    code = "EXPORT_FILTER"


class ExcelReportOut(BaseModel):
    kind: Kind
    filters: list[FilterName] = Field(description="Besides the days, which every report has")
    statuses: list[str]
    date_label: str = Field(description="What the days mean: Posted, Joined, ...")


def _admin(staff: Caller) -> Caller:
    if "admin" not in staff.roles:
        raise Forbidden("only admins can download reports")
    return staff


def _filters(kind: str) -> list[FilterName]:
    """Only what every sheet of the file has: a sheet must never ignore a filter in silence.
    ``all`` can be about one person; it then leaves out the totals per month."""
    if kind == "all":
        return ["user_id"]
    names: tuple[FilterName, ...] = ("status", "city", "category", "user_id")
    return [n for n in names if all(s.accepts(n) for s in REPORT_SHEETS[kind])]


@router.get("", response_model=list[ExcelReportOut])
def list_reports(staff: CurrentStaff) -> list[ExcelReportOut]:
    """Admin only. The reports there are, and the filters each one takes."""
    _admin(staff)
    return [
        ExcelReportOut.model_validate(
            {
                "kind": kind,
                "filters": _filters(kind),
                "statuses": list(sheets[0].statuses),
                "date_label": sheets[0].at_label if len(sheets) == 1 else "Date",
            }
        )
        for kind, sheets in REPORT_SHEETS.items()
    ]


@router.post("/{kind}", response_class=Response, responses={200: {"content": {XLSX: {}}}})
def download(
    kind: Kind,
    request: Request,
    staff: CurrentStaff,
    first_day: Annotated[dt.date | None, Query(description="Day in India, included")] = None,
    last_day: Annotated[dt.date | None, Query(description="Day in India, included")] = None,
    status: Annotated[str | None, Query(max_length=30)] = None,
    city: Annotated[str | None, Query(pattern=r"^[A-Z]{3}$")] = None,
    category: Annotated[str | None, Query(pattern=r"^[a-z_]{2,32}$")] = None,
    user_id: uuid.UUID | None = None,
) -> Response:
    """Admin only. An .xlsx with full names, mobile numbers and emails. A POST, because the
    download itself is written to the audit log. 422 ``EXPORT_TOO_BIG``: choose fewer days;
    422 ``EXPORT_FILTER``: this report has no such filter or status."""
    s = _admin(staff)
    f = ExportFilter(first_day, last_day, status, city, category, user_id)
    allowed = {"first_day", "last_day", *_filters(kind)}
    if wrong := [name for name in f.used() if name not in allowed]:
        raise WrongFilter(f"the {kind} report has no filter {', '.join(wrong)}")
    if status and status not in sheets_for(kind, f)[0].statuses:
        raise WrongFilter(f"the {kind} report has no status {status}")
    if first_day and last_day and first_day > last_day:
        raise WrongFilter("the first day is after the last day")
    identity = request.app.state.container.identity
    file = export_excel(
        identity.session_factory,
        kind,
        f,
        s,
        Decrypt(identity.cipher.decrypt, identity.email_cipher.decrypt),
    )
    return Response(
        file.content,
        media_type=XLSX,
        headers={
            "Content-Disposition": f'attachment; filename="{file.name}"',
            "X-Export-Rows": str(file.rows),
            "Cache-Control": "no-store",
        },
    )
