"""Chat FastAPI REST + WebSocket endpoints (doc 3)."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field

from gigssy.shared.kernel import new_id

router = APIRouter(tags=["chat"])


class SendMessageBody(BaseModel):
    body: str = Field(..., min_length=1, max_length=2000)
    client_msg_id: uuid.UUID | None = None


@router.get("/conversations")
def list_conversations() -> dict[str, object]:
    return {"items": []}


@router.get("/conversations/{conversation_id}/messages")
def list_messages(conversation_id: uuid.UUID, before: str | None = None) -> dict[str, object]:
    return {"conversation_id": str(conversation_id), "items": [], "before": before}


@router.post("/conversations/{conversation_id}/messages", status_code=201)
def send_message_http(conversation_id: uuid.UUID, body: SendMessageBody) -> dict[str, str]:
    return {"id": str(new_id()), "conversation_id": str(conversation_id), "status": "sent"}


@router.websocket("/ws")
async def chat_websocket(websocket: WebSocket) -> None:
    """Single WebSocket per device; handles message.send and ping/pong heartbeat."""
    await websocket.accept()
    try:
        while True:
            frame = await websocket.receive_json()
            if frame.get("type") == "ping":
                await websocket.send_json({"type": "pong"})
            elif frame.get("type") == "message.send":
                await websocket.send_json(
                    {"type": "message.ack", "client_msg_id": frame.get("client_msg_id")}
                )
    except WebSocketDisconnect:
        return
