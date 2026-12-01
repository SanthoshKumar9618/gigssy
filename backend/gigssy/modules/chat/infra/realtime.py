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


class PgNotifyBridge:
    """One asyncpg connection per API instance, LISTENing for committed chat messages."""

    def __init__(self, dsn: str, hub: ChatHub) -> None:
        self._dsn = dsn
        self._hub = hub
        self._conn: Any = None
        self._tasks: set[asyncio.Task[int]] = set()

    def _on_notify(self, _conn: Any, _pid: int, _channel: str, payload: str) -> None:
        task = asyncio.get_running_loop().create_task(self._hub.deliver(json.loads(payload)))
        self._tasks.add(task)  # keep a reference until done (asyncio only holds weak refs)
        task.add_done_callback(self._tasks.discard)

    async def start(self) -> bool:
        import asyncpg  # type: ignore[import-untyped]

        dsn = self._dsn.replace("postgresql+asyncpg://", "postgresql://")
        ssl = "require" if "ssl=require" in dsn else None
        try:
            self._conn = await asyncpg.connect(dsn.split("?")[0], ssl=ssl, timeout=5)
            await self._conn.add_listener(NOTIFY_CHANNEL, self._on_notify)
        except Exception:  # chat REST still works; live delivery is degraded, not down
            logger.exception("chat_listen_failed")
            self._conn = None
            return False
        return True

    async def stop(self) -> None:
        if self._conn is not None:
            with contextlib.suppress(Exception):
                await self._conn.close()
            self._conn = None
