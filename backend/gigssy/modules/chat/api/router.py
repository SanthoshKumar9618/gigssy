"""Chat endpoints (doc 3): REST for lists/history/sending, one WebSocket per device for live.

WebSocket protocol (``/v1/ws``), JSON frames:

client -> server                                   server -> client
{"type":"auth","token":"<access token>"} (first)   {"type":"ready","user_id":...}
{"type":"ping"}  (every 25 s)                      {"type":"pong"}
{"type":"message.send","conversation_id":...,      {"type":"message.ack","client_msg_id":...,
 "body":"...","client_msg_id":"<uuid>"}             "message_id":...,"duplicate":false}
{"type":"read","conversation_id":...}              {"type":"message.new","message":{...}}
                                                   {"type":"error","code":...,"detail":...}

The token goes in the first frame, not the URL: URLs end up in proxy and server logs.
After a reconnect the app fetches history over REST (the database is the truth).
"""

from __future__ import annotations

import asyncio
import uuid
from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Request, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from gigssy.modules.chat.application.chat import MessageView
from gigssy.modules.chat.infra.wiring import ChatServices
from gigssy.shared.auth import CurrentUser
from gigssy.shared.kernel import DomainError

router = APIRouter(tags=["chat"])

AUTH_TIMEOUT_SECONDS = 10


def get_chat(request: Request) -> ChatServices:
    services: ChatServices = request.app.state.chat
    return services


Chat = Annotated[ChatServices, Depends(get_chat)]


class SendMessageBody(BaseModel):
    body: str = Field(..., min_length=1, max_length=2000)
    client_msg_id: uuid.UUID | None = Field(
        default=None, description="Made on the phone per message; a retry with it is a no-op"
    )


class MessageOut(BaseModel):
    message_id: uuid.UUID
    conversation_id: uuid.UUID
    sender_id: uuid.UUID | None
    client_msg_id: uuid.UUID | None
    kind: str
    body: str
    created_at: datetime
    duplicate: bool = False

    @classmethod
    def of(cls, m: MessageView) -> MessageOut:
        return cls(**m.__dict__)


@router.get("/conversations")
def list_conversations(
    user_id: CurrentUser, chat: Chat, limit: Annotated[int, Query(ge=1, le=100)] = 50
) -> list[dict[str, Any]]:
    """My chats, newest activity first, with the other person's name and my unread count."""
    return chat.queries().conversations(user_id, limit)


@router.get("/applications/{application_id}/conversation")
def conversation_for_application(
    application_id: uuid.UUID, user_id: CurrentUser, chat: Chat
) -> dict[str, str]:
    """From an accepted application to its chat."""
    return {"conversation_id": str(chat.queries().for_application(user_id, application_id))}


@router.get("/conversations/{conversation_id}/messages", response_model=list[MessageOut])
def list_messages(
    conversation_id: uuid.UUID,
    user_id: CurrentUser,
    chat: Chat,
    before: datetime | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> list[MessageOut]:
    """Newest first; pass the oldest ``created_at`` you have as ``before`` for the next page."""
    return [
        MessageOut.of(m) for m in chat.queries().history(user_id, conversation_id, before, limit)
    ]


@router.post(
    "/conversations/{conversation_id}/messages", status_code=201, response_model=MessageOut
)
def send_message_http(
    conversation_id: uuid.UUID, body: SendMessageBody, user_id: CurrentUser, chat: Chat
) -> MessageOut:
    """Fallback when the socket is down. Same rules as the WebSocket send."""
    return MessageOut.of(chat.send()(user_id, conversation_id, body.body, body.client_msg_id))


@router.post("/conversations/{conversation_id}/read", status_code=204)
def mark_read(conversation_id: uuid.UUID, user_id: CurrentUser, chat: Chat) -> None:
    chat.queries().mark_read(user_id, conversation_id)


# ---------------------------------------------------------------- online / last seen
class PresenceOut(BaseModel):
    user_id: uuid.UUID
    online: bool = Field(description="Has the Gigssy app open now (seen in the last minute)")
    last_seen_at: datetime


class MyPresence(BaseModel):
    visible: bool = Field(description="Other people see when I'm online and when I was last seen")


@router.get("/presence", response_model=list[PresenceOut])
def presence(
    user_id: CurrentUser,
    chat: Chat,
    user_ids: Annotated[list[uuid.UUID], Query(min_length=1, max_length=100)],
) -> list[PresenceOut]:
    """Who of these is online. A person who isn't in the answer hides it, is blocked, or never
    opened the app: the answer doesn't say which."""
    return [
        PresenceOut(user_id=p.user_id, online=p.online, last_seen_at=p.last_seen_at)
        for p in chat.presence_for(user_id, user_ids)
    ]


@router.get("/me/presence", response_model=MyPresence)
def my_presence(user_id: CurrentUser, chat: Chat) -> MyPresence:
    return MyPresence(visible=not chat.presence.is_hidden(user_id))


@router.put("/me/presence", response_model=MyPresence)
def set_my_presence(body: MyPresence, user_id: CurrentUser, chat: Chat) -> MyPresence:
    """The switch "Show when I'm online". Gigssy's admins still see it."""
    chat.presence.set_hidden(user_id, not body.visible)
    return body


# ---------------------------------------------------------------- WebSocket
async def _authenticate(ws: WebSocket) -> uuid.UUID | None:
    try:
        frame = await asyncio.wait_for(ws.receive_json(), AUTH_TIMEOUT_SECONDS)
    except (TimeoutError, WebSocketDisconnect, ValueError):
        return None
    if not isinstance(frame, dict) or frame.get("type") != "auth":
        return None
    try:
        user_id, _roles = ws.app.state.token_verifier.verify(str(frame.get("token", "")))
    except DomainError:
        return None
    return uuid.UUID(str(user_id))


async def _handle(ws: WebSocket, chat: ChatServices, user_id: uuid.UUID, frame: Any) -> None:
    kind = frame.get("type") if isinstance(frame, dict) else None
    if kind == "ping":
        await run_in_threadpool(chat.presence.touch, user_id)
        await ws.send_json({"type": "pong"})
    elif kind == "message.send":
        cmid = frame.get("client_msg_id")
        try:
            msg = await run_in_threadpool(
                chat.send(),
                user_id,
                uuid.UUID(str(frame.get("conversation_id"))),
                str(frame.get("body", "")),
                uuid.UUID(str(cmid)) if cmid else None,
            )
        except (DomainError, ValueError) as exc:
            code = getattr(exc, "code", "BAD_FRAME")
            await ws.send_json(
                {"type": "error", "code": code, "detail": str(exc), "client_msg_id": cmid}
            )
            return
        await ws.send_json(
            {
                "type": "message.ack",
                "client_msg_id": cmid,
                "message_id": str(msg.message_id),
                "created_at": msg.created_at.isoformat(),
                "duplicate": msg.duplicate,
            }
        )
    elif kind == "read":
        try:
            await run_in_threadpool(
                chat.queries().mark_read, user_id, uuid.UUID(str(frame.get("conversation_id")))
            )
        except (DomainError, ValueError) as exc:
            await ws.send_json(
                {"type": "error", "code": getattr(exc, "code", "BAD_FRAME"), "detail": str(exc)}
            )
    else:
        await ws.send_json({"type": "error", "code": "UNKNOWN_FRAME", "detail": str(kind)})


@router.websocket("/ws")
async def chat_websocket(websocket: WebSocket) -> None:
    await websocket.accept()
    user_id = await _authenticate(websocket)
    if user_id is None:
        await websocket.close(code=4401, reason="auth required")  # 44xx = app-defined
        return
    chat: ChatServices = websocket.app.state.chat
    chat.hub.add(user_id, websocket)
    try:
        await run_in_threadpool(chat.presence.touch, user_id)
        await websocket.send_json({"type": "ready", "user_id": str(user_id)})
        while True:
            frame = await websocket.receive_json()
            await _handle(websocket, chat, user_id, frame)
    except WebSocketDisconnect:
        pass
    finally:
        chat.hub.remove(user_id, websocket)
