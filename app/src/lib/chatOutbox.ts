import { istDay } from "./notifications";

/**
 * Messages the phone is still sending, shown in the thread next to the server's messages.
 * Each keeps ONE client_msg_id for its whole life: a retry sends the same id, and the server
 * de-duplicates on it, so a slow network can never post the same message twice.
 */
export interface PendingMessage {
  client_msg_id: string;
  body: string;
  status: "sending" | "failed";
  /** Why the server refused it, when it did (not for a lost connection). */
  reason?: string;
  created_at: string;
}

export interface ServerMessage {
  message_id: string;
  client_msg_id?: string | null;
  sender_id?: string | null;
  kind: string;
  body: string;
  created_at: string;
}

export type ThreadRow =
  | { type: "server"; key: string; message: ServerMessage }
  | { type: "pending"; key: string; message: PendingMessage };

export function addPending(list: PendingMessage[], clientMsgId: string, body: string, now = new Date()): PendingMessage[] {
  return [...list, { client_msg_id: clientMsgId, body, status: "sending", created_at: now.toISOString() }];
}

export function markFailed(list: PendingMessage[], clientMsgId: string, reason?: string): PendingMessage[] {
  return list.map((p) => (p.client_msg_id === clientMsgId ? { ...p, status: "failed", reason } : p));
}

export function markSending(list: PendingMessage[], clientMsgId: string): PendingMessage[] {
  return list.map((p) => (p.client_msg_id === clientMsgId ? { ...p, status: "sending", reason: undefined } : p));
}

export function removePending(list: PendingMessage[], clientMsgId: string): PendingMessage[] {
  return list.filter((p) => p.client_msg_id !== clientMsgId);
}

/**
 * Rows for an inverted list (newest first): pending messages on top (newest last-added
 * first), then the server's. A pending message the server already has (same client_msg_id,
 * e.g. a poll landed before the send returned) is dropped so it never shows twice.
 */
export function threadRows(server: ServerMessage[], pending: PendingMessage[]): ThreadRow[] {
  const known = new Set(server.map((m) => m.client_msg_id).filter(Boolean));
  const stillPending = pending.filter((p) => !known.has(p.client_msg_id));
  return [
    ...[...stillPending].reverse().map((p) => ({ type: "pending" as const, key: `p-${p.client_msg_id}`, message: p })),
    ...server.map((m) => ({ type: "server" as const, key: m.message_id, message: m })),
  ];
}

/** The server replaces numbers and links with these before the unlock (chat domain masking). */
export const MASK_TEXTS = ["[phone hidden until unlock]", "[link hidden until unlock]"] as const;

export function hasMaskedContact(server: ServerMessage[]): boolean {
  return server.some((m) => MASK_TEXTS.some((t) => m.body.includes(t)));
}

/** Total unread across chats, for the tab badge ("9+" past nine). */
export function unreadBadge(rows: { unread: number }[] | undefined): string | undefined {
  const total = (rows ?? []).reduce((n, r) => n + r.unread, 0);
  if (total <= 0) return undefined;
  return total > 9 ? "9+" : String(total);
}

/** The rows with a line above the first message of each day (IST). Newest first, so "above" comes after. */
export type DayRow = { type: "day"; key: string; at: string };
export function withDays(rows: ThreadRow[]): (ThreadRow | DayRow)[] {
  return rows.flatMap((row, i) => {
    const at = row.message.created_at;
    const older = rows[i + 1]?.message.created_at;
    return older && istDay(older) === istDay(at) ? [row] : [row, { type: "day" as const, key: `d-${row.key}`, at }];
  });
}

/** Chats whose person or last message holds the text. Searches the loaded list; the API has no search. */
export function searchChats<T extends { other_name: string | null; last_body: string | null }>(chats: T[], text: string): T[] {
  const wanted = text.trim().toLowerCase();
  if (!wanted) return chats;
  return chats.filter((c) => `${c.other_name ?? ""}\n${c.last_body ?? ""}`.toLowerCase().includes(wanted));
}
