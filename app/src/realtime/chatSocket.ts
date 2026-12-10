/**
 * The app's one chat WebSocket (`/v1/ws`, protocol in backend chat/api/router.py).
 *
 * - The access token goes in the FIRST frame, never the URL (URLs land in proxy logs).
 * - Reconnects with exponential backoff + jitter (1 s .. 30 s), reset after a good "ready".
 * - Close 4401 = token rejected: fetch a fresh token, then reconnect.
 * - Heartbeat: ping every 25 s; no pong within 10 s means the link is dead -> reconnect.
 * - Pushes are hints, the database is the truth: on every "ready" the app refetches over REST.
 * - Sends wait for the server's ack (matched on client_msg_id); no ack in 8 s -> the caller
 *   falls back to REST with the SAME client_msg_id, and the server de-duplicates.
 *
 * Plain class with injected WebSocket/timers so it is unit-tested without a server.
 */
export type SocketState = "idle" | "connecting" | "open" | "waiting";

export interface ServerFrame {
  type: string;
  [key: string]: unknown;
}

interface SocketLike {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onclose: ((ev: { code: number }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
}

export interface ChatSocketDeps {
  url: string;
  getToken: (fresh: boolean) => Promise<string>;
  makeSocket?: (url: string) => SocketLike;
  random?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export const OPEN = 1;
export const PING_EVERY_MS = 25_000;
export const PONG_WITHIN_MS = 10_000;
export const ACK_WITHIN_MS = 8_000;
export const BACKOFF_MIN_MS = 1_000;
export const BACKOFF_MAX_MS = 30_000;

/** Delay before reconnect attempt `n` (0-based): 1, 2, 4 ... 30 s, with ±20% jitter. */
export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** attempt);
  return Math.round(base * (0.8 + random() * 0.4));
}

export class SendFailed extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

type Listener = (frame: ServerFrame) => void;

export class ChatSocket {
  private ws: SocketLike | null = null;
  private wanted = false;
  private attempt = 0;
  private freshToken = false;
  private reconnectTimer: unknown = null;
  private pingTimer: unknown = null;
  private pongTimer: unknown = null;
  private listeners = new Set<Listener>();
  private stateListeners = new Set<(s: SocketState) => void>();
  private acks = new Map<string, { resolve: (f: ServerFrame) => void; reject: (e: Error) => void; timer: unknown }>();
  state: SocketState = "idle";

  private readonly make: (url: string) => SocketLike;
  private readonly random: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (h: unknown) => void;

  constructor(private readonly deps: ChatSocketDeps) {
    this.make = deps.makeSocket ?? ((url) => new WebSocket(url) as unknown as SocketLike);
    this.random = deps.random ?? Math.random;
    this.setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = deps.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  }

  onFrame(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onState(fn: (s: SocketState) => void): () => void {
    this.stateListeners.add(fn);
    return () => this.stateListeners.delete(fn);
  }

  /** Signed in and in the foreground: keep a connection up. */
  start(): void {
    if (this.wanted) return;
    this.wanted = true;
    this.attempt = 0;
    void this.connect();
  }

  /** Background or signed out: close and stop reconnecting (REST polling covers the gap). */
  stop(): void {
    this.wanted = false;
    this.clearTimers();
    if (this.reconnectTimer) this.clearTimer(this.reconnectTimer);
    this.reconnectTimer = null;
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onclose = null;
      ws.close(1000, "app paused");
    }
    this.failAllAcks("SOCKET_CLOSED");
    this.setState("idle");
  }

  /** Resolves with the server's ack frame; rejects (SendFailed) so the caller can use REST. */
  sendMessage(conversationId: string, body: string, clientMsgId: string): Promise<ServerFrame> {
    if (this.state !== "open" || !this.ws) return Promise.reject(new SendFailed("NOT_CONNECTED"));
    return new Promise((resolve, reject) => {
      const timer = this.setTimer(() => {
        this.acks.delete(clientMsgId);
        reject(new SendFailed("ACK_TIMEOUT"));
      }, ACK_WITHIN_MS);
      this.acks.set(clientMsgId, { resolve, reject, timer });
      this.ws!.send(JSON.stringify({ type: "message.send", conversation_id: conversationId, body, client_msg_id: clientMsgId }));
    });
  }

  markRead(conversationId: string): boolean {
    if (this.state !== "open" || !this.ws) return false;
    this.ws.send(JSON.stringify({ type: "read", conversation_id: conversationId }));
    return true;
  }

  // ---------------------------------------------------------------- internals
  private async connect(): Promise<void> {
    if (!this.wanted) return;
    this.setState("connecting");
    let token: string;
    try {
      token = await this.deps.getToken(this.freshToken);
      this.freshToken = false;
    } catch {
      this.scheduleReconnect(); // offline or session ended: try again later
      return;
    }
    if (!this.wanted) return;
    const ws = this.make(this.deps.url);
    this.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ type: "auth", token }));
    ws.onmessage = (ev) => this.handle(String(ev.data));
    ws.onerror = () => undefined; // onclose follows and decides
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.clearTimers();
      this.failAllAcks("SOCKET_CLOSED");
      if (ev.code === 4401) this.freshToken = true;
      this.scheduleReconnect();
    };
  }

  private handle(raw: string): void {
    let frame: ServerFrame;
    try {
      frame = JSON.parse(raw) as ServerFrame;
    } catch {
      return;
    }
    if (frame.type === "ready") {
      this.attempt = 0;
      this.setState("open");
      this.schedulePing();
    } else if (frame.type === "pong") {
      if (this.pongTimer) this.clearTimer(this.pongTimer);
      this.pongTimer = null;
    } else if (frame.type === "message.ack" || (frame.type === "error" && frame.client_msg_id)) {
      const id = String(frame.client_msg_id);
      const waiting = this.acks.get(id);
      if (waiting) {
        this.clearTimer(waiting.timer);
        this.acks.delete(id);
        if (frame.type === "message.ack") waiting.resolve(frame);
        else waiting.reject(new SendFailed(String(frame.code ?? "SEND_FAILED")));
      }
    }
    this.listeners.forEach((l) => l(frame));
  }

  private schedulePing(): void {
    this.pingTimer = this.setTimer(() => {
      if (!this.ws || this.ws.readyState !== OPEN) return;
      this.ws.send(JSON.stringify({ type: "ping" }));
      this.pongTimer = this.setTimer(() => this.ws?.close(4000, "no pong"), PONG_WITHIN_MS);
      this.schedulePing();
    }, PING_EVERY_MS);
  }

  private scheduleReconnect(): void {
    if (!this.wanted) {
      this.setState("idle");
      return;
    }
    this.setState("waiting");
    const delay = backoffMs(this.attempt++, this.random);
    this.reconnectTimer = this.setTimer(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delay);
  }

  private clearTimers(): void {
    if (this.pingTimer) this.clearTimer(this.pingTimer);
    if (this.pongTimer) this.clearTimer(this.pongTimer);
    this.pingTimer = null;
    this.pongTimer = null;
  }

  private failAllAcks(code: string): void {
    this.acks.forEach(({ reject, timer }) => {
      this.clearTimer(timer);
      reject(new SendFailed(code));
    });
    this.acks.clear();
  }

  private setState(s: SocketState): void {
    if (this.state === s) return;
    this.state = s;
    this.stateListeners.forEach((l) => l(s));
  }
}
