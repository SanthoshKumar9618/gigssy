import { useEffect, useRef, useState } from "react";

const WS_URL = process.env.EXPO_PUBLIC_WS_URL ?? "wss://api.gigssy.com/v1/ws";

export interface WsFrame {
  type: "message.new" | "application.updated" | "unlock.granted" | "pong" | "message.ack";
  event_id?: string;
  client_msg_id?: string;
  payload?: Record<string, unknown>;
}

/**
 * Single WebSocket per device with 25s heartbeat and last_event_id resume (doc 3).
 */
export function useChatSocket(token: string | null, onFrame: (frame: WsFrame) => void) {
  const [connected, setConnected] = useState(false);
  const lastEventIdRef = useRef<string | null>(null);
  const socketRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    if (!token) return;
    const url = lastEventIdRef.current
      ? `${WS_URL}?last_event_id=${encodeURIComponent(lastEventIdRef.current)}`
      : WS_URL;
    const ws = new WebSocket(url);
    socketRef.current = ws;

    ws.onopen = () => setConnected(true);
    ws.onclose = () => setConnected(false);
    ws.onmessage = (ev) => {
      const parsed = JSON.parse(String(ev.data)) as WsFrame;
      if (parsed.event_id) {
        lastEventIdRef.current = parsed.event_id;
      }
      onFrame(parsed);
    };

    const heartbeat = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "ping" }));
      }
    }, 25_000);

    return () => {
      clearInterval(heartbeat);
      ws.close();
    };
  }, [token, onFrame]);

  function sendChatMessage(conversationId: string, body: string, clientMsgId: string) {
    if (socketRef.current?.readyState === WebSocket.OPEN) {
      socketRef.current.send(
        JSON.stringify({
          type: "message.send",
          conversation_id: conversationId,
          body,
          client_msg_id: clientMsgId,
        })
      );
      return true;
    }
    return false; // Caller falls back to POST /v1/conversations/{id}/messages
  }

  return { connected, sendChatMessage };
}
