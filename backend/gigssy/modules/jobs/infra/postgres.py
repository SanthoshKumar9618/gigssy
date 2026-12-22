"""Postgres adapters for Jobs (doc 4: jobs.jobs, jobs.applications; PostGIS feed).

Write side: ``SqlJobs`` loads the Job aggregate with ``SELECT ... FOR UPDATE`` (doc 4 locking:
"accept applicant -> pessimistic row lock"), so two clients accepting the last slot at the same
moment are serialised: one wins, the other sees the new state and gets SLOTS_FULL.

Read side (doc 7 "lightweight CQRS"): screens (feed, details, lists) are plain SQL returning
DTOs, never aggregates. The feed may read ``identity.public_profiles``, the one cross-module
read model doc 2 explicitly allows.
"""

from __future__ import annotations

import base64
import json
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from gigssy.modules.jobs import ApplicationFactsDTO, JobFactsDTO
from gigssy.modules.jobs.domain.models import (
    AlreadyApplied,
    Application,
    ApplicationStatus,
    Job,
    JobStatus,
    NotJobOwner,
    PayUnit,
    Urgency,
)
from gigssy.shared.audit import SqlAuditLog
from gigssy.shared.db import like_contains
from gigssy.shared.idempotency import SqlRequestKeys
from gigssy.shared.kernel import DomainError, GeoPoint, Money, NotFound
from gigssy.shared.sql_outbox import SqlOutbox

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

    from gigssy.modules.jobs.application.use_cases import AddressCipher

_POINT = "ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)::geography"
_JOB_COLUMNS = """
    id, client_id, category_code, city_code, title, description, pay_amount_paise, pay_unit,
    pay_note, starts_at, ends_at, slots, filled_slots, status, urgency, area_label,
    address_enc, pano_media_id, version, cancelled_at, completed_at,
    ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng
"""
# Applications whose holder may see the exact address and pin (BR-06).
REVEALED_STATUSES = ("unlocked", "completed", "no_show")


# ================================================================ write side
class SqlJobs:
    def __init__(self, session: Session) -> None:
        self._s = session
        self._loaded: set[uuid.UUID] = set()

    def get_for_update(self, job_id: uuid.UUID) -> Job:
        row = (
            self._s.execute(
                text(f"SELECT {_JOB_COLUMNS} FROM jobs.jobs WHERE id = :id FOR UPDATE"),
                {"id": job_id},
            )
            .mappings()
            .first()
        )
        if row is None:
            raise NotFound("job")
        apps = self._s.execute(
            text(
                "SELECT id, job_id, freelancer_id, status, note, created_at, decided_at, "
                "unlocked_at FROM jobs.applications WHERE job_id = :id"
            ),
            {"id": job_id},
        ).mappings()
        job = Job(
            id=row["id"],
            client_id=row["client_id"],
            category=row["category_code"],
            pay=Money(int(row["pay_amount_paise"])),
            slots=int(row["slots"]),
            starts_at=row["starts_at"],
            ends_at=row["ends_at"],
            status=JobStatus(row["status"]),
            version=int(row["version"]),
            city_code=row["city_code"],
            title=row["title"],
            area_label=row["area_label"],
            urgency=Urgency(row["urgency"]),
            pay_unit=PayUnit(row["pay_unit"]),
            description=row["description"],
            location=GeoPoint(float(row["lat"]), float(row["lng"])),
            address_enc=bytes(row["address_enc"]),
            pay_note=row["pay_note"],
            pano_media_id=row["pano_media_id"],
            cancelled_at=row["cancelled_at"],
            completed_at=row["completed_at"],
        )
        for a in apps:
            job.applications[a["id"]] = Application(
                id=a["id"],
                job_id=a["job_id"],
                freelancer_id=a["freelancer_id"],
                status=ApplicationStatus(a["status"]),
                decided_at=a["decided_at"],
                unlocked_at=a["unlocked_at"],
                note=a["note"],
                created_at=a["created_at"],
            )
        self._loaded.add(job.id)
        return job

    def job_id_for_application(self, application_id: uuid.UUID) -> uuid.UUID:
        job_id = self._s.execute(
            text("SELECT job_id FROM jobs.applications WHERE id = :id"), {"id": application_id}
        ).scalar_one_or_none()
        if job_id is None:
            raise NotFound("application")
        result: uuid.UUID = job_id
        return result

    def save(self, job: Job) -> None:
        try:
            with self._s.begin_nested():  # a constraint error can't poison the transaction
                if job.id in self._loaded:
                    self._update(job)
                else:
                    self._insert(job)
                    self._loaded.add(job.id)
                self._save_applications(job)
        except IntegrityError as exc:
            msg = str(exc.orig)
            if "jobs_category_code_fkey" in msg:
                raise DomainError(f"unknown category {job.category!r}") from exc
            if "jobs_city_code_fkey" in msg:
                raise DomainError(f"unknown city {job.city_code!r}") from exc
            if "applications_job_id_freelancer_id_key" in msg:
                raise AlreadyApplied("already applied") from exc
            raise

    def _fields(self, job: Job, status: JobStatus) -> dict[str, Any]:
        return {
            "id": job.id,
            "status": status.value,
            "filled_slots": job.filled_slots,
            "applications_count": len(job.applications),
            "urgency": job.urgency.value,
            "cancelled_at": job.cancelled_at,
            "completed_at": job.completed_at,
        }

    def _update(self, job: Job) -> None:
        # The jobs_transition trigger only accepts single steps, and the row's CHECKs must hold
        # after every UPDATE, so each step is written together with the slot counts.
        steps = job.pull_status_path() or [job.status]
        for step in steps:
            self._s.execute(
                text(
                    """
                    UPDATE jobs.jobs SET status = :status, filled_slots = :filled_slots,
                        applications_count = :applications_count, urgency = :urgency,
                        cancelled_at = :cancelled_at, completed_at = :completed_at,
                        version = version + 1
                    WHERE id = :id
                    """
                ),
                self._fields(job, step),
            )

    def _insert(self, job: Job) -> None:
        if job.location is None:
            raise DomainError("a job needs a map pin (location)")
        if not job.address_enc:
            raise DomainError("a job needs an address")
        job.pull_status_path()
        self._s.execute(
            text(
                f"""
                INSERT INTO jobs.jobs
                    (id, client_id, category_code, city_code, title, description,
                     pay_amount_paise, pay_unit, pay_note, starts_at, ends_at, slots,
                     filled_slots, status, urgency, location, area_label, address_enc,
                     pano_media_id, applications_count)
                VALUES
                    (:id, :client_id, :category, :city, :title, :description, :pay, :pay_unit,
                     :pay_note, :starts_at, :ends_at, :slots, 0, :status, :urgency, {_POINT},
                     :area_label, :address_enc, :pano, 0)
                """
            ),
            {
                "id": job.id,
                "client_id": job.client_id,
                "category": job.category,
                "city": job.city_code,
                "title": job.title,
                "description": job.description,
                "pay": job.pay.paise,
                "pay_unit": job.pay_unit.value,
                "pay_note": job.pay_note,
                "starts_at": job.starts_at,
                "ends_at": job.ends_at,
                "slots": job.slots,
                "status": job.status.value,
                "urgency": job.urgency.value,
                "lat": job.location.lat,
                "lng": job.location.lng,
                "area_label": job.area_label,
                "address_enc": job.address_enc,
                "pano": job.pano_media_id,
            },
        )

    def _save_applications(self, job: Job) -> None:
        for app in job.applications.values():
            self._s.execute(
                text(
                    """
                    INSERT INTO jobs.applications
                        (id, job_id, freelancer_id, status, note, decided_at, unlocked_at)
                    VALUES (:id, :job_id, :freelancer_id, :status, :note, :decided_at,
                            :unlocked_at)
                    ON CONFLICT (id) DO UPDATE SET
                        status = EXCLUDED.status, decided_at = EXCLUDED.decided_at,
                        unlocked_at = EXCLUDED.unlocked_at
                    """
                ),
                {
                    "id": app.id,
                    "job_id": job.id,
                    "freelancer_id": app.freelancer_id,
                    "status": app.status.value,
                    "note": app.note,
                    "decided_at": app.decided_at,
                    "unlocked_at": app.unlocked_at,
                },
            )


class SqlJobsUoW:
    """One session = one transaction for the job row, its applications and outbox events."""

    jobs: SqlJobs
    outbox: SqlOutbox
    keys: SqlRequestKeys  # S9: Idempotency-Key rows commit with the gig they made
    audit: SqlAuditLog  # staff actions commit together with the change they describe

    def __init__(self, session_factory: sessionmaker[Session]) -> None:
        self._factory = session_factory
        self._session: Session | None = None
        self._committed = False

    def __enter__(self) -> SqlJobsUoW:
        self._session = self._factory()
        self._session.begin()
        self._committed = False
        self.jobs = SqlJobs(self._session)
        self.outbox = SqlOutbox(self._session, aggregate_type="Job")
        self.keys = SqlRequestKeys(self._session)
        self.audit = SqlAuditLog(self._session)
        return self

    def __exit__(self, *exc: object) -> None:
        assert self._session is not None
        try:
            if not self._committed:
                self._session.rollback()
        finally:
            self._session.close()
            self._session = None

    def commit(self) -> None:
        assert self._session is not None
        self._session.commit()
        self._committed = True


def application_facts(
    session_factory: sessionmaker[Session], application_id: uuid.UUID
) -> ApplicationFactsDTO | None:
    with session_factory() as s:
        r = (
            s.execute(
                text(
                    """
                    SELECT a.id, a.job_id, a.freelancer_id, j.client_id, a.status,
                           j.category_code, j.city_code, j.status AS job_status
                    FROM jobs.applications a JOIN jobs.jobs j ON j.id = a.job_id
                    WHERE a.id = :id
                    """
                ),
                {"id": application_id},
            )
            .mappings()
            .first()
        )
    if r is None:
        return None
    return ApplicationFactsDTO(
        r["id"],
        r["job_id"],
        r["freelancer_id"],
        r["client_id"],
        r["status"],
        r["category_code"],
        r["city_code"],
        r["job_status"],
    )


@dataclass(frozen=True)
class RatingFacts:
    """For Reviews: who may rate whom on a job, and since when (BR-16)."""

    client_id: uuid.UUID
    status: str
    completed_at: datetime | None
    completed_freelancers: frozenset[uuid.UUID]


def rating_facts(session_factory: sessionmaker[Session], job_id: uuid.UUID) -> RatingFacts | None:
    with session_factory() as s:
        r = (
            s.execute(
                text("SELECT client_id, status, completed_at FROM jobs.jobs WHERE id = :id"),
                {"id": job_id},
            )
            .mappings()
            .first()
        )
        if r is None:
            return None
        done = s.execute(
            text(
                "SELECT freelancer_id FROM jobs.applications "
                "WHERE job_id = :id AND status = 'completed'"
            ),
            {"id": job_id},
        ).scalars()
        return RatingFacts(r["client_id"], r["status"], r["completed_at"], frozenset(done))


def completed_gigs(session_factory: sessionmaker[Session], freelancer_id: uuid.UUID) -> int:
    """For Identity's ``jobs_done``: recomputed, never +1, so a redelivered event can't
    double count."""
    with session_factory() as s:
        return int(
            s.execute(
                text(
                    "SELECT count(*) FROM jobs.applications "
                    "WHERE freelancer_id = :f AND status = 'completed'"
                ),
                {"f": freelancer_id},
            ).scalar_one()
        )


def finished_gigs_any_role(session_factory: sessionmaker[Session], user_id: uuid.UUID) -> int:
    """For F5.5 referrals: gigs this person finished as a worker or as the client."""
    with session_factory() as s:
        return int(
            s.execute(
                text(
                    "SELECT (SELECT count(*) FROM jobs.applications "
                    "        WHERE freelancer_id = :u AND status = 'completed') "
                    "     + (SELECT count(*) FROM jobs.jobs "
                    "        WHERE client_id = :u AND status = 'completed')"
                ),
                {"u": user_id},
            ).scalar_one()
        )


@dataclass(frozen=True)
class PanoAccess:
    client_id: uuid.UUID
    status: str
    pano_media_id: uuid.UUID | None
    viewer_app_status: str | None


def pano_access(
    session_factory: sessionmaker[Session], job_id: uuid.UUID, viewer_id: uuid.UUID
) -> PanoAccess | None:
    with session_factory() as s:
        r = (
            s.execute(
                text(
                    """
                    SELECT j.client_id, j.status, j.pano_media_id, a.status AS app_status
                    FROM jobs.jobs j
                    LEFT JOIN jobs.applications a
                      ON a.job_id = j.id AND a.freelancer_id = :viewer
                    WHERE j.id = :id
                    """
                ),
                {"id": job_id, "viewer": viewer_id},
            )
            .mappings()
            .first()
        )
    if r is None:
        return None
    return PanoAccess(r["client_id"], r["status"], r["pano_media_id"], r["app_status"])


def job_facts(session_factory: sessionmaker[Session], job_id: uuid.UUID) -> JobFactsDTO | None:
    with session_factory() as s:
        r = (
            s.execute(
                text(
                    "SELECT id, client_id, status, category_code, starts_at, ends_at "
                    "FROM jobs.jobs WHERE id = :id"
                ),
                {"id": job_id},
            )
            .mappings()
            .first()
        )
    if r is None:
        return None
    return JobFactsDTO(
        r["id"], r["client_id"], r["status"], r["category_code"], r["starts_at"], r["ends_at"]
    )


def apply_boost(
    session_factory: sessionmaker[Session],
    event_id: uuid.UUID,
    job_id: uuid.UUID,
    tier: str,
    ends_at: datetime,
) -> bool:
    """JobBoosted (Payments) -> the job shows the boost (doc 2: "Jobs set is_urgent").

    ``boosted_until`` only ever moves later (GREATEST), so a redelivered or out-of-order event
    never shortens a boost. URGENT is set only for the urgent tier. In the SAME transaction we
    write ``JobPromoted`` with what Notifications needs to re-alert (Payments never knew the
    job's location). A redelivered JobBoosted matches no row (already applied), so it writes
    no second JobPromoted. Returns False if nothing changed (closed job or redelivery).
    """
    with session_factory.begin() as s:
        row = (
            s.execute(
                text(
                    """
                    UPDATE jobs.jobs SET
                        boosted_until = GREATEST(COALESCE(boosted_until, :ends), :ends),
                        urgency = CASE WHEN :tier = 'urgent' THEN 'urgent' ELSE urgency END,
                        version = version + 1
                    WHERE id = :id AND status = 'open'
                      -- redelivery: already applied -> no row, so no second JobPromoted
                      AND (boosted_until IS NULL OR boosted_until < :ends
                           OR (:tier = 'urgent' AND urgency <> 'urgent'))
                    RETURNING id, client_id, title, category_code, city_code, area_label,
                              starts_at, urgency,
                              round(ST_Y(location::geometry)::numeric, 3) AS lat,
                              round(ST_X(location::geometry)::numeric, 3) AS lng
                    """
                ),
                {"id": job_id, "tier": tier, "ends": ends_at},
            )
            .mappings()
            .first()
        )
        if row is None:
            return False
        from gigssy.shared.kernel import DomainEvent

        SqlOutbox(s, aggregate_type="Job").add(
            [
                DomainEvent(
                    "JobPromoted",
                    job_id,
                    {
                        "job_id": str(job_id),
                        "client_id": str(row["client_id"]),
                        "title": row["title"],
                        "category": row["category_code"],
                        "city": row["city_code"],
                        "area_label": row["area_label"],
                        "starts_at": row["starts_at"].isoformat(),
                        "urgency": row["urgency"],
                        "tier": tier,
                        "lat": float(row["lat"]),
                        "lng": float(row["lng"]),
                    },
                    event_id=uuid.uuid5(event_id, "JobPromoted"),
                )
            ]
        )
        return True


def set_pano(
    session_factory: sessionmaker[Session], job_id: uuid.UUID, media_id: uuid.UUID | None
) -> None:
    with session_factory.begin() as s:
        s.execute(
            text("UPDATE jobs.jobs SET pano_media_id = :m WHERE id = :id"),
            {"m": media_id, "id": job_id},
        )


@dataclass
class SqlDueJobFinder:
    """``DueJobFinder``: open, unfilled jobs whose start time has passed (BR-17).

    Uses the partial index ``jobs_due_expiry`` (migration 0003), so each 5-minute sweep reads
    only the handful of candidate rows, never the whole jobs table."""

    session_factory: sessionmaker[Session]

    def due_for_expiry(self, now: datetime, limit: int) -> list[uuid.UUID]:
        with self.session_factory() as s:
            rows = s.execute(
                text(
                    """
                    SELECT id FROM jobs.jobs
                    WHERE status = 'open' AND filled_slots = 0 AND starts_at <= :now
                    ORDER BY starts_at
                    LIMIT :limit
                    """
                ),
                {"now": now, "limit": limit},
            ).scalars()
            return list(rows)


@dataclass
class SqlCategoryRules:
    """``CategoryRules`` from kernel.categories (shared read-only by all modules, doc 3).
    Cached for 5 minutes: categories change rarely, and every apply asks. A code missing from
    the cache triggers one refresh, so a category an admin just created works at once."""

    session_factory: sessionmaker[Session]
    ttl_seconds: float = 300.0
    _cache: dict[str, bool] = field(default_factory=dict, repr=False)  # active code -> police
    _loaded_at: float = 0.0

    def _refresh(self) -> None:
        with self.session_factory() as s:
            rows = s.execute(
                text("SELECT code, requires_police_check FROM kernel.categories WHERE is_active")
            ).all()
        self._cache = {code: bool(flag) for code, flag in rows}
        self._loaded_at = time.monotonic()

    def _active(self) -> dict[str, bool]:
        if not self._cache or time.monotonic() - self._loaded_at > self.ttl_seconds:
            self._refresh()
        return self._cache

    def is_active(self, category: str) -> bool:
        """Read live on every post (posting is rare): a category an admin just turned off must
        stop new gigs at once, on every API instance, not after the 5-minute cache."""
        with self.session_factory() as s:
            active = s.execute(
                text("SELECT is_active FROM kernel.categories WHERE code = :c"), {"c": category}
            ).scalar_one_or_none()
        return bool(active)

    def requires_police_check(self, category: str) -> bool:
        # A gig in a category that was turned off keeps its rule: the check reads the flag
        # whether or not the category is active (fail closed, audit C4).
        cache = self._active()
        if category in cache:
            return cache[category]
        with self.session_factory() as s:
            flag = s.execute(
                text("SELECT requires_police_check FROM kernel.categories WHERE code = :c"),
                {"c": category},
            ).scalar_one_or_none()
        return True if flag is None else bool(flag)


# ================================================================ read side (DTOs)
@dataclass(frozen=True)
class FeedItem:
    job_id: uuid.UUID
    title: str
    category: str
    pay_paise: int
    pay_unit: str
    pay_note: str | None
    area_label: str
    urgency: str
    starts_at: datetime
    ends_at: datetime
    slots: int
    filled_slots: int
    applications_count: int
    distance_km: float
    client_name: str | None
    client_verified: bool
    client_rating: float | None
    client_id: uuid.UUID | None = None  # the poster: the app loads their public card (photo)


@dataclass(frozen=True)
class FeedPage:
    items: list[FeedItem]
    next_cursor: str | None


@dataclass(frozen=True)
class JobDetail:
    job_id: uuid.UUID
    client_id: uuid.UUID
    title: str
    description: str
    category: str
    pay_paise: int
    pay_unit: str
    pay_note: str | None
    area_label: str
    urgency: str
    status: str
    starts_at: datetime
    ends_at: datetime
    slots: int
    filled_slots: int
    applications_count: int
    client_name: str | None
    client_verified: bool
    client_rating: float | None
    my_application_id: uuid.UUID | None
    my_application_status: str | None
    address_revealed: bool
    address: str | None
    lat: float | None
    lng: float | None
    has_pano: bool = False  # a 360° photo exists (shown to everyone as a reason to unlock)


@dataclass(frozen=True)
class MyJob:
    job_id: uuid.UUID
    title: str
    status: str
    urgency: str
    slots: int
    filled_slots: int
    applications_count: int
    starts_at: datetime
    # U2 (11 Dec 2026): what the client's home needs to say "needs your decision".
    area_label: str = ""
    pending_count: int = 0  # applications still waiting for accept / decline
    unlocked_count: int = 0  # applications whose contact the client paid to unlock


@dataclass(frozen=True)
class MyApplication:
    application_id: uuid.UUID
    status: str
    job_id: uuid.UUID
    job_title: str
    job_status: str
    area_label: str
    starts_at: datetime
    applied_at: datetime


@dataclass(frozen=True)
class Applicant:
    application_id: uuid.UUID
    freelancer_id: uuid.UUID
    status: str
    note: str | None
    applied_at: datetime
    display_name: str | None
    id_verified: bool
    police_cleared: bool
    rating_avg: float | None
    jobs_done: int


def _encode_cursor(rank: int, distance_m: float, job_id: uuid.UUID) -> str:
    raw = json.dumps([rank, distance_m, str(job_id)]).encode()
    return base64.urlsafe_b64encode(raw).decode()


def _decode_cursor(cursor: str) -> tuple[int, float, uuid.UUID]:
    try:
        rank, distance_m, job_id = json.loads(base64.urlsafe_b64decode(cursor.encode()))
        return int(rank), float(distance_m), uuid.UUID(job_id)
    except (ValueError, TypeError) as exc:
        raise DomainError("invalid cursor") from exc


def _search_patterns(search: str | None) -> list[str] | None:
    """``"tv  repair"`` -> ``["%tv%", "%repair%"]``; None when nothing was typed.

    ``%``, ``_`` and ``\\`` are escaped, so "50%" looks for a real percent sign.
    """
    words = (search or "").split()
    if not words:
        return None
    return [
        "%" + w.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%" for w in words
    ]


@dataclass
class SqlJobsReadModel:
    session_factory: sessionmaker[Session]
    cipher: AddressCipher

    def nearby_feed(
        self,
        point: GeoPoint,
        radius_km: float,
        category: str | None,
        limit: int,
        cursor: str | None,
        hidden: frozenset[uuid.UUID] = frozenset(),
        search: str | None = None,
    ) -> FeedPage:
        """Open jobs within ``radius_km``: URGENT, then TODAY, then nearest (doc 3).

        ``ST_DWithin`` on geography uses the partial GiST index ``jobs_open_geo``. Pagination
        is keyset (rank, distance, id): stable even while new jobs are posted, unlike OFFSET.

        ``search``: every word must appear in the title, description, area or category name.
        The radius has already cut the rows down to one neighbourhood, so ILIKE needs no index.
        """
        after = _decode_cursor(cursor) if cursor else None
        rows = self._q(
            f"""
            WITH ranked AS (
                SELECT j.id, j.client_id, j.title, j.category_code, j.pay_amount_paise,
                       j.pay_unit, j.pay_note, j.area_label, j.starts_at, j.ends_at, j.slots,
                       j.filled_slots, j.applications_count,
                       -- BR-18: URGENT only while the paid boost runs; then it ranks as TODAY
                       CASE WHEN j.urgency = 'urgent' AND j.boosted_until > now() THEN 'urgent'
                            WHEN j.urgency = 'urgent' THEN 'today'
                            ELSE j.urgency END AS urgency,
                       CASE WHEN j.urgency = 'urgent' AND j.boosted_until > now() THEN 0
                            WHEN j.urgency IN ('today', 'urgent') THEN 1
                            ELSE 2 END AS rank,
                       ST_Distance(j.location, {_POINT}) AS distance_m,
                       p.display_name AS client_name,
                       COALESCE(p.id_verified, false) AS client_verified,
                       p.rating_avg AS client_rating
                FROM jobs.jobs j
                LEFT JOIN identity.public_profiles p ON p.id = j.client_id
                JOIN kernel.categories c ON c.code = j.category_code
                WHERE j.status = 'open'
                  AND j.ends_at > now()
                  AND ST_DWithin(j.location, {_POINT}, :radius_m)
                  AND (CAST(:category AS text) IS NULL OR j.category_code = :category)
                  -- F4.2: jobs of people blocked either way never show
                  AND NOT (j.client_id = ANY(CAST(:hidden AS uuid[])))
                  AND (CAST(:words AS text[]) IS NULL
                       OR concat_ws(' ', j.title, j.description, j.area_label, c.name)
                          ILIKE ALL (CAST(:words AS text[])))
            )
            SELECT * FROM ranked
            WHERE CAST(:after_rank AS int) IS NULL
               OR (rank, distance_m, id) > (:after_rank, :after_dist, :after_id)
            ORDER BY rank, distance_m, id
            LIMIT :limit_plus_one
            """,
            {
                "lat": point.lat,
                "lng": point.lng,
                "radius_m": radius_km * 1000.0,
                "category": category,
                "hidden": [str(h) for h in hidden],
                "words": _search_patterns(search),
                "after_rank": after[0] if after else None,
                "after_dist": after[1] if after else None,
                "after_id": after[2] if after else None,
                "limit_plus_one": limit + 1,
            },
        )
        has_more = len(rows) > limit
        rows = rows[:limit]
        items = [
            FeedItem(
                job_id=r["id"],
                title=r["title"],
                category=r["category_code"],
                pay_paise=int(r["pay_amount_paise"]),
                pay_unit=r["pay_unit"],
                pay_note=r["pay_note"],
                area_label=r["area_label"],
                urgency=r["urgency"],
                starts_at=r["starts_at"],
                ends_at=r["ends_at"],
                slots=int(r["slots"]),
                filled_slots=int(r["filled_slots"]),
                applications_count=int(r["applications_count"]),
                distance_km=round(float(r["distance_m"]) / 1000.0, 1),
                client_name=r["client_name"],
                client_verified=bool(r["client_verified"]),
                client_rating=None if r["client_rating"] is None else float(r["client_rating"]),
                client_id=r["client_id"],
            )
            for r in rows
        ]
        next_cursor = None
        if has_more and rows:
            last = rows[-1]
            next_cursor = _encode_cursor(int(last["rank"]), float(last["distance_m"]), last["id"])
        return FeedPage(items, next_cursor)

    def job_detail(self, job_id: uuid.UUID, viewer_id: uuid.UUID) -> JobDetail:
        rows = self._q(
            """
            SELECT j.id, j.client_id, j.title, j.description, j.category_code,
                   j.pay_amount_paise, j.pay_unit, j.pay_note, j.area_label, j.urgency,
                   j.status, j.starts_at, j.ends_at, j.slots, j.filled_slots,
                   j.applications_count, j.address_enc, j.pano_media_id,
                   ST_Y(j.location::geometry) AS lat, ST_X(j.location::geometry) AS lng,
                   p.display_name AS client_name, COALESCE(p.id_verified, false) AS verified,
                   p.rating_avg, a.id AS app_id, a.status AS app_status
            FROM jobs.jobs j
            LEFT JOIN identity.public_profiles p ON p.id = j.client_id
            LEFT JOIN jobs.applications a ON a.job_id = j.id AND a.freelancer_id = :viewer
            WHERE j.id = :id
            """,
            {"id": job_id, "viewer": viewer_id},
        )
        if not rows:
            raise NotFound("job")
        r = rows[0]
        # BR-06: the exact address and pin go only to the client and to freelancers whose
        # contact is unlocked (paid). Everyone else sees the area label.
        revealed = r["client_id"] == viewer_id or r["app_status"] in REVEALED_STATUSES
        return JobDetail(
            job_id=r["id"],
            client_id=r["client_id"],
            title=r["title"],
            description=r["description"],
            category=r["category_code"],
            pay_paise=int(r["pay_amount_paise"]),
            pay_unit=r["pay_unit"],
            pay_note=r["pay_note"],
            area_label=r["area_label"],
            urgency=r["urgency"],
            status=r["status"],
            starts_at=r["starts_at"],
            ends_at=r["ends_at"],
            slots=int(r["slots"]),
            filled_slots=int(r["filled_slots"]),
            applications_count=int(r["applications_count"]),
            client_name=r["client_name"],
            client_verified=bool(r["verified"]),
            client_rating=None if r["rating_avg"] is None else float(r["rating_avg"]),
            my_application_id=r["app_id"],
            my_application_status=r["app_status"],
            address_revealed=revealed,
            address=self.cipher.decrypt(bytes(r["address_enc"])) if revealed else None,
            lat=float(r["lat"]) if revealed else None,
            lng=float(r["lng"]) if revealed else None,
            has_pano=r["pano_media_id"] is not None,
        )

    def my_jobs(self, client_id: uuid.UUID, limit: int = 50) -> list[MyJob]:
        rows = self._q(
            """
            SELECT j.id, j.title, j.status, j.urgency, j.slots, j.filled_slots,
                   j.applications_count, j.starts_at, j.area_label,
                   (SELECT count(*) FROM jobs.applications a
                     WHERE a.job_id = j.id AND a.status = 'pending') AS pending_count,
                   (SELECT count(*) FROM jobs.applications a
                     WHERE a.job_id = j.id AND a.unlocked_at IS NOT NULL) AS unlocked_count
            FROM jobs.jobs j WHERE j.client_id = :c ORDER BY j.created_at DESC LIMIT :n
            """,
            {"c": client_id, "n": limit},
        )
        return [
            MyJob(
                r["id"],
                r["title"],
                r["status"],
                r["urgency"],
                int(r["slots"]),
                int(r["filled_slots"]),
                int(r["applications_count"]),
                r["starts_at"],
                r["area_label"],
                int(r["pending_count"]),
                int(r["unlocked_count"]),
            )
            for r in rows
        ]

    def my_applications(self, freelancer_id: uuid.UUID, limit: int = 50) -> list[MyApplication]:
        rows = self._q(
            """
            SELECT a.id, a.status, a.created_at, j.id AS job_id, j.title, j.status AS job_status,
                   j.area_label, j.starts_at
            FROM jobs.applications a JOIN jobs.jobs j ON j.id = a.job_id
            WHERE a.freelancer_id = :f ORDER BY a.created_at DESC LIMIT :n
            """,
            {"f": freelancer_id, "n": limit},
        )
        return [
            MyApplication(
                r["id"],
                r["status"],
                r["job_id"],
                r["title"],
                r["job_status"],
                r["area_label"],
                r["starts_at"],
                r["created_at"],
            )
            for r in rows
        ]

    def applicants(
        self,
        job_id: uuid.UUID,
        client_id: uuid.UUID,
        hidden: frozenset[uuid.UUID] = frozenset(),
    ) -> list[Applicant]:
        owner = self._q("SELECT client_id FROM jobs.jobs WHERE id = :id", {"id": job_id})
        if not owner:
            raise NotFound("job")
        if owner[0]["client_id"] != client_id:
            raise NotJobOwner()
        rows = self._q(
            """
            SELECT a.id, a.freelancer_id, a.status, a.note, a.created_at, p.display_name,
                   COALESCE(p.id_verified, false) AS id_verified,
                   COALESCE(p.police_cleared, false) AS police_cleared,
                   p.rating_avg, COALESCE(p.jobs_done, 0) AS jobs_done
            FROM jobs.applications a
            LEFT JOIN identity.public_profiles p ON p.id = a.freelancer_id
            WHERE a.job_id = :id
              AND NOT (a.freelancer_id = ANY(CAST(:hidden AS uuid[])))  -- F4.2
            ORDER BY a.created_at
            """,
            {"id": job_id, "hidden": [str(h) for h in hidden]},
        )
        return [
            Applicant(
                application_id=r["id"],
                freelancer_id=r["freelancer_id"],
                status=r["status"],
                note=r["note"],
                applied_at=r["created_at"],
                display_name=r["display_name"],
                id_verified=bool(r["id_verified"]),
                police_cleared=bool(r["police_cleared"]),
                rating_avg=None if r["rating_avg"] is None else float(r["rating_avg"]),
                jobs_done=int(r["jobs_done"]),
            )
            for r in rows
        ]

    def _q(self, sql: str, params: dict[str, Any]) -> list[Any]:
        with self.session_factory() as s:
            return list(s.execute(text(sql), params).mappings().all())


# ================================================================ admin console read side
@dataclass(frozen=True)
class AdminJobRow:
    job_id: uuid.UUID
    title: str
    category: str
    city_code: str
    area_label: str
    status: str
    urgency: str
    slots: int
    filled_slots: int
    applications_count: int
    starts_at: datetime
    created_at: datetime
    client_id: uuid.UUID
    client_name: str | None


@dataclass(frozen=True)
class AdminJobPage:
    items: list[AdminJobRow]
    next_cursor: str | None
    status_counts: dict[str, int]


@dataclass(frozen=True)
class StatusChange:
    from_status: str | None
    to_status: str
    changed_at: datetime


@dataclass(frozen=True)
class AdminApplicant:
    application_id: uuid.UUID
    freelancer_id: uuid.UUID
    display_name: str | None
    status: str
    note: str | None
    applied_at: datetime
    decided_at: datetime | None
    unlocked_at: datetime | None


@dataclass(frozen=True)
class AdminApplication:
    application_id: uuid.UUID
    job_id: uuid.UUID
    job_title: str
    job_status: str
    status: str
    applied_at: datetime
    decided_at: datetime | None


@dataclass(frozen=True)
class AdminAction:
    action: str
    actor_id: uuid.UUID | None
    data: dict[str, Any]
    at: datetime


@dataclass(frozen=True)
class AdminJobDetail:
    row: AdminJobRow
    description: str
    pay_paise: int
    pay_unit: str
    pay_note: str | None
    ends_at: datetime
    cancelled_at: datetime | None
    completed_at: datetime | None
    applicants: list[AdminApplicant]
    history: list[StatusChange]
    staff_actions: list[AdminAction]


def _admin_cursor(created_at: datetime, job_id: uuid.UUID) -> str:
    raw = json.dumps([created_at.isoformat(), str(job_id)]).encode()
    return base64.urlsafe_b64encode(raw).decode()


def _admin_decode(cursor: str) -> tuple[datetime, uuid.UUID]:
    try:
        at, job_id = json.loads(base64.urlsafe_b64decode(cursor.encode()))
        return datetime.fromisoformat(at), uuid.UUID(job_id)
    except (ValueError, TypeError) as exc:
        raise DomainError("invalid cursor") from exc


_ADMIN_ROW_SQL = """
    j.id, j.title, j.category_code, j.city_code, j.area_label, j.status, j.urgency, j.slots,
    j.filled_slots, j.applications_count, j.starts_at, j.created_at, j.client_id,
    p.display_name AS client_name
"""


def _admin_row(r: Any) -> AdminJobRow:
    return AdminJobRow(
        job_id=r["id"],
        title=r["title"],
        category=r["category_code"],
        city_code=r["city_code"],
        area_label=r["area_label"],
        status=r["status"],
        urgency=r["urgency"],
        slots=int(r["slots"]),
        filled_slots=int(r["filled_slots"]),
        applications_count=int(r["applications_count"]),
        starts_at=r["starts_at"],
        created_at=r["created_at"],
        client_id=r["client_id"],
        client_name=r["client_name"],
    )


@dataclass
class SqlJobsAdminReadModel:
    """Staff views (doc 10, Phase 2 admin). No address and no exact pin: staff don't need
    them to moderate a job, and showing them would be a PII view to audit."""

    session_factory: sessionmaker[Session]

    def list_jobs(
        self,
        status: str | None = None,
        q: str | None = None,
        client_id: uuid.UUID | None = None,
        cursor: str | None = None,
        limit: int = 50,
    ) -> AdminJobPage:
        after = _admin_decode(cursor) if cursor else None
        rows = self._q(
            f"""
            SELECT {_ADMIN_ROW_SQL}
            FROM jobs.jobs j
            LEFT JOIN identity.public_profiles p ON p.id = j.client_id
            WHERE (CAST(:status AS text) IS NULL OR j.status = :status)
              AND (CAST(:q AS text) IS NULL OR j.title ILIKE :q ESCAPE '\\'
                   OR j.area_label ILIKE :q ESCAPE '\\')
              AND (CAST(:client AS uuid) IS NULL OR j.client_id = CAST(:client AS uuid))
              AND (CAST(:after_at AS timestamptz) IS NULL
                   OR (j.created_at, j.id) < (CAST(:after_at AS timestamptz),
                                              CAST(:after_id AS uuid)))
            ORDER BY j.created_at DESC, j.id DESC
            LIMIT :limit
            """,
            {
                "status": status,
                # Literal match: "%" or "_" typed by staff must not act as a wildcard.
                "q": like_contains(q.strip()) if q and q.strip() else None,
                "client": client_id,
                "after_at": after[0] if after else None,
                "after_id": after[1] if after else None,
                "limit": limit + 1,
            },
        )
        items = [_admin_row(r) for r in rows[:limit]]
        next_cursor = (
            _admin_cursor(items[-1].created_at, items[-1].job_id)
            if len(rows) > limit and items
            else None
        )
        counts = self._q(
            """
            SELECT status, count(*) AS n FROM jobs.jobs
            WHERE (CAST(:client AS uuid) IS NULL OR client_id = CAST(:client AS uuid))
            GROUP BY status
            """,
            {"client": client_id},
        )
        return AdminJobPage(items, next_cursor, {r["status"]: int(r["n"]) for r in counts})

    def applications_of(self, freelancer_id: uuid.UUID, limit: int = 100) -> list[AdminApplication]:
        rows = self._q(
            """
            SELECT a.id, a.job_id, j.title, j.status AS job_status, a.status, a.created_at,
                   a.decided_at
            FROM jobs.applications a JOIN jobs.jobs j ON j.id = a.job_id
            WHERE a.freelancer_id = :f
            ORDER BY a.created_at DESC
            LIMIT :limit
            """,
            {"f": freelancer_id, "limit": limit},
        )
        return [
            AdminApplication(
                r["id"],
                r["job_id"],
                r["title"],
                r["job_status"],
                r["status"],
                r["created_at"],
                r["decided_at"],
            )
            for r in rows
        ]

    def job_detail(self, job_id: uuid.UUID) -> AdminJobDetail:
        rows = self._q(
            f"""
            SELECT {_ADMIN_ROW_SQL}, j.description, j.pay_amount_paise, j.pay_unit, j.pay_note,
                   j.ends_at, j.cancelled_at, j.completed_at
            FROM jobs.jobs j
            LEFT JOIN identity.public_profiles p ON p.id = j.client_id
            WHERE j.id = :id
            """,
            {"id": job_id},
        )
        if not rows:
            raise NotFound("job")
        r = rows[0]
        applicants = [
            AdminApplicant(
                application_id=a["id"],
                freelancer_id=a["freelancer_id"],
                display_name=a["display_name"],
                status=a["status"],
                note=a["note"],
                applied_at=a["created_at"],
                decided_at=a["decided_at"],
                unlocked_at=a["unlocked_at"],
            )
            for a in self._q(
                """
                SELECT a.id, a.freelancer_id, p.display_name, a.status, a.note, a.created_at,
                       a.decided_at, a.unlocked_at
                FROM jobs.applications a
                LEFT JOIN identity.public_profiles p ON p.id = a.freelancer_id
                WHERE a.job_id = :id ORDER BY a.created_at
                """,
                {"id": job_id},
            )
        ]
        history = [
            StatusChange(h["from_status"], h["to_status"], h["changed_at"])
            for h in self._q(
                "SELECT from_status, to_status, changed_at FROM jobs.status_history "
                "WHERE job_id = :id ORDER BY id",
                {"id": job_id},
            )
        ]
        actions = [
            AdminAction(x["action"], x["actor_id"], dict(x["data"] or {}), x["created_at"])
            for x in self._q(
                "SELECT action, actor_id, data, created_at FROM ops.audit_log "
                "WHERE entity_type = 'job' AND entity_id = :id ORDER BY created_at",
                {"id": job_id},
            )
        ]
        return AdminJobDetail(
            row=_admin_row(r),
            description=r["description"],
            pay_paise=int(r["pay_amount_paise"]),
            pay_unit=r["pay_unit"],
            pay_note=r["pay_note"],
            ends_at=r["ends_at"],
            cancelled_at=r["cancelled_at"],
            completed_at=r["completed_at"],
            applicants=applicants,
            history=history,
            staff_actions=actions,
        )

    def _q(self, sql: str, params: dict[str, Any]) -> list[Any]:
        with self.session_factory() as s:
            return list(s.execute(text(sql), params).mappings().all())
