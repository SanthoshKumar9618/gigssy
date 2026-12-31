"""Postgres adapters for Identity (doc 4: identity.users, otp_challenges, sessions).

Plain SQL through SQLAlchemy ``text()``: the schema is owned by ``sql/gigssy_schema.sql``, so
no ORM model can drift from it. One unit of work = one database transaction (doc 4).
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any

from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from gigssy.modules.identity.domain.models import (
    AccountStatus,
    Credentials,
    KycBadgeStatus,
    OtpChallenge,
    OtpChannel,
    PhoneTaken,
    PoliceBadgeStatus,
    RefreshTokenReused,
    SessionInvalid,
    UserAccount,
    UserRole,
)
from gigssy.modules.identity.infra.adapters import REFRESH_TOKEN_TTL
from gigssy.modules.identity.infra.contact import SqlContactChanges
from gigssy.modules.identity.infra.deletion import SqlDeletions
from gigssy.modules.identity.infra.holds import SqlHolds
from gigssy.modules.identity.infra.second_step import SqlSecondStep
from gigssy.shared.audit import SqlAuditLog
from gigssy.shared.kernel import (
    Clock,
    NotFound,
    StaleWrite,
    SystemClock,
    Unauthorized,
    new_id,
)
from gigssy.shared.sql_outbox import SqlOutbox

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

_USER_COLUMNS = """
    id, phone_hash, phone_enc, display_name, avatar_media_id, home_city_code, bio,
    status, kyc_status, police_status, rating_avg, rating_count, jobs_done, phone_verified,
    address_enc, version
"""


# ---------------------------------------------------------------- job-alert audience
_JOB_ALERT_AUDIENCE_SQL = """
SELECT u.id
FROM identity.users u
JOIN identity.user_roles r ON r.user_id = u.id AND r.role = 'freelancer'
WHERE u.id = ANY(:ids)
  AND u.status = 'active'
  AND (
        NOT EXISTS (SELECT 1 FROM identity.user_skills s WHERE s.user_id = u.id)
        OR EXISTS (SELECT 1 FROM identity.user_skills s
                   WHERE s.user_id = u.id AND s.category_code = :category)
      )
"""


def job_alert_audience(
    session: Session, user_ids: list[uuid.UUID], category: str
) -> set[uuid.UUID]:
    """Of ``user_ids``, who should hear about a ``category`` job: active freelancers whose
    skills include it. No skills picked yet = interested in everything (new users still get
    alerts). One query for the whole batch, never one per user (N+1)."""
    if not user_ids:
        return set()
    rows = session.execute(
        text(_JOB_ALERT_AUDIENCE_SQL), {"ids": list(user_ids), "category": category}
    ).scalars()
    return set(rows)


# ---------------------------------------------------------------- users
class SqlUsers:
    """``UserRepository`` on identity.users (+ user_roles, user_skills).

    Optimistic concurrency (doc 4): ``save`` updates only if ``version`` still matches the
    value that was loaded; otherwise another request changed the row first -> 409 CONFLICT.
    """

    def __init__(self, session: Session) -> None:
        self._s = session
        self._loaded: dict[uuid.UUID, int] = {}  # id -> version as read from the DB

    def get(self, user_id: uuid.UUID) -> UserAccount:
        row = (
            self._s.execute(
                text(f"SELECT {_USER_COLUMNS} FROM identity.users WHERE id = :id"), {"id": user_id}
            )
            .mappings()
            .first()
        )
        if row is None:
            raise NotFound("user")
        return self._hydrate(row)

    def get_by_phone_hash(self, phone_hash: bytes) -> UserAccount | None:
        row = (
            self._s.execute(
                text(f"SELECT {_USER_COLUMNS} FROM identity.users WHERE phone_hash = :h"),
                {"h": phone_hash},
            )
            .mappings()
            .first()
        )
        return None if row is None else self._hydrate(row)

    def save(self, user: UserAccount) -> None:
        params: dict[str, Any] = {
            "id": user.id,
            "phone_hash": user.phone_hash,
            "phone_enc": user.phone_enc,
            "display_name": user.display_name,
            "avatar_media_id": user.avatar_media_id,
            "home_city_code": user.home_city_code,
            "bio": user.bio,
            "status": user.status.value,
            "kyc_status": user.kyc_status.value,
            "police_status": user.police_status.value,
            "rating_avg": user.rating_avg,
            "rating_count": user.rating_count,
            "jobs_done": user.jobs_done,
            "phone_verified": user.phone_verified,
            "address_enc": user.address_enc,
        }
        if user.id in self._loaded:
            params["expected_version"] = self._loaded[user.id]
            updated = self._update(
                text(
                    """
                    UPDATE identity.users SET
                        phone_hash = :phone_hash, phone_enc = :phone_enc,
                        display_name = :display_name, avatar_media_id = :avatar_media_id,
                        home_city_code = :home_city_code, bio = :bio, status = :status,
                        kyc_status = :kyc_status, police_status = :police_status,
                        rating_avg = :rating_avg, rating_count = :rating_count,
                        jobs_done = :jobs_done, phone_verified = :phone_verified,
                        address_enc = :address_enc,
                        version = version + 1
                    WHERE id = :id AND version = :expected_version
                    RETURNING version
                    """
                ),
                params,
            ).scalar_one_or_none()
            if updated is None:
                raise StaleWrite("user was changed by another request; reload and retry")
            user.version = self._loaded[user.id] = int(updated)
        else:
            self._s.execute(
                text(
                    """
                    INSERT INTO identity.users
                        (id, phone_hash, phone_enc, display_name, avatar_media_id,
                         home_city_code, bio, status, kyc_status, police_status,
                         rating_avg, rating_count, jobs_done, phone_verified, address_enc, version)
                    VALUES
                        (:id, :phone_hash, :phone_enc, :display_name, :avatar_media_id,
                         :home_city_code, :bio, :status, :kyc_status, :police_status,
                         :rating_avg, :rating_count, :jobs_done, :phone_verified, :address_enc, 1)
                    """
                ),
                params,
            )
            user.version = self._loaded[user.id] = 1
        self._replace_roles_and_skills(user)

    # -- internals
    def _update(self, sql: Any, params: dict[str, Any]) -> Any:
        try:
            return self._s.execute(sql, params)
        except IntegrityError as exc:  # two people changed to the same number at once
            if "phone_hash" not in str(exc.orig):
                raise
            raise PhoneTaken("this mobile number is already used by another account") from exc

    def _replace_roles_and_skills(self, user: UserAccount) -> None:
        self._s.execute(
            text("DELETE FROM identity.user_roles WHERE user_id = :id AND NOT (role = ANY(:keep))"),
            {"id": user.id, "keep": [r.value for r in user.roles]},
        )
        if user.roles:
            self._s.execute(
                text(
                    "INSERT INTO identity.user_roles (user_id, role) VALUES (:id, :role) "
                    "ON CONFLICT DO NOTHING"
                ),
                [{"id": user.id, "role": r.value} for r in user.roles],
            )
        self._s.execute(
            text("DELETE FROM identity.user_skills WHERE user_id = :id"), {"id": user.id}
        )
        if user.skills:
            self._s.execute(
                text("INSERT INTO identity.user_skills (user_id, category_code) VALUES (:id, :c)"),
                [{"id": user.id, "c": c} for c in sorted(user.skills)],
            )

    def _hydrate(self, row: Any) -> UserAccount:
        user_id: uuid.UUID = row["id"]
        roles = self._s.execute(
            text("SELECT role FROM identity.user_roles WHERE user_id = :id"), {"id": user_id}
        ).scalars()
        skills = self._s.execute(
            text("SELECT category_code FROM identity.user_skills WHERE user_id = :id"),
            {"id": user_id},
        ).scalars()
        self._loaded[user_id] = int(row["version"])
        return UserAccount(
            id=user_id,
            phone_hash=bytes(row["phone_hash"]),
            phone_enc=bytes(row["phone_enc"]),
            display_name=row["display_name"],
            home_city_code=row["home_city_code"],
            avatar_media_id=row["avatar_media_id"],
            bio=row["bio"],
            status=AccountStatus(row["status"]),
            kyc_status=KycBadgeStatus(row["kyc_status"]),
            police_status=PoliceBadgeStatus(row["police_status"]),
            roles={UserRole(r) for r in roles},
            skills=set(skills),
            rating_avg=None if row["rating_avg"] is None else float(row["rating_avg"]),
            rating_count=int(row["rating_count"]),
            jobs_done=int(row["jobs_done"]),
            phone_verified=bool(row["phone_verified"]),
            address_enc=None if row["address_enc"] is None else bytes(row["address_enc"]),
            version=int(row["version"]),
        )


# ---------------------------------------------------------------- OTP challenges
class SqlOtpChallenges:
    """``OtpChallengeRepository`` on identity.otp_challenges."""

    def __init__(self, session: Session) -> None:
        self._s = session

    def latest_for_phone(self, phone_hash: bytes) -> OtpChallenge:
        # FOR UPDATE: two parallel verify attempts for one phone are serialised, so the
        # attempt counter (max 5) cannot be bypassed by racing requests.
        row = (
            self._s.execute(
                text(
                    """
                SELECT id, phone_hash, code_hash, attempts, expires_at, consumed_at,
                       host(request_ip) AS request_ip, created_at, channel
                FROM identity.otp_challenges
                WHERE phone_hash = :h
                ORDER BY created_at DESC
                LIMIT 1
                FOR UPDATE
                """
                ),
                {"h": phone_hash},
            )
            .mappings()
            .first()
        )
        if row is None:
            raise NotFound("otp_challenge")
        return OtpChallenge(
            id=row["id"],
            phone_hash=bytes(row["phone_hash"]),
            code_hash=bytes(row["code_hash"]),
            expires_at=row["expires_at"],
            attempts=int(row["attempts"]),
            consumed_at=row["consumed_at"],
            requested_at=row["created_at"],
            request_ip=row["request_ip"],
            channel=OtpChannel(row["channel"]),
        )

    def save(self, challenge: OtpChallenge) -> None:
        self._s.execute(
            text(
                """
                INSERT INTO identity.otp_challenges
                    (id, phone_hash, code_hash, attempts, expires_at, consumed_at,
                     request_ip, created_at, channel)
                VALUES
                    (:id, :phone_hash, :code_hash, :attempts, :expires_at, :consumed_at,
                     CAST(:request_ip AS inet), COALESCE(:created_at, now()), :channel)
                ON CONFLICT (id) DO UPDATE SET
                    attempts = EXCLUDED.attempts, consumed_at = EXCLUDED.consumed_at
                """
            ),
            {
                "id": challenge.id,
                "phone_hash": challenge.phone_hash,
                "code_hash": challenge.code_hash,
                "attempts": challenge.attempts,
                "expires_at": challenge.expires_at,
                "consumed_at": challenge.consumed_at,
                "request_ip": challenge.request_ip,
                "created_at": challenge.requested_at,
                "channel": challenge.channel.value,
            },
        )

    def count_for_phone_since(self, phone_hash: bytes, since: datetime) -> int:
        return int(
            self._s.execute(
                text(
                    "SELECT count(*) FROM identity.otp_challenges "
                    "WHERE phone_hash = :h AND created_at >= :since"
                ),
                {"h": phone_hash, "since": since},
            ).scalar_one()
        )

    def count_for_ip_since(self, request_ip: str, since: datetime) -> int:
        return int(
            self._s.execute(
                text(
                    "SELECT count(*) FROM identity.otp_challenges "
                    "WHERE request_ip = CAST(:ip AS inet) AND created_at >= :since"
                ),
                {"ip": request_ip, "since": since},
            ).scalar_one()
        )


# ---------------------------------------------------------------- credentials
class SqlCredentials:
    """``CredentialRepository`` on identity.credentials (email + password, one row per user)."""

    _COLS = (
        "user_id, email_hash, email_enc, password_hash, failed_attempts, locked_until, "
        "password_changed_at, email_verified_at"
    )

    def __init__(self, session: Session) -> None:
        self._s = session

    def get(self, user_id: uuid.UUID) -> Credentials | None:
        # FOR UPDATE: two wrong passwords at the same moment both count towards the lock.
        row = (
            self._s.execute(
                text(
                    f"SELECT {self._COLS} FROM identity.credentials WHERE user_id = :u FOR UPDATE"
                ),
                {"u": user_id},
            )
            .mappings()
            .first()
        )
        if row is None:
            return None
        return Credentials(
            user_id=row["user_id"],
            email_hash=None if row["email_hash"] is None else bytes(row["email_hash"]),
            email_enc=None if row["email_enc"] is None else bytes(row["email_enc"]),
            password_hash=row["password_hash"],
            failed_attempts=int(row["failed_attempts"]),
            locked_until=row["locked_until"],
            password_changed_at=row["password_changed_at"],
            email_verified_at=row["email_verified_at"],
        )

    def user_for_email(self, email_hash: bytes) -> uuid.UUID | None:
        found: uuid.UUID | None = self._s.execute(
            text("SELECT user_id FROM identity.credentials WHERE email_hash = :h"),
            {"h": email_hash},
        ).scalar_one_or_none()
        return found

    def save(self, creds: Credentials) -> None:
        from gigssy.modules.identity.domain.models import EmailTaken

        try:
            with self._s.begin_nested():  # a lost email race fails only this statement
                self._s.execute(
                    text(
                        """
                        INSERT INTO identity.credentials
                            (user_id, email_hash, email_enc, password_hash, failed_attempts,
                             locked_until, password_changed_at, email_verified_at)
                        VALUES (:u, :eh, :ee, :ph, :fa, :lu, :pc, :ev)
                        ON CONFLICT (user_id) DO UPDATE SET
                            email_hash = EXCLUDED.email_hash, email_enc = EXCLUDED.email_enc,
                            password_hash = EXCLUDED.password_hash,
                            failed_attempts = EXCLUDED.failed_attempts,
                            locked_until = EXCLUDED.locked_until,
                            password_changed_at = EXCLUDED.password_changed_at,
                            email_verified_at = EXCLUDED.email_verified_at,
                            updated_at = now()
                        """
                    ),
                    {
                        "u": creds.user_id,
                        "eh": creds.email_hash,
                        "ee": creds.email_enc,
                        "ph": creds.password_hash,
                        "fa": creds.failed_attempts,
                        "lu": creds.locked_until,
                        "pc": creds.password_changed_at,
                        "ev": creds.email_verified_at,
                    },
                )
        except IntegrityError as exc:
            raise EmailTaken("this email is already used by another account") from exc


# ---------------------------------------------------------------- unit of work
class SqlIdentityUoW:
    """One SQLAlchemy session = one Postgres transaction per ``with uow:`` block.

    Re-entrant across blocks: each ``__enter__`` opens a fresh session, so one UoW object can
    serve several sequential transactions (``VerifyOtp`` uses two).
    """

    users: SqlUsers
    challenges: SqlOtpChallenges
    credentials: SqlCredentials
    outbox: SqlOutbox
    deletions: SqlDeletions
    holds: SqlHolds
    contacts: SqlContactChanges
    second_step: SqlSecondStep
    audit: SqlAuditLog

    def __init__(self, session_factory: sessionmaker[Session]) -> None:
        self._factory = session_factory
        self._session: Session | None = None
        self._committed = False

    def __enter__(self) -> SqlIdentityUoW:
        self._session = self._factory()
        self._session.begin()
        self._committed = False
        self.users = SqlUsers(self._session)
        self.challenges = SqlOtpChallenges(self._session)
        self.credentials = SqlCredentials(self._session)
        self.outbox = SqlOutbox(self._session, aggregate_type="UserAccount")
        self.deletions = SqlDeletions(self._session)
        self.holds = SqlHolds(self._session)
        self.contacts = SqlContactChanges(self._session)
        self.second_step = SqlSecondStep(self._session)
        self.audit = SqlAuditLog(self._session)  # same transaction as the change it records
        return self

    def __exit__(self, *exc: object) -> None:
        assert self._session is not None
        try:
            if not self._committed:
                self._session.rollback()  # no commit -> nothing (rows or events) escapes
        finally:
            self._session.close()
            self._session = None

    def commit(self) -> None:
        assert self._session is not None
        self._session.commit()
        self._committed = True


# ---------------------------------------------------------------- sessions
@dataclass
class SqlSessionStore:
    """Refresh-token sessions with rotation and reuse detection (doc 3).

    Each method runs in its own short transaction. Rotating marks the old row ``revoked_at``
    and inserts a new row in the same family. Presenting an already-revoked token means it
    was stolen or replayed, so the whole family is revoked and the caller gets SESSION_REVOKED.

    One exception: the answer to a refresh can get lost on a bad network, and then the app asks
    again with the token it still has. Within ``retry_window``, while the token that replaced it
    was never used, that is a retry: the unused one is revoked and a new one is issued. It gets
    the ``revoked_at`` of the token asked with, so "something was revoked later" always means
    "the newer token was really used" (or signed out), and that stays theft.
    """

    session_factory: sessionmaker[Session]
    clock: Clock = field(default_factory=SystemClock)
    ttl: timedelta = REFRESH_TOKEN_TTL
    retry_window: timedelta = timedelta(minutes=10)

    def create_session(
        self, user_id: uuid.UUID, family_id: uuid.UUID, token_hash: bytes
    ) -> uuid.UUID:
        session_id = new_id()
        with self.session_factory.begin() as s:
            s.execute(
                text(
                    """
                    INSERT INTO identity.sessions
                        (id, user_id, family_id, refresh_token_hash, expires_at)
                    VALUES (:id, :user_id, :family_id, :h, :expires_at)
                    """
                ),
                {
                    "id": session_id,
                    "user_id": user_id,
                    "family_id": family_id,
                    "h": token_hash,
                    "expires_at": self.clock.now() + self.ttl,
                },
            )
        return session_id

    def rotate_session(self, old_hash: bytes, new_hash: bytes) -> tuple[uuid.UUID, uuid.UUID]:
        now = self.clock.now()
        reused_family: uuid.UUID | None = None
        with self.session_factory.begin() as s:
            # One refresh per family at a time. A row lock is not enough: a retry touches two rows.
            s.execute(
                text(
                    "SELECT pg_advisory_xact_lock(hashtextextended(family_id::text, 0)) "
                    "FROM identity.sessions WHERE refresh_token_hash = :h"
                ),
                {"h": old_hash},
            )
            row = (
                s.execute(
                    text(
                        """
                    SELECT user_id, family_id, expires_at, revoked_at, second_step_at
                    FROM identity.sessions WHERE refresh_token_hash = :h FOR UPDATE
                    """
                    ),
                    {"h": old_hash},
                )
                .mappings()
                .first()
            )
            if row is None:
                raise SessionInvalid("unknown refresh token")
            revoked_at = row["revoked_at"]
            if revoked_at is not None and not self._is_retry(s, row["family_id"], revoked_at, now):
                reused_family = row["family_id"]
                self._revoke_family(s, row["family_id"], now)
            elif row["expires_at"] <= now:
                raise SessionInvalid("refresh token expired; log in again")
            else:
                # The one live token of the family: the one asked with, or its unused successor.
                self._revoke_family(s, row["family_id"], revoked_at or now)
                s.execute(
                    text(
                        """
                        INSERT INTO identity.sessions
                            (id, user_id, family_id, refresh_token_hash, expires_at,
                             second_step_at)
                        VALUES (:id, :user_id, :family_id, :h, :expires_at, :second_step_at)
                        """
                    ),
                    {
                        "id": new_id(),
                        "user_id": row["user_id"],
                        "family_id": row["family_id"],
                        "h": new_hash,
                        "expires_at": now + self.ttl,
                        "second_step_at": row["second_step_at"],
                    },
                )
                return row["user_id"], row["family_id"]
        # Raised only after the family revocation above has committed.
        raise RefreshTokenReused(f"refresh token reuse detected (family {reused_family})")

    def _is_retry(
        self, s: Session, family_id: uuid.UUID, revoked_at: datetime, now: datetime
    ) -> bool:
        if now - revoked_at > self.retry_window:
            return False
        return bool(
            s.execute(
                text(
                    "SELECT count(*) FILTER (WHERE revoked_at IS NULL) = 1 "
                    "AND count(*) FILTER (WHERE revoked_at > :r) = 0 "
                    "FROM identity.sessions WHERE family_id = :f"
                ),
                {"r": revoked_at, "f": family_id},
            ).scalar_one()
        )

    def revoke_family(self, family_id: uuid.UUID) -> None:
        with self.session_factory.begin() as s:
            self._revoke_family(s, family_id, self.clock.now())

    def revoke_by_token(self, token_hash: bytes) -> None:
        with self.session_factory.begin() as s:
            family = s.execute(
                text("SELECT family_id FROM identity.sessions WHERE refresh_token_hash = :h"),
                {"h": token_hash},
            ).scalar_one_or_none()
            if family is not None:
                self._revoke_family(s, family, self.clock.now())

    def revoke_all_for_user(self, user_id: uuid.UUID) -> None:
        """After a password reset: every device signs in again."""
        with self.session_factory.begin() as s:
            s.execute(
                text(
                    "UPDATE identity.sessions SET revoked_at = :now "
                    "WHERE user_id = :u AND revoked_at IS NULL"
                ),
                {"now": self.clock.now(), "u": user_id},
            )

    def second_step_at(self, user_id: uuid.UUID, family_id: uuid.UUID) -> datetime | None:
        """When this sign-in passed the staff second step. Unauthorized = it has ended."""
        with self.session_factory() as s:
            row = s.execute(
                text(
                    "SELECT second_step_at FROM identity.sessions "
                    "WHERE family_id = :f AND user_id = :u AND revoked_at IS NULL"
                ),
                {"f": family_id, "u": user_id},
            ).first()
        if row is None:
            raise Unauthorized("this session has ended")
        at: datetime | None = row[0]
        return at

    @staticmethod
    def _revoke_family(s: Session, family_id: uuid.UUID, now: datetime) -> None:
        s.execute(
            text(
                "UPDATE identity.sessions SET revoked_at = :now "
                "WHERE family_id = :f AND revoked_at IS NULL"
            ),
            {"now": now, "f": family_id},
        )
