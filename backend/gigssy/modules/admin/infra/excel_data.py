"""What each Excel report contains (owner, 29 Dec 2026): one ``Sheet`` per kind of record.

Like ``kpis.py`` these are read-only reports across module schemas; nothing depends on them.
A sheet names its columns and, for each filter it understands, one fixed SQL condition. The
values always travel as bound parameters, never inside the SQL text.

Left out on purpose: chat messages, ID photos and ID digits, exact gig addresses and home
addresses. Days and months are calendar days in India.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field, fields
from datetime import date
from typing import Any


@dataclass(frozen=True)
class ExportFilter:
    first_day: date | None = None  # both days included
    last_day: date | None = None
    status: str | None = None
    city: str | None = None
    category: str | None = None
    user_id: uuid.UUID | None = None

    def used(self) -> dict[str, Any]:
        return {f.name: v for f in fields(self) if (v := getattr(self, f.name)) is not None}


@dataclass(frozen=True)
class Column:
    title: str
    # text | number | rupees (from paise) | time | month | phone | email (both encrypted)
    kind: str = "text"
    width: int = 16


@dataclass(frozen=True)
class Sheet:
    key: str
    title: str
    columns: list[Column]
    sql: str  # with {where}; selects exactly the columns, in order
    at: str  # the time the date filter looks at
    at_label: str  # the same, for people
    statuses: tuple[str, ...] = ()
    where: dict[str, str] = field(default_factory=dict)  # filter name -> condition

    def accepts(self, name: str) -> bool:
        return name in ("first_day", "last_day") or name in self.where


def _c(title: str, kind: str = "text", width: int = 16) -> Column:
    return Column(title, kind, width)


_ID = _c("ID", width=38)
_JOB_WHERE = {
    "status": "j.status = :status",
    "city": "j.city_code = :city",
    "category": "j.category_code = :category",
}

USERS = Sheet(
    key="users",
    title="Users",
    at="u.created_at",
    at_label="Joined",
    statuses=("active", "suspended", "deletion_pending", "deleted"),
    where={
        "status": "u.status = :status",
        "city": "u.home_city_code = :city",
        "category": "EXISTS (SELECT 1 FROM identity.user_skills k "
        "WHERE k.user_id = u.id AND k.category_code = :category)",
        "user_id": "u.id = :user_id",
    },
    columns=[
        _c("Name", width=26), _c("Name on ID", width=26), _c("Mobile", "phone"),
        _c("Mobile checked"), _c("Email", "email", 30), _c("Account"), _c("ID check"),
        _c("Roles", width=20), _c("City"), _c("Skills", width=30), _c("Rating", "number"),
        _c("Reviews", "number"), _c("Gigs done", "number"), _c("Gigs posted", "number"),
        _c("Plan until", "time"), _c("Joined", "time"), _ID,
    ],
    sql="""
        SELECT u.display_name,
               (SELECT v.verified_name FROM trust.kyc_submissions v
                 WHERE v.user_id = u.id AND v.status = 'approved'
                 ORDER BY v.decided_at DESC LIMIT 1),
               u.phone_enc, CASE WHEN u.phone_verified THEN 'yes' ELSE 'no' END, c.email_enc,
               u.status, u.kyc_status,
               (SELECT string_agg(r.role, ', ' ORDER BY r.role) FROM identity.user_roles r
                 WHERE r.user_id = u.id),
               t.name,
               (SELECT string_agg(g.name, ', ' ORDER BY g.name) FROM identity.user_skills k
                 JOIN kernel.categories g ON g.code = k.category_code WHERE k.user_id = u.id),
               u.rating_avg, u.rating_count, u.jobs_done,
               (SELECT count(*) FROM jobs.jobs j WHERE j.client_id = u.id),
               p.access_until, u.created_at, u.id
        FROM identity.users u
        LEFT JOIN identity.credentials c ON c.user_id = u.id
        LEFT JOIN kernel.cities t ON t.code = u.home_city_code
        LEFT JOIN payments.plan_access p ON p.user_id = u.id
        WHERE {where} ORDER BY u.created_at DESC, u.id""",
)  # fmt: skip

JOBS = Sheet(
    key="jobs",
    title="Jobs",
    at="j.created_at",
    at_label="Posted",
    statuses=("open", "filled", "in_progress", "completed", "cancelled", "expired"),
    where={**_JOB_WHERE, "user_id": "j.client_id = :user_id"},
    columns=[
        _c("Title", width=34), _c("Category", width=20), _c("City"), _c("Area", width=20),
        _c("Status"), _c("Client", width=26), _c("Client mobile", "phone"), _c("Pay (₹)", "rupees"),
        _c("Pay per"), _c("Places", "number"), _c("Hired", "number"), _c("Applied", "number"),
        _c("Starts", "time"), _c("Ends", "time"), _c("Posted", "time"), _c("Completed", "time"),
        _c("Cancelled", "time"), _ID,
    ],
    sql="""
        SELECT j.title, g.name, t.name, j.area_label, j.status, u.display_name, u.phone_enc,
               j.pay_amount_paise, j.pay_unit, j.slots, j.filled_slots, j.applications_count,
               j.starts_at, j.ends_at, j.created_at, j.completed_at, j.cancelled_at, j.id
        FROM jobs.jobs j
        JOIN identity.users u ON u.id = j.client_id
        JOIN kernel.categories g ON g.code = j.category_code
        JOIN kernel.cities t ON t.code = j.city_code
        WHERE {where} ORDER BY j.created_at DESC, j.id""",
)  # fmt: skip

APPLICATIONS = Sheet(
    key="applications",
    title="Applications",
    at="a.created_at",
    at_label="Applied",
    statuses=(
        "pending", "accepted", "declined", "withdrawn", "unlocked", "completed", "no_show",
        "cancelled",
    ),
    where={
        **_JOB_WHERE,
        "status": "a.status = :status",
        "user_id": "(a.freelancer_id = :user_id OR j.client_id = :user_id)",
    },
    columns=[
        _c("Job", width=34), _c("Category", width=20), _c("City"), _c("Worker", width=26),
        _c("Worker mobile", "phone"), _c("Client", width=26), _c("Client mobile", "phone"),
        _c("Application"), _c("Job status"), _c("Applied", "time"), _c("Decided", "time"),
        _c("Contact opened", "time"), _c("Arrived", "time"), _c("Pay received", "time"),
        _c("Job starts", "time"), _c("Job ID", width=38), _ID,
    ],
    sql="""
        SELECT j.title, g.name, t.name, w.display_name, w.phone_enc, u.display_name, u.phone_enc,
               a.status, j.status, a.created_at, a.decided_at, a.unlocked_at, a.arrived_at,
               a.pay_received_at, j.starts_at, j.id, a.id
        FROM jobs.applications a
        JOIN jobs.jobs j ON j.id = a.job_id
        JOIN identity.users w ON w.id = a.freelancer_id
        JOIN identity.users u ON u.id = j.client_id
        JOIN kernel.categories g ON g.code = j.category_code
        JOIN kernel.cities t ON t.code = j.city_code
        WHERE {where} ORDER BY a.created_at DESC, a.id""",
)  # fmt: skip

PAYMENTS = Sheet(
    key="payments",
    title="Payments",
    at="o.created_at",
    at_label="Ordered",
    statuses=("created", "paid", "failed", "expired", "refunded", "partially_refunded"),
    where={"status": "o.status = :status", "user_id": "o.user_id = :user_id"},
    columns=[
        _c("Person", width=26), _c("Mobile", "phone"), _c("For"), _c("Amount (₹)", "rupees"),
        _c("GST inside (₹)", "rupees"), _c("Plan days", "number"), _c("Status"),
        _c("Refunded (₹)", "rupees"), _c("Paid through"), _c("Method", width=18),
        _c("Ordered", "time"), _c("Paid", "time"), _c("Gateway order", width=38),
        _c("Gateway payment", width=30), _ID,
    ],
    sql="""
        SELECT u.display_name, u.phone_enc,
               CASE o.kind WHEN 'subscription' THEN 'plan' ELSE o.kind END,
               o.amount_paise, o.tax_paise, o.period_days, o.status,
               (SELECT sum(r.amount_paise) FROM payments.refunds r
                 JOIN payments.payments y ON y.id = r.payment_id
                 WHERE y.order_id = o.id AND r.status = 'processed'),
               o.gateway,
               (SELECT string_agg(DISTINCT y.method, ', ') FROM payments.payments y
                 WHERE y.order_id = o.id),
               o.created_at, o.paid_at, o.gateway_order_id,
               (SELECT string_agg(y.gateway_payment_id, ', ') FROM payments.payments y
                 WHERE y.order_id = o.id),
               o.id
        FROM payments.orders o JOIN identity.users u ON u.id = o.user_id
        WHERE {where} ORDER BY o.created_at DESC, o.id""",
)  # fmt: skip

REFUNDS = Sheet(
    key="refunds",
    title="Refunds",
    at="r.created_at",
    at_label="Asked for",
    statuses=("requested", "approved", "processed", "failed", "rejected"),
    where={"status": "r.status = :status", "user_id": "o.user_id = :user_id"},
    columns=[
        _c("Person", width=26), _c("Mobile", "phone"), _c("Amount (₹)", "rupees"), _c("Reason"),
        _c("Status"), _c("Source"), _c("Asked for", "time"), _c("Paid back", "time"),
        _c("Gateway refund", width=30), _c("Order ID", width=38), _ID,
    ],
    sql="""
        SELECT u.display_name, u.phone_enc, r.amount_paise, r.reason, r.status, r.source,
               r.created_at, r.processed_at, r.gateway_refund_id, o.id, r.id
        FROM payments.refunds r
        JOIN payments.payments y ON y.id = r.payment_id
        JOIN payments.orders o ON o.id = y.order_id
        JOIN identity.users u ON u.id = o.user_id
        WHERE {where} ORDER BY r.created_at DESC, r.id""",
)  # fmt: skip

ID_CHECKS = Sheet(
    key="id_checks",
    title="ID checks",
    at="k.submitted_at",
    at_label="Sent",
    statuses=("pending", "in_review", "approved", "rejected", "superseded"),
    where={"status": "k.status = :status", "user_id": "k.user_id = :user_id"},
    columns=[
        _c("Name", width=26), _c("Name on ID", width=26), _c("Mobile", "phone"), _c("ID type"),
        _c("How"), _c("Status"), _c("Refused because", width=22), _c("Decided by", width=26),
        _c("Sent", "time"), _c("Decided", "time"), _ID,
    ],
    sql="""
        SELECT u.display_name, k.verified_name, u.phone_enc, k.id_type,
               CASE k.method WHEN 'hosted' THEN 'DigiLocker' ELSE 'photos' END,
               k.status, k.reject_reason, COALESCE(s.display_name, k.decided_by),
               k.submitted_at, k.decided_at, k.id
        FROM trust.kyc_submissions k
        JOIN identity.users u ON u.id = k.user_id
        LEFT JOIN identity.users s ON s.id = k.reviewer_id
        WHERE {where} ORDER BY k.submitted_at DESC, k.id""",
)  # fmt: skip

REPORTS = Sheet(
    key="reports",
    title="Reports",
    at="r.created_at",
    at_label="Reported",
    statuses=("open", "actioned", "dismissed"),
    where={
        "status": "r.status = :status",
        "user_id": "(r.reported_user_id = :user_id OR r.reporter_id = :user_id)",
    },
    columns=[
        _c("Reported person", width=26), _c("Their mobile", "phone"), _c("Reported by", width=26),
        _c("Reporter mobile", "phone"), _c("Reason"), _c("Details", width=50),
        _c("Job", width=34), _c("Status"), _c("Decided by", width=26), _c("Reported", "time"),
        _c("Decided", "time"), _ID,
    ],
    sql="""
        SELECT u.display_name, u.phone_enc, b.display_name, b.phone_enc, r.reason, r.details,
               j.title, r.status, s.display_name, r.created_at, r.resolved_at, r.id
        FROM safety.reports r
        JOIN identity.users u ON u.id = r.reported_user_id
        JOIN identity.users b ON b.id = r.reporter_id
        LEFT JOIN identity.users s ON s.id = r.resolved_by
        LEFT JOIN jobs.jobs j ON j.id = r.job_id
        WHERE {where} ORDER BY r.created_at DESC, r.id""",
)  # fmt: skip

DISPUTES = Sheet(
    key="disputes",
    title="Disputes",
    at="d.created_at",
    at_label="Opened",
    statuses=("open", "waiting", "resolved"),
    where={
        "status": "d.status = :status",
        "user_id": "(d.opened_by = :user_id OR d.against_id = :user_id)",
    },
    columns=[
        _c("Case"), _c("Opened by", width=26), _c("Their mobile", "phone"), _c("As"),
        _c("About", width=26), _c("Other mobile", "phone"), _c("Job", width=34), _c("Problem"),
        _c("Status"), _c("Result"), _c("Decided by", width=26), _c("Opened", "time"),
        _c("Decided", "time"), _ID,
    ],
    sql="""
        SELECT 'GIG-' || d.case_no, u.display_name, u.phone_enc, d.opened_as, b.display_name,
               b.phone_enc, j.title, d.kind, d.status, d.outcome, s.display_name, d.created_at,
               d.decided_at, d.id
        FROM safety.disputes d
        JOIN identity.users u ON u.id = d.opened_by
        LEFT JOIN identity.users b ON b.id = d.against_id
        LEFT JOIN identity.users s ON s.id = d.decided_by
        LEFT JOIN jobs.jobs j ON j.id = d.job_id
        WHERE {where} ORDER BY d.created_at DESC, d.id""",
)  # fmt: skip

NO_SHOWS = Sheet(
    key="no_shows",
    title="No-shows",
    at="n.created_at",
    at_label="Recorded",
    where={
        "city": "j.city_code = :city",
        "category": "j.category_code = :category",
        "user_id": "(n.user_id = :user_id OR j.client_id = :user_id)",
    },
    columns=[
        _c("Who", width=26), _c("Mobile", "phone"), _c("Was the"), _c("Job", width=34),
        _c("Client", width=26), _c("Counts"), _c("Removed because", width=40),
        _c("Recorded", "time"), _c("Removed", "time"), _ID,
    ],
    sql="""
        SELECT u.display_name, u.phone_enc,
               CASE WHEN n.kind = 'no_show' THEN 'worker' ELSE 'client' END,
               j.title, b.display_name,
               CASE WHEN n.voided_at IS NULL THEN 'yes' ELSE 'no' END, n.void_note,
               n.created_at, n.voided_at, n.id
        FROM safety.strikes n
        JOIN identity.users u ON u.id = n.user_id
        LEFT JOIN jobs.jobs j ON j.id = n.job_id
        LEFT JOIN identity.users b ON b.id = j.client_id
        WHERE {where} ORDER BY n.created_at DESC, n.id""",
)  # fmt: skip

SUSPENSIONS = Sheet(
    key="suspensions",
    title="Suspensions",
    at="x.starts_at",
    at_label="Started",
    where={"user_id": "x.user_id = :user_id"},
    columns=[
        _c("Person", width=26), _c("Mobile", "phone"), _c("Reason", width=40), _c("Source"),
        _c("By", width=26), _c("Started", "time"), _c("Ends", "time"), _c("Lifted", "time"), _ID,
    ],
    sql="""
        SELECT u.display_name, u.phone_enc, x.reason, x.source, s.display_name, x.starts_at,
               x.ends_at, x.lifted_at, x.id
        FROM safety.suspensions x
        JOIN identity.users u ON u.id = x.user_id
        LEFT JOIN identity.users s ON s.id = x.created_by
        WHERE {where} ORDER BY x.starts_at DESC, x.id""",
)  # fmt: skip

RATINGS = Sheet(
    key="ratings",
    title="Ratings",
    at="r.created_at",
    at_label="Rated",
    where={"user_id": "(r.ratee_id = :user_id OR r.rater_id = :user_id)"},
    columns=[
        _c("Rated person", width=26), _c("Rated by", width=26), _c("Job", width=34),
        _c("Stars", "number"), _c("Comment", width=50), _c("Staff decision"),
        _c("Rated", "time"), _ID,
    ],
    sql="""
        SELECT u.display_name, b.display_name, j.title, r.stars, r.comment, r.moderation,
               r.created_at, r.id
        FROM reviews.ratings r
        JOIN identity.users u ON u.id = r.ratee_id
        JOIN identity.users b ON b.id = r.rater_id
        LEFT JOIN jobs.jobs j ON j.id = r.job_id
        WHERE {where} ORDER BY r.created_at DESC, r.id""",
)  # fmt: skip


# ---------------------------------------------------------------- per month
def _month(column: str) -> str:
    return f"date_trunc('month', {column} AT TIME ZONE 'Asia/Kolkata')::date"


def _count(source: str, at: str, name: str, value: str = "count(*)", more: str = "true") -> str:
    """One number per month, as (month, name, n) rows; the days filter is the same everywhere."""
    days = "days_" + at.replace(".", "_")  # filled in by ``_DayConditions``
    return (
        f"SELECT {_month(at)} AS month, '{name}' AS name, {value} AS n "
        f"FROM {source} WHERE {more} AND {{{days}}} GROUP BY 1"
    )


_HIRED = "('accepted','unlocked','completed','no_show')"
_FREE = "('credit','plan')"  # orders that brought no money
_MONTH_NUMBERS: list[tuple[str, str, str]] = [  # (title, kind, rows)
    ("Jobs posted", "number", _count("jobs.jobs j", "j.created_at", "posted")),
    ("Jobs completed", "number", _count("jobs.jobs j", "j.completed_at", "completed")),
    ("Jobs cancelled", "number", _count("jobs.jobs j", "j.cancelled_at", "cancelled")),
    ("Applications", "number", _count("jobs.applications a", "a.created_at", "applied")),
    (
        "Workers hired",
        "number",
        _count("jobs.applications a", "a.decided_at", "hired", more=f"a.status IN {_HIRED}"),
    ),
    (
        "No-shows",
        "number",
        _count(
            "safety.strikes n",
            "n.created_at",
            "no_shows",
            more="n.kind = 'no_show' AND n.voided_at IS NULL",
        ),
    ),
    ("New accounts", "number", _count("identity.users u", "u.created_at", "accounts")),
    ("Reports", "number", _count("safety.reports r", "r.created_at", "reports")),
    (
        "Plans paid (₹)",
        "rupees",
        _count(
            "payments.orders o", "o.paid_at", "plans", "sum(o.amount_paise)",
            f"o.kind = 'subscription' AND o.gateway NOT IN {_FREE}",
        ),
    ),
    (
        "Boosts paid (₹)",
        "rupees",
        _count(
            "payments.orders o", "o.paid_at", "boosts", "sum(o.amount_paise)", "o.kind = 'boost'"
        ),
    ),
    (
        "Contacts paid (₹)",
        "rupees",
        _count(
            "payments.orders o", "o.paid_at", "unlocks", "sum(o.amount_paise)",
            f"o.kind = 'unlock' AND o.gateway NOT IN {_FREE}",
        ),
    ),
    (
        "Refunded (₹)",
        "rupees",
        _count(
            "payments.refunds r", "r.processed_at", "refunded", "sum(r.amount_paise)",
            "r.status = 'processed'",
        ),
    ),
]  # fmt: skip

_NAMES = [rows.split(" AS month, '")[1].split("'")[0] for _, _, rows in _MONTH_NUMBERS]

MONTHLY = Sheet(
    key="monthly",
    title="Month by month",
    at="",
    at_label="Month",
    columns=[_c("Month", "month"), *(_c(t, k, 17) for t, k, _ in _MONTH_NUMBERS)],
    sql="SELECT month, "
    + ", ".join(f"COALESCE(sum(n) FILTER (WHERE name = '{n}'), 0)" for n in _NAMES)
    + " FROM ("
    + " UNION ALL ".join(rows for _, _, rows in _MONTH_NUMBERS)
    + ") x GROUP BY month ORDER BY month DESC",
)

MONTHLY_JOBS = Sheet(
    key="monthly_jobs",
    title="Jobs by month and category",
    at="j.created_at",
    at_label="Posted",
    where={"city": _JOB_WHERE["city"], "category": _JOB_WHERE["category"]},
    columns=[
        _c("Month posted", "month"), _c("City"), _c("Category", width=22), _c("Posted", "number"),
        _c("Completed", "number"), _c("Cancelled", "number"), _c("Nobody hired", "number"),
        _c("Still running", "number"), _c("Applications", "number"), _c("Workers hired", "number"),
    ],
    sql=f"""
        SELECT {_month("j.created_at")}, t.name, g.name, count(*),
               count(*) FILTER (WHERE j.status = 'completed'),
               count(*) FILTER (WHERE j.status = 'cancelled'),
               count(*) FILTER (WHERE j.status = 'expired'),
               count(*) FILTER (WHERE j.status IN ('open','filled','in_progress')),
               sum(j.applications_count), sum(j.filled_slots)
        FROM jobs.jobs j
        JOIN kernel.categories g ON g.code = j.category_code
        JOIN kernel.cities t ON t.code = j.city_code
        WHERE {{where}} GROUP BY 1, 2, 3 ORDER BY 1 DESC, 2, 3""",
)  # fmt: skip

RECORDS = [
    USERS, JOBS, APPLICATIONS, PAYMENTS, REFUNDS, ID_CHECKS, REPORTS, DISPUTES, NO_SHOWS,
    SUSPENSIONS, RATINGS,
]  # fmt: skip

# What can be asked for -> the sheets in the file.
REPORT_SHEETS: dict[str, list[Sheet]] = {
    "monthly": [MONTHLY, MONTHLY_JOBS],
    "monthly_jobs": [MONTHLY_JOBS],
    **{s.key: [s] for s in RECORDS},
    "all": [MONTHLY, MONTHLY_JOBS, *RECORDS],
}


def sheets_for(kind: str, f: ExportFilter) -> list[Sheet]:
    """One person's file has their records only: totals per month say nothing about them."""
    sheets = REPORT_SHEETS[kind]
    return [s for s in sheets if s.accepts("user_id")] if f.user_id and kind == "all" else sheets


def _days(column: str, f: ExportFilter) -> str:
    parts = [f"{column} IS NOT NULL"]
    if f.first_day:
        parts.append(f"{column} >= CAST(:first_day AS date)::timestamp AT TIME ZONE 'Asia/Kolkata'")
    if f.last_day:
        parts.append(
            f"{column} < (CAST(:last_day AS date) + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'"
        )
    return " AND ".join(parts)


class _DayConditions(dict[str, str]):
    """Fills ``{days_o_paid_at}`` in the month query with that column's condition."""

    def __init__(self, f: ExportFilter) -> None:
        super().__init__()
        self._f = f

    def __missing__(self, key: str) -> str:
        alias, column = key.removeprefix("days_").split("_", 1)
        return _days(f"{alias}.{column}", self._f)


def query(sheet: Sheet, f: ExportFilter) -> tuple[str, dict[str, Any]]:
    """The sheet's SQL and its bound values. A filter it doesn't have is the caller's mistake
    (refused earlier); it must never be dropped in silence."""
    used = f.used()
    unknown = [name for name in used if not sheet.accepts(name)]
    if unknown:
        raise ValueError(f"{sheet.key} has no filter {unknown}")
    if not sheet.at:  # month by month: each number has its own date column
        return sheet.sql.format_map(_DayConditions(f)), used
    parts = [_days(sheet.at, f), *(sheet.where[n] for n in used if n in sheet.where)]
    return sheet.sql.format(where=" AND ".join(parts)), used
