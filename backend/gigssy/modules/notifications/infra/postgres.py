"""Postgres adapter for Notifications: the ``notify`` schema (inbox + preferences, doc 4).

Plain SQL via ``text()`` like the other modules. Every method is its own short transaction:
the fan-out must never hold a lock while it talks to a push provider.
"""

from __future__ import annotations

import json
import uuid
from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import bindparam, text
from sqlalchemy.dialects.postgresql import ARRAY, UUID

from gigssy.modules.notifications import InboxItemDTO
from gigssy.modules.notifications.application.use_cases import NewInboxItem
from gigssy.modules.notifications.domain.availability import Availability, from_mask, to_mask
from gigssy.modules.notifications.domain.models import NotificationPreferences
from gigssy.shared.kernel import GeoPoint

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

_POINT = "ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)::geography"

_PREF_COLUMNS = """
    user_id, push_enabled, job_alert_radius_km, quiet_from, quiet_to, max_job_pushes_per_day,
    ST_Y(alert_location::geometry) AS lat, ST_X(alert_location::geometry) AS lng
"""

_UUIDS = ARRAY(UUID(as_uuid=True))


def _prefs(row: Any) -> NotificationPreferences:
    loc = GeoPoint(row["lat"], row["lng"]) if row["lat"] is not None else None
    return NotificationPreferences(
        user_id=row["user_id"],
        push_enabled=row["push_enabled"],
        job_alert_radius_km=int(row["job_alert_radius_km"]),
        quiet_from=row["quiet_from"],
        quiet_to=row["quiet_to"],
        max_job_pushes_per_day=int(row["max_job_pushes_per_day"]),
        alert_location=loc,
    )


class SqlNotifyStore:
    """Implements ``NotifyStore``."""

    def __init__(self, session_factory: sessionmaker[Session]) -> None:
        self._sf = session_factory

    # ------------------------------------------------------------ inbox
    def list_inbox(
        self, user_id: uuid.UUID, limit: int, before: datetime | None
    ) -> list[InboxItemDTO]:
        # Keyset pagination on (created_at DESC) uses index inbox_user_recent; no OFFSET scans.
        with self._sf() as s:
            rows = s.execute(
                text(
                    """
                    SELECT id, user_id, type, title, body, data, read_at, created_at
                    FROM notify.inbox
                    WHERE user_id = :uid
                      AND (CAST(:before AS timestamptz) IS NULL
                           OR created_at < CAST(:before AS timestamptz))
                    ORDER BY created_at DESC, id DESC
                    LIMIT :limit
                    """
                ),
                {"uid": user_id, "before": before, "limit": limit},
            ).mappings()
            return [
                InboxItemDTO(
                    id=r["id"],
                    user_id=r["user_id"],
                    type=r["type"],
                    title=r["title"],
                    body=r["body"],
                    read_at=r["read_at"],
                    created_at=r["created_at"],
                    data=dict(r["data"] or {}),
                )
                for r in rows
            ]

    def unread_count(self, user_id: uuid.UUID) -> int:
        with self._sf() as s:
            return int(
                s.execute(
                    text(
                        "SELECT count(*) FROM notify.inbox WHERE user_id = :u AND read_at IS NULL"
                    ),
                    {"u": user_id},
                ).scalar_one()
            )

    def mark_read(self, user_id: uuid.UUID, item_ids: list[uuid.UUID] | None) -> int:
        sql = "UPDATE notify.inbox SET read_at = now() WHERE user_id = :u AND read_at IS NULL"
        params: dict[str, Any] = {"u": user_id}
        stmt = text(sql)
        if item_ids is not None:
            stmt = text(sql + " AND id = ANY(:ids)").bindparams(bindparam("ids", type_=_UUIDS))
            params["ids"] = list(item_ids)
        with self._sf.begin() as s:
            result = s.execute(stmt, params)
            return int(getattr(result, "rowcount", 0) or 0)

    def add_items(self, items: list[NewInboxItem]) -> list[NewInboxItem]:
        if not items:
            return []
        inserted: set[uuid.UUID] = set()
        with self._sf.begin() as s:
            for i in items:  # a few hundred at most per event (doc 1: ~500 for URGENT)
                row = s.execute(
                    text(
                        """
                        INSERT INTO notify.inbox
                            (id, user_id, type, title, body, data, source_event_id)
                        VALUES (:id, :u, :t, :title, :body, CAST(:data AS jsonb), :src)
                        ON CONFLICT (user_id, source_event_id) DO NOTHING
                        RETURNING id
                        """
                    ),
                    {
                        "id": i.id,
                        "u": i.user_id,
                        "t": i.type,
                        "title": i.title,
                        "body": i.body,
                        "data": json.dumps(i.data),
                        "src": i.source_event_id,
                    },
                ).first()
                if row is not None:
                    inserted.add(i.id)
        return [i for i in items if i.id in inserted]

    def job_pushes_since(self, user_ids: list[uuid.UUID], since: datetime) -> dict[uuid.UUID, int]:
        if not user_ids:
            return {}
        with self._sf() as s:
            rows = s.execute(
                text(
                    """
                    SELECT user_id, count(*) AS n FROM notify.inbox
                    WHERE user_id = ANY(:ids) AND type = 'job_nearby'
                      AND pushed_at IS NOT NULL AND pushed_at >= :since
                    GROUP BY user_id
                    """
                ).bindparams(bindparam("ids", type_=_UUIDS)),
                {"ids": list(user_ids), "since": since},
            ).mappings()
            return {r["user_id"]: int(r["n"]) for r in rows}

    def mark_pushed(self, item_ids: list[uuid.UUID], at: datetime) -> None:
        if not item_ids:
            return
        with self._sf.begin() as s:
            s.execute(
                text("UPDATE notify.inbox SET pushed_at = :at WHERE id = ANY(:ids)").bindparams(
                    bindparam("ids", type_=_UUIDS)
                ),
                {"ids": list(item_ids), "at": at},
            )

    # ------------------------------------------------------------ preferences
    def get_prefs(self, user_id: uuid.UUID) -> NotificationPreferences:
        return self.prefs_for([user_id]).get(user_id) or NotificationPreferences(user_id)

    def prefs_for(self, user_ids: list[uuid.UUID]) -> dict[uuid.UUID, NotificationPreferences]:
        if not user_ids:
            return {}
        with self._sf() as s:
            rows = s.execute(
                text(
                    f"SELECT {_PREF_COLUMNS} FROM notify.preferences WHERE user_id = ANY(:ids)"
                ).bindparams(bindparam("ids", type_=_UUIDS)),
                {"ids": list(user_ids)},
            ).mappings()
            return {r["user_id"]: _prefs(r) for r in rows}

    def save_prefs(self, prefs: NotificationPreferences) -> None:
        loc = prefs.alert_location
        with self._sf.begin() as s:
            s.execute(
                text(
                    f"""
                    INSERT INTO notify.preferences
                        (user_id, push_enabled, job_alert_radius_km, quiet_from, quiet_to,
                         max_job_pushes_per_day, alert_location, updated_at)
                    VALUES (:u, :push, :radius, :qf, :qt, :cap,
                            CASE WHEN CAST(:lat AS float8) IS NULL THEN NULL ELSE {_POINT} END,
                            now())
                    ON CONFLICT (user_id) DO UPDATE SET
                        push_enabled = EXCLUDED.push_enabled,
                        job_alert_radius_km = EXCLUDED.job_alert_radius_km,
                        quiet_from = EXCLUDED.quiet_from,
                        quiet_to = EXCLUDED.quiet_to,
                        max_job_pushes_per_day = EXCLUDED.max_job_pushes_per_day,
                        alert_location = EXCLUDED.alert_location,
                        updated_at = now()
                    """
                ),
                {
                    "u": prefs.user_id,
                    "push": prefs.push_enabled,
                    "radius": prefs.job_alert_radius_km,
                    "qf": prefs.quiet_from,
                    "qt": prefs.quiet_to,
                    "cap": prefs.max_job_pushes_per_day,
                    "lat": loc.lat if loc else None,
                    "lng": loc.lng if loc else None,
                },
            )

    # ------------------------------------------------------------ availability (6.9)
    def availability_for(self, user_ids: list[uuid.UUID]) -> dict[uuid.UUID, Availability]:
        """Only people who ever saved one; the others are there any time."""
        if not user_ids:
            return {}
        with self._sf() as s:
            rows = s.execute(
                text(
                    "SELECT user_id, week, free_on, paused_from, paused_to "
                    "FROM notify.availability WHERE user_id = ANY(:ids)"
                ).bindparams(bindparam("ids", type_=_UUIDS)),
                {"ids": list(user_ids)},
            ).all()
        return {
            r.user_id: Availability(
                r.user_id, from_mask(r.week), r.free_on, r.paused_from, r.paused_to
            )
            for r in rows
        }

    def save_availability(self, a: Availability) -> None:
        with self._sf.begin() as s:
            s.execute(
                text(
                    """
                    INSERT INTO notify.availability (user_id, week, free_on, paused_from, paused_to)
                    VALUES (:u, :week, :free, :pf, :pt)
                    ON CONFLICT (user_id) DO UPDATE SET week = EXCLUDED.week,
                        free_on = EXCLUDED.free_on, paused_from = EXCLUDED.paused_from,
                        paused_to = EXCLUDED.paused_to, updated_at = now()
                    """
                ),
                {
                    "u": a.user_id,
                    "week": to_mask(a.week),
                    "free": a.free_on,
                    "pf": a.paused_from,
                    "pt": a.paused_to,
                },
            )

    def alert_candidates(
        self,
        point: GeoPoint,
        max_radius_km: int,
        exclude: uuid.UUID | None,
        extra_km: int = 0,
    ) -> list[NotificationPreferences]:
        """Two ST_DWithin filters on purpose: the first uses a constant (the cap), so the
        planner can use the GiST index ``preferences_alert_geo``; the second applies each
        user's own radius to that small set (a per-row radius alone defeats the index)."""
        with self._sf() as s:
            rows = s.execute(
                text(
                    f"""
                    SELECT {_PREF_COLUMNS}
                    FROM notify.preferences
                    WHERE alert_location IS NOT NULL
                      AND ST_DWithin(alert_location, {_POINT}, :cap_m)
                      AND ST_DWithin(alert_location, {_POINT},
                                     LEAST(job_alert_radius_km + :extra_km, :cap_km) * 1000)
                      AND (CAST(:exclude AS uuid) IS NULL OR user_id <> CAST(:exclude AS uuid))
                    """
                ),
                {
                    "lat": point.lat,
                    "lng": point.lng,
                    "cap_m": max_radius_km * 1000,
                    "cap_km": max_radius_km,
                    "extra_km": extra_km,
                    "exclude": exclude,
                },
            ).mappings()
            return [_prefs(r) for r in rows]
