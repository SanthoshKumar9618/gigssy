"""Postgres adapters for the smaller Identity features (doc 10, Phase 1 leftovers):
consents (DPDP), device push tokens, the category list for skills, and staff user search.
"""

from __future__ import annotations

import uuid
from collections.abc import Collection
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import text

from gigssy.modules.identity.application.passwords import hash_email
from gigssy.modules.identity.application.use_cases import ConsentDTO, hash_phone
from gigssy.modules.identity.domain.models import InvalidEmail, normalise_email
from gigssy.shared.audit import AuditEntry, SqlAuditLog
from gigssy.shared.db import like_contains
from gigssy.shared.kernel import NotFound, new_id

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

    from gigssy.modules.identity.infra.adapters import AesGcmEmailCipher, AesGcmPhoneCipher
    from gigssy.shared.auth import Caller


def _consent(r: Any) -> ConsentDTO:
    return ConsentDTO(r["purpose"], r["version"], r["granted_at"], r["withdrawn_at"])


@dataclass
class SqlConsents:
    """``ConsentStore`` on identity.consents. The partial unique index ``consents_active``
    allows one active row per (user, purpose); old rows stay as history."""

    session_factory: sessionmaker[Session]

    def active(self, user_id: uuid.UUID) -> list[ConsentDTO]:
        with self.session_factory() as s:
            rows = s.execute(
                text(
                    "SELECT purpose, version, granted_at, withdrawn_at FROM identity.consents "
                    "WHERE user_id = :u AND withdrawn_at IS NULL ORDER BY purpose"
                ),
                {"u": user_id},
            ).mappings()
            return [_consent(r) for r in rows]

    def grant(self, user_id: uuid.UUID, purpose: str, version: str) -> ConsentDTO:
        with self.session_factory.begin() as s:
            current = (
                s.execute(
                    text(
                        "SELECT purpose, version, granted_at, withdrawn_at "
                        "FROM identity.consents WHERE user_id = :u AND purpose = :p "
                        "AND withdrawn_at IS NULL FOR UPDATE"
                    ),
                    {"u": user_id, "p": purpose},
                )
                .mappings()
                .first()
            )
            if current is not None and current["version"] == version:
                return _consent(current)  # same notice again: idempotent
            if current is not None:  # a newer notice: close the old consent, keep it as history
                s.execute(
                    text(
                        "UPDATE identity.consents SET withdrawn_at = now() "
                        "WHERE user_id = :u AND purpose = :p AND withdrawn_at IS NULL"
                    ),
                    {"u": user_id, "p": purpose},
                )
            row = (
                s.execute(
                    text(
                        "INSERT INTO identity.consents (id, user_id, purpose, version) "
                        "VALUES (:id, :u, :p, :v) "
                        "RETURNING purpose, version, granted_at, withdrawn_at"
                    ),
                    {"id": new_id(), "u": user_id, "p": purpose, "v": version},
                )
                .mappings()
                .one()
            )
            return _consent(row)

    def withdraw(self, user_id: uuid.UUID, purpose: str) -> bool:
        with self.session_factory.begin() as s:
            result = s.execute(
                text(
                    "UPDATE identity.consents SET withdrawn_at = now() "
                    "WHERE user_id = :u AND purpose = :p AND withdrawn_at IS NULL"
                ),
                {"u": user_id, "p": purpose},
            )
            return bool(getattr(result, "rowcount", 0))


@dataclass
class SqlDevices:
    """identity.devices: one row per push token. If the token shows up under another account
    (same phone, different login), it moves to that account, so pushes never reach the old
    user on a shared device."""

    session_factory: sessionmaker[Session]

    def register(
        self, user_id: uuid.UUID, platform: str, push_token: str, app_version: str | None
    ) -> None:
        with self.session_factory.begin() as s:
            s.execute(
                text(
                    """
                    INSERT INTO identity.devices (id, user_id, platform, push_token, app_version)
                    VALUES (:id, :u, :platform, :token, :ver)
                    ON CONFLICT (push_token) DO UPDATE SET
                        user_id = EXCLUDED.user_id, platform = EXCLUDED.platform,
                        app_version = EXCLUDED.app_version, last_seen_at = now()
                    """
                ),
                {
                    "id": new_id(),
                    "u": user_id,
                    "platform": platform,
                    "token": push_token,
                    "ver": app_version,
                },
            )

    def unregister(self, user_id: uuid.UUID, push_token: str) -> None:
        """Sign-out on this phone: stop pushes to it. Only the caller's own row; a token that
        already moved to another account (or is unknown) is left alone."""
        with self.session_factory.begin() as s:
            s.execute(
                text("DELETE FROM identity.devices WHERE push_token = :t AND user_id = :u"),
                {"t": push_token, "u": user_id},
            )

    def forget_token(self, push_token: str) -> None:
        """FCM said this token is dead (app uninstalled, token rotated): drop the device."""
        with self.session_factory.begin() as s:
            s.execute(text("DELETE FROM identity.devices WHERE push_token = :t"), {"t": push_token})

    def push_tokens(self, user_id: uuid.UUID) -> list[str]:
        with self.session_factory() as s:
            return list(
                s.execute(
                    text(
                        "SELECT push_token FROM identity.devices "
                        "WHERE user_id = :u AND push_token IS NOT NULL"
                    ),
                    {"u": user_id},
                ).scalars()
            )


@dataclass
class SqlKnownCategories:
    """Active category codes from kernel.categories (shared, read-only reference data)."""

    session_factory: sessionmaker[Session]

    def __call__(self) -> set[str]:
        with self.session_factory() as s:
            return set(
                s.execute(text("SELECT code FROM kernel.categories WHERE is_active")).scalars()
            )


@dataclass
class SqlLiveCities:
    """City codes Gigssy is live in, from kernel.cities (shared, read-only reference data)."""

    session_factory: sessionmaker[Session]

    def __call__(self) -> set[str]:
        with self.session_factory() as s:
            return set(s.execute(text("SELECT code FROM kernel.cities WHERE is_live")).scalars())


# ---------------------------------------------------------------- staff user search
def mask_phone(phone_e164: str) -> str:
    """'+919876543210' -> '+91 ••••••3210'. Enough to confirm a caller, never the number."""
    if len(phone_e164) < 7:
        return "••••"
    return f"{phone_e164[:3]} ••••••{phone_e164[-4:]}"


@dataclass(frozen=True)
class AdminUserRow:
    user_id: uuid.UUID
    display_name: str
    phone_masked: str
    status: str
    kyc_status: str
    police_status: str
    roles: list[str]
    created_at: datetime
    phone: str | None = None  # in full, and the email: admins only, each view audited
    email: str | None = None


@dataclass(frozen=True)
class AdminUserDetail:
    row: AdminUserRow
    home_city_code: str | None
    bio: str | None
    avatar_media_id: uuid.UUID | None
    skills: list[str]
    rating_avg: float | None
    rating_count: int
    jobs_done: int
    consents: list[ConsentDTO]
    devices: int


@dataclass(frozen=True)
class StaffMember:
    user_id: uuid.UUID
    display_name: str
    phone_masked: str
    status: str
    roles: list[str]
    since: datetime
    last_active: datetime | None
    second_step_since: datetime | None


_STAFF_SQL = """
    SELECT u.id, u.display_name, u.phone_enc, u.status,
           array_agg(r.role ORDER BY r.role) AS roles, min(r.granted_at) AS since,
           (SELECT max(s.created_at) FROM identity.sessions s WHERE s.user_id = u.id)
               AS last_active,
           (SELECT t.set_up_at FROM identity.staff_second_step t WHERE t.user_id = u.id)
               AS second_step_since
    FROM identity.user_roles r JOIN identity.users u ON u.id = r.user_id
    WHERE r.role IN ('reviewer', 'admin') AND u.status <> 'deleted'
    GROUP BY u.id
    ORDER BY bool_or(r.role = 'admin') DESC, u.display_name, u.id
"""

_ADMIN_USER_JOIN = "FROM identity.users u LEFT JOIN identity.credentials c ON c.user_id = u.id"
_ADMIN_USER_SQL = f"""
    SELECT u.id, u.display_name, u.phone_enc, u.status, u.kyc_status, u.police_status,
           u.created_at, u.home_city_code, u.bio, u.avatar_media_id,
           u.rating_avg, u.rating_count, u.jobs_done, c.email_enc,
           COALESCE((SELECT array_agg(role ORDER BY role) FROM identity.user_roles r
                     WHERE r.user_id = u.id), '{{}}') AS roles
    {_ADMIN_USER_JOIN}
"""


@dataclass
class SqlIdentityAdminRead:
    """Staff search (doc 10, Phase 1 admin): by full phone number or email (exact, via their
    hashes: neither is searched or stored in clear) or by name.

    An admin (``viewer``) gets the phone and email in full, and that view is written to the
    audit log in the same transaction; a reviewer gets the masked phone only."""

    session_factory: sessionmaker[Session]
    cipher: AesGcmPhoneCipher
    email_cipher: AesGcmEmailCipher
    pepper: bytes

    def _row(self, r: Any, in_full: bool) -> AdminUserRow:
        phone, email = r["phone_enc"], r["email_enc"]
        return AdminUserRow(
            user_id=r["id"],
            display_name=r["display_name"],
            phone_masked=self._masked(r["phone_enc"])
            if phone or r["status"] == "deleted"
            else "(no number)",
            status=r["status"],
            kyc_status=r["kyc_status"],
            police_status=r["police_status"],
            roles=list(r["roles"]),
            created_at=r["created_at"],
            phone=self.cipher.decrypt(bytes(phone)) if in_full and phone else None,
            email=self.email_cipher.decrypt(bytes(email)) if in_full and email else None,
        )

    @staticmethod
    def _log_view(
        s: Session, viewer: Caller, user_id: uuid.UUID | None, data: dict[str, Any]
    ) -> None:
        kind = "user" if user_id else "user_list"
        SqlAuditLog(s).append(
            AuditEntry(viewer.user_id, "staff", "pii.contact", kind, user_id, data, viewer.ip)
        )

    def search(
        self,
        q: str | None,
        viewer: Caller,
        limit: int = 50,
        status: str | None = None,
        offset: int = 0,
        among: Collection[uuid.UUID] | None = None,
        not_among: Collection[uuid.UUID] | None = None,
    ) -> list[AdminUserRow]:
        """Newest account first. ``q`` None = everyone; ``status`` narrows to one account status,
        ``among`` to these people, ``not_among`` to everybody else who still has an account."""
        q = (q or "").strip()
        digits = q.replace(" ", "").replace("-", "")
        where: list[str] = []
        params: dict[str, object] = {"limit": limit, "offset": offset}
        if digits.lstrip("+").isdigit() and len(digits.lstrip("+")) >= 10:
            phone = digits if digits.startswith("+") else f"+91{digits[-10:]}"
            where.append("u.phone_hash = :h")
            params["h"] = hash_phone(phone, self.pepper)
        elif "@" in q:
            try:
                email = normalise_email(q)
            except InvalidEmail:
                return []
            where.append("c.email_hash = :h")
            params["h"] = hash_email(email, self.pepper)
        elif q:
            # Literal match: "%" or "_" in a name must not act as a wildcard.
            where.append("u.display_name ILIKE :pattern ESCAPE '\\'")
            params["pattern"] = like_contains(q)
        if status:
            where.append("u.status = :status")
            params["status"] = status
        if among is not None:
            where.append("u.id = ANY(:among)")
            params["among"] = list(among)
        if not_among is not None:
            where.append("u.id <> ALL(:not_among) AND u.status <> 'deleted'")
            params["not_among"] = list(not_among)
        condition = f"WHERE {' AND '.join(where)}" if where else ""
        in_full = "admin" in viewer.roles
        with self.session_factory.begin() as s:
            # The page's ids first: otherwise the roles are looked up for every skipped row too.
            page = (
                f"SELECT u.id {_ADMIN_USER_JOIN} {condition} "
                "ORDER BY u.created_at DESC, u.id LIMIT :limit OFFSET :offset"
            )
            found = s.execute(
                text(f"{_ADMIN_USER_SQL} WHERE u.id IN ({page}) ORDER BY u.created_at DESC, u.id"),
                params,
            ).mappings()
            rows = [self._row(r, in_full) for r in found]
            if in_full and rows:
                self._log_view(s, viewer, None, {"people": len(rows)})  # never the search text
            return rows

    def _masked(self, phone_enc: Any) -> str:
        return mask_phone(self.cipher.decrypt(bytes(phone_enc))) if phone_enc else "(erased)"

    def staff(self) -> list[StaffMember]:
        """Everybody who can open the console. A refresh writes a new session row, so the newest
        one says when the person last had the app or the console open."""
        with self.session_factory() as s:
            return [
                StaffMember(
                    user_id=r["id"],
                    display_name=r["display_name"],
                    phone_masked=self._masked(r["phone_enc"]),
                    status=r["status"],
                    roles=list(r["roles"]),
                    since=r["since"],
                    last_active=r["last_active"],
                    second_step_since=r["second_step_since"],
                )
                for r in s.execute(text(_STAFF_SQL)).mappings()
            ]

    def detail(self, user_id: uuid.UUID, viewer: Caller) -> AdminUserDetail:
        in_full = "admin" in viewer.roles
        with self.session_factory.begin() as s:
            r = (
                s.execute(text(f"{_ADMIN_USER_SQL} WHERE u.id = :id"), {"id": user_id})
                .mappings()
                .first()
            )
            if r is None:
                raise NotFound("user")
            skills = list(
                s.execute(
                    text(
                        "SELECT category_code FROM identity.user_skills "
                        "WHERE user_id = :id ORDER BY 1"
                    ),
                    {"id": user_id},
                ).scalars()
            )
            if in_full:
                self._log_view(s, viewer, user_id, {})
            devices = int(
                s.execute(
                    text("SELECT count(*) FROM identity.devices WHERE user_id = :id"),
                    {"id": user_id},
                ).scalar_one()
            )
        return AdminUserDetail(
            row=self._row(r, in_full),
            home_city_code=r["home_city_code"],
            bio=r["bio"],
            avatar_media_id=r["avatar_media_id"],
            skills=skills,
            rating_avg=None if r["rating_avg"] is None else float(r["rating_avg"]),
            rating_count=int(r["rating_count"]),
            jobs_done=int(r["jobs_done"]),
            consents=SqlConsents(self.session_factory).active(user_id),
            devices=devices,
        )


# ---------------------------------------------------------------- announcements (A9)
_AUDIENCE = """
    FROM identity.users u
    WHERE u.status = 'active'
      AND (CAST(:city AS text) IS NULL OR u.home_city_code = :city)
      AND (CAST(:role AS text) IS NULL OR EXISTS (
            SELECT 1 FROM identity.user_roles r WHERE r.user_id = u.id AND r.role = :role))
"""


def city_audience(
    sf: sessionmaker[Session],
    city: str | None,
    role: str | None,
    after: uuid.UUID | None,
    limit: int,
) -> list[uuid.UUID]:
    """In id order, starting behind ``after``: the sender remembers the last one."""
    with sf() as s:
        return list(
            s.execute(
                text(
                    f"SELECT u.id {_AUDIENCE} AND (CAST(:after AS uuid) IS NULL OR u.id > :after) "
                    "ORDER BY u.id LIMIT :n"
                ),
                {"city": city, "role": role, "after": after, "n": limit},
            ).scalars()
        )


def city_audience_size(sf: sessionmaker[Session], city: str | None, role: str | None) -> int:
    with sf() as s:
        return int(
            s.execute(
                text(f"SELECT count(*) {_AUDIENCE}"), {"city": city, "role": role}
            ).scalar_one()
        )
