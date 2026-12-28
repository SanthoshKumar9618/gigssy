import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { AppState, type AppStateStatus } from "react-native";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "../api/instance";
import { useSession } from "../auth/SessionContext";
import { WS_URL } from "../config/env";
import { ChatSocket, type ServerFrame, type SocketState } from "./chatSocket";

interface WireMessage {
  message_id: string;
  conversation_id: string;
  sender_id: string | null;
  client_msg_id: string | null;
  kind: string;
  body: string;
  created_at: string;
}

interface ChatSocketValue {
  socket: ChatSocket | null;
  state: SocketState;
}

const ChatSocketContext = createContext<ChatSocketValue>({ socket: null, state: "idle" });

/**
 * Puts a pushed message into its thread's cache once (by message_id), newest first. If the
 * thread already has it (the sender's own copy, added on the ack with the text as typed), the
 * server's copy replaces it: only that one has phone numbers and links hidden.
 */
export function applyPushedMessage(queryClient: Pick<QueryClient, "setQueryData" | "invalidateQueries">, frame: ServerFrame) {
  if (frame.type !== "message.new" || !frame.message) return;
  const m = frame.message as WireMessage;
  queryClient.setQueryData<WireMessage[]>(["conversations", m.conversation_id, "messages"], (old) =>
    !old
      ? old
      : old.some((x) => x.message_id === m.message_id)
        ? old.map((x) => (x.message_id === m.message_id ? m : x))
        : [m, ...old],
  );
  void queryClient.invalidateQueries({ queryKey: ["conversations"], exact: true }); // unread + last line
}

/**
 * One socket for the signed-in user while the app is in the foreground. In the background
 * it is closed (the OS would kill it anyway); coming back reconnects and refetches.
 */
export function ChatSocketProvider({ children, makeSocket }: { children: React.ReactNode; makeSocket?: () => ChatSocket }) {
  const { status } = useSession();
  const queryClient = useQueryClient();
  const socket = useMemo(
    () => (makeSocket ? makeSocket() : new ChatSocket({ url: WS_URL, getToken: (fresh) => api.socketToken(fresh) })),
    [makeSocket],
  );
  const [state, setState] = useState<SocketState>(socket.state);

  useEffect(() => socket.onState(setState), [socket]);

  useEffect(
    () =>
      socket.onFrame((frame) => {
        if (frame.type === "ready") {
          // Missed frames while away: the database is the truth, so catch up over REST.
          void queryClient.invalidateQueries({ queryKey: ["conversations"] });
        }
        applyPushedMessage(queryClient, frame);
      }),
    [socket, queryClient],
  );

  useEffect(() => {
    if (status !== "signedIn") {
      socket.stop();
      return;
    }
    if (AppState.currentState === "active") socket.start();
    const sub = AppState.addEventListener("change", (s: AppStateStatus) => {
      if (s === "active") socket.start();
      else if (s === "background") socket.stop();
    });
    return () => {
      sub.remove();
      socket.stop();
    };
  }, [status, socket]);

  const value = useMemo(() => ({ socket, state }), [socket, state]);
  return <ChatSocketContext.Provider value={value}>{children}</ChatSocketContext.Provider>;
}

export function useChatSocket(): ChatSocketValue {
  return useContext(ChatSocketContext);
}
