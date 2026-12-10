"""Live chat delivery (doc 3: one WebSocket per device).

``ChatHub`` keeps THIS API instance's open sockets (user id -> sockets). ``PgNotifyBridge``
LISTENs on Postgres channel ``gigssy_chat``; every committed message arrives as a NOTIFY on
every instance, and each instance forwards it to the sockets it holds. So two users on two
different Cloud Run instances still chat live, with no Redis (doc 9 mentions Redis for the
fan-out at larger scale; NOTIFY is enough for the pilot).

Pushes are hints, the database is the truth: a phone that missed a frame (offline, reconnect)
fetches ``GET /v1/conversations/{id}/messages`` and catches up.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import uuid
from collections import defaultdict
from typing import Any

from gigssy.modules.chat.infra.postgres import NOTIFY_CHANNEL
from gigssy.shared.observability import get_logger

logger = get_logger(__name__)


class ChatHub:
    def __init__(self) -> None:
        self._sockets: dict[uuid.UUID, set[Any]] = defaultdict(set)

    def add(self, user_id: uuid.UUID, ws: Any) -> None:
        self._sockets[user_id].add(ws)

    def remove(self, user_id: uuid.UUID, ws: Any) -> None:
        self._sockets[user_id].discard(ws)
        if not self._sockets[user_id]:
            del self._sockets[user_id]

    def connected(self, user_id: uuid.UUID) -> bool:
        return bool(self._sockets.get(user_id))

    async def deliver(self, frame: dict[str, Any]) -> int:
        sent = 0
        for raw in frame.get("recipients", []):
            for ws in list(self._sockets.get(uuid.UUID(raw), ())):
                try:
                    await ws.send_json({k: v for k, v in frame.items() if k != "recipients"})
                    sent += 1
                except Exception:  # a dead socket: its own handler will clean it up
                    logger.debug("chat_socket_send_failed")
        return sent


RETRY_MIN_SECONDS = 1.0
RETRY_MAX_SECONDS = 30.0


class PgNotifyBridge:
    """One asyncpg connection per API instance, LISTENing for committed chat messages.

    It never blocks or breaks startup: if Postgres isn't reachable (DB container still
    starting, a restart, a network blip), it logs one warning and keeps retrying in the
    background with backoff (1 s, 2 s, 4 s ... every 30 s). If the connection drops later, it
    reconnects the same way. Messages sent meanwhile are not lost: they are in the database and
    phones fetch them when they reconnect; only the live push is delayed.
    """

    def __init__(
        self,
        dsn: str,
        hub: ChatHub,
        retry_min: float = RETRY_MIN_SECONDS,
        retry_max: float = RETRY_MAX_SECONDS,
    ) -> None:
        self._dsn = dsn
        self._hub = hub
        self._retry_min = retry_min
        self._retry_max = retry_max
        self._conn: Any = None
        self._tasks: set[asyncio.Task[int]] = set()
        self._supervisor: asyncio.Task[None] | None = None
        self._stopping = False

    @property
    def connected(self) -> bool:
        return self._conn is not None

    def _on_notify(self, _conn: Any, _pid: int, _channel: str, payload: str) -> None:
        task = asyncio.get_running_loop().create_task(self._hub.deliver(json.loads(payload)))
        self._tasks.add(task)  # keep a reference until done (asyncio only holds weak refs)
        task.add_done_callback(self._tasks.discard)

    async def _connect(self) -> bool:
        import asyncpg  # type: ignore[import-untyped]

        dsn = self._dsn.replace("postgresql+asyncpg://", "postgresql://")
        ssl = "require" if "ssl=require" in dsn else None
        conn: Any = None
        try:
            conn = await asyncpg.connect(dsn.split("?")[0], ssl=ssl, timeout=5)
            await conn.add_listener(NOTIFY_CHANNEL, self._on_notify)
            conn.add_termination_listener(self._on_connection_lost)
        except Exception as exc:  # chat REST still works; only live delivery waits
            if conn is not None:
                with contextlib.suppress(Exception):
                    await conn.close()
            logger.warning(
                "chat_listen_unavailable",
                extra={"error": f"{type(exc).__name__}: {exc}", "retrying": True},
            )
            return False
        self._conn = conn
        logger.info("chat_listen_connected")
        return True

    def _on_connection_lost(self, _conn: Any) -> None:
        self._conn = None
        if not self._stopping:
            logger.warning("chat_listen_lost", extra={"retrying": True})
            self._ensure_supervisor()

    def _ensure_supervisor(self) -> None:
        if self._supervisor is None or self._supervisor.done():
            self._supervisor = asyncio.get_running_loop().create_task(self._reconnect_forever())

    async def _reconnect_forever(self) -> None:
        delay = self._retry_min
        while not self._stopping:
            await asyncio.sleep(delay)
            if self._stopping or await self._connect():
                return
            delay = min(delay * 2, self._retry_max)

    async def start(self) -> bool:
        """Connect now if possible (True); otherwise keep trying in the background (False)."""
        self._stopping = False
        if await self._connect():
            return True
        self._ensure_supervisor()
        return False

    async def stop(self) -> None:
        self._stopping = True
        if self._supervisor is not None:
            self._supervisor.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await self._supervisor
            self._supervisor = None
        if self._conn is not None:
            with contextlib.suppress(Exception):
                await self._conn.close()
            self._conn = None
