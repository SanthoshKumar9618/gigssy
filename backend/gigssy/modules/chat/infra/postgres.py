"""Postgres adapter for Chat (doc 4: chat.conversations, participants, messages, presence).

Live delivery uses Postgres ``NOTIFY``: it is sent INSIDE the transaction that inserts the
message, and Postgres only delivers it when that transaction commits. So a socket never sees
a message that was rolled back, and every API instance (each LISTENs) hears every message.
"""

from __future__ import annotations

import json
import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import text

from gigssy.shared.sql_outbox import SqlOutbox

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

NOTIFY_CHANNEL = "gigssy_chat"


@dataclass(frozen=True)
class ConversationRow:
    id: uuid.UUID
    job_id: uuid.UUID
    application_id: uuid.UUID
    participants: dict[uuid.UUID, str]  # user_id -> 'client' | 'freelancer'


@dataclass(frozen=True)
class MessageRow:
    id: uuid.UUID
    conversation_id: uuid.UUID
    sender_id: uuid.UUID | None
    client_msg_id: uuid.UUID | None
    kind: str
    body: str
    created_at: datetime


def _msg(r: Any) -> MessageRow:
    return MessageRow(
        r["id"],
        r["conversation_id"],
        r["sender_id"],
        r["client_msg_id"],
        r["kind"],
        r["body"],
        r["created_at"],
    )


_MSG_COLS = "id, conversation_id, sender_id, client_msg_id, kind, body, created_at"


class SqlChat:
    """chat.* on ONE session (the unit of work's transaction)."""

    def __init__(self, session: Session) -> None:
        self._s = session

    def _rows(self, sql: str, params: dict[str, Any]) -> list[Any]:
        return list(self._s.execute(text(sql), params).mappings().all())

    # ------------------------------------------------------------ conversations
    def open(
        self,
        conversation_id: uuid.UUID,
        job_id: uuid.UUID,
        application_id: uuid.UUID,
        client_id: uuid.UUID,
        freelancer_id: uuid.UUID,
    ) -> bool:
        """False = this application already has its conversation (redelivered event)."""
        created = self._s.execute(
            text(
                "INSERT INTO chat.conversations (id, job_id, application_id) "
                "VALUES (:id, :job, :app) ON CONFLICT (application_id) DO NOTHING RETURNING id"
            ),
            {"id": conversation_id, "job": job_id, "app": application_id},
        ).first()
        if created is None:
            return False
        self._s.execute(
            text(
                "INSERT INTO chat.participants (conversation_id, user_id, role) "
                "VALUES (:c, :client, 'client'), (:c, :fl, 'freelancer')"
            ),
            {"c": conversation_id, "client": client_id, "fl": freelancer_id},
        )
        return True

    def get(self, conversation_id: uuid.UUID, *, lock: bool = False) -> ConversationRow | None:
        rows = self._rows(
            f"""
            SELECT c.id, c.job_id, c.application_id
            FROM chat.conversations c WHERE c.id = :id {"FOR UPDATE" if lock else ""}
            """,
            {"id": conversation_id},
        )
        if not rows:
            return None
        parts = self._rows(
            "SELECT user_id, role FROM chat.participants WHERE conversation_id = :id",
            {"id": conversation_id},
        )
        r = rows[0]
        return ConversationRow(
            r["id"], r["job_id"], r["application_id"], {p["user_id"]: p["role"] for p in parts}
        )

    def by_application(self, application_id: uuid.UUID) -> uuid.UUID | None:
        rows = self._rows(
            "SELECT id FROM chat.conversations WHERE application_id = :a", {"a": application_id}
        )
        return rows[0]["id"] if rows else None

    def on_gig(self, job_id: uuid.UUID, a: uuid.UUID, b: uuid.UUID) -> uuid.UUID | None:
        """The chat these two people have on this gig, in either role."""
        rows = self._rows(
            """
            SELECT c.id FROM chat.conversations c
            JOIN chat.participants pa ON pa.conversation_id = c.id AND pa.user_id = :a
            JOIN chat.participants pb ON pb.conversation_id = c.id AND pb.user_id = :b
            WHERE c.job_id = :j
            """,
            {"j": job_id, "a": a, "b": b},
        )
        return rows[0]["id"] if rows else None

    def list_for(
        self, user_id: uuid.UUID, limit: int, hidden: frozenset[uuid.UUID] = frozenset()
    ) -> list[dict[str, Any]]:
        """Inbox of chats: newest activity first, with the other person and unread count."""
        return [
            dict(r)
            for r in self._rows(
                """
                SELECT c.id AS conversation_id, c.job_id, c.application_id, c.last_message_at,
                       me.role AS my_role, other.user_id AS other_user_id,
                       pp.display_name AS other_name,
                       (SELECT m.body FROM chat.messages m WHERE m.conversation_id = c.id
                        ORDER BY m.created_at DESC LIMIT 1) AS last_body,
                       (SELECT count(*) FROM chat.messages m
                        WHERE m.conversation_id = c.id
                          AND m.sender_id IS DISTINCT FROM :u
                          AND (me.last_read_at IS NULL OR m.created_at > me.last_read_at))
                           AS unread
                FROM chat.participants me
                JOIN chat.conversations c ON c.id = me.conversation_id
                JOIN chat.participants other
                  ON other.conversation_id = c.id AND other.user_id <> me.user_id
                LEFT JOIN identity.public_profiles pp ON pp.id = other.user_id
                WHERE me.user_id = :u
                  AND NOT (other.user_id = ANY(CAST(:hidden AS uuid[])))
                ORDER BY COALESCE(c.last_message_at, c.created_at) DESC
                LIMIT :limit
                """,
                {"u": user_id, "limit": limit, "hidden": [str(h) for h in hidden]},
            )
        ]

    # ------------------------------------------------------------ messages
    def find_retry(
        self, conversation_id: uuid.UUID, sender_id: uuid.UUID, client_msg_id: uuid.UUID
    ) -> MessageRow | None:
        rows = self._rows(
            f"SELECT {_MSG_COLS} FROM chat.messages WHERE conversation_id = :c "
            "AND sender_id = :s AND client_msg_id = :k LIMIT 1",
            {"c": conversation_id, "s": sender_id, "k": client_msg_id},
        )
        return _msg(rows[0]) if rows else None

    def insert(
        self,
        message_id: uuid.UUID,
        conversation_id: uuid.UUID,
        sender_id: uuid.UUID | None,
        client_msg_id: uuid.UUID | None,
        kind: str,
        body: str,
        at: datetime,
    ) -> MessageRow:
        r = self._rows(
            f"""
            INSERT INTO chat.messages
                (id, conversation_id, sender_id, client_msg_id, kind, body, created_at)
            VALUES (:id, :c, :s, :k, :kind, :body, :at)
            RETURNING {_MSG_COLS}
            """,
            {
                "id": message_id,
                "c": conversation_id,
                "s": sender_id,
                "k": client_msg_id,
                "kind": kind,
                "body": body,
                "at": at,
            },
        )[0]
        self._s.execute(
            text("UPDATE chat.conversations SET last_message_at = :at WHERE id = :c"),
            {"at": at, "c": conversation_id},
        )
        return _msg(r)

    def history(
        self, conversation_id: uuid.UUID, before: datetime | None, limit: int
    ) -> list[MessageRow]:
        rows = self._rows(
            f"""
            SELECT {_MSG_COLS} FROM chat.messages
            WHERE conversation_id = :c
              AND (CAST(:before AS timestamptz) IS NULL
                   OR created_at < CAST(:before AS timestamptz))
            ORDER BY created_at DESC, id DESC
            LIMIT :limit
            """,
            {"c": conversation_id, "before": before, "limit": limit},
        )
        return [_msg(r) for r in rows]

    def mark_read(self, conversation_id: uuid.UUID, user_id: uuid.UUID, at: datetime) -> None:
        self._s.execute(
            text(
                "UPDATE chat.participants SET last_read_at = GREATEST(COALESCE(last_read_at, "
                ":at), :at) WHERE conversation_id = :c AND user_id = :u"
            ),
            {"c": conversation_id, "u": user_id, "at": at},
        )

    def notify(self, payload: dict[str, Any]) -> None:
        """Delivered by Postgres to every LISTENing API instance when this transaction commits."""
        self._s.execute(
            text("SELECT pg_notify(:ch, :p)"),
            {"ch": NOTIFY_CHANNEL, "p": json.dumps(payload, default=str)},
        )


class SqlChatUoW:
    chat: SqlChat
    outbox: SqlOutbox

    def __init__(self, session_factory: sessionmaker[Session]) -> None:
        self._factory = session_factory
        self._session: Session | None = None
        self._committed = False

    def __enter__(self) -> SqlChatUoW:
        self._session = self._factory()
        self._session.begin()
        self._committed = False
        self.chat = SqlChat(self._session)
        self.outbox = SqlOutbox(self._session, aggregate_type="Conversation")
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


@dataclass(frozen=True)
class Presence:
    user_id: uuid.UUID
    online: bool
    last_seen_at: datetime
    hidden: bool  # they switched "Show when I'm online" off


@dataclass
class SqlPresence:
    """chat.presence: when each user's socket last said hello (heartbeat every 25 s), and
    whether other people may see that."""

    session_factory: sessionmaker[Session]

    def of(self, user_ids: Sequence[uuid.UUID], online_seconds: int) -> list[Presence]:
        """The truth, hidden or not: the caller decides who may see it. Nobody without a row."""
        with self.session_factory() as s:
            rows = s.execute(
                text(
                    "SELECT user_id, last_seen_at, hidden, "
                    "last_seen_at > now() - make_interval(secs => :sec) AS online "
                    "FROM chat.presence WHERE user_id = ANY(:ids)"
                ),
                {"ids": list(user_ids), "sec": online_seconds},
            ).mappings()
            return [Presence(**r) for r in rows]

    def online_now(self, online_seconds: int) -> list[uuid.UUID]:
        with self.session_factory() as s:
            return list(
                s.execute(
                    text(
                        "SELECT user_id FROM chat.presence "
                        "WHERE last_seen_at > now() - make_interval(secs => :sec)"
                    ),
                    {"sec": online_seconds},
                ).scalars()
            )

    def is_hidden(self, user_id: uuid.UUID) -> bool:
        with self.session_factory() as s:
            return bool(
                s.execute(
                    text("SELECT hidden FROM chat.presence WHERE user_id = :u"), {"u": user_id}
                ).scalar()
            )

    def set_hidden(self, user_id: uuid.UUID, hidden: bool) -> None:
        """No row yet = they have the app open for the first time, so "seen now" is true."""
        with self.session_factory.begin() as s:
            s.execute(
                text(
                    "INSERT INTO chat.presence (user_id, hidden) VALUES (:u, :h) "
                    "ON CONFLICT (user_id) DO UPDATE SET hidden = excluded.hidden"
                ),
                {"u": user_id, "h": hidden},
            )

    def touch(self, user_id: uuid.UUID) -> None:
        with self.session_factory.begin() as s:
            s.execute(
                text(
                    "INSERT INTO chat.presence (user_id) VALUES (:u) "
                    "ON CONFLICT (user_id) DO UPDATE SET last_seen_at = now()"
                ),
                {"u": user_id},
            )

    def seen_within(self, user_id: uuid.UUID, seconds: int) -> bool:
        with self.session_factory() as s:
            return bool(
                s.execute(
                    text(
                        "SELECT EXISTS (SELECT 1 FROM chat.presence WHERE user_id = :u "
                        "AND last_seen_at > now() - make_interval(secs => :sec))"
                    ),
                    {"u": user_id, "sec": seconds},
                ).scalar_one()
            )
