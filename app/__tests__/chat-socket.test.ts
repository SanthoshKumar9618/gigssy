import { applyPushedMessage } from "../src/realtime/ChatSocketProvider";
import { ACK_WITHIN_MS, backoffMs, ChatSocket, PING_EVERY_MS, PONG_WITHIN_MS, SendFailed } from "../src/realtime/chatSocket";

jest.mock("../src/api/instance", () => ({ api: { socketToken: jest.fn() } }));
jest.mock("../src/auth/SessionContext", () => ({ useSession: () => ({ status: "signedOut" }) }));

class FakeSocket {
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  closed: number | null = null;
  onopen: ((ev: unknown) => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  constructor(readonly url: string) {}
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close(code = 1000) {
    this.closed = code;
    this.readyState = 3;
    this.onclose?.({ code });
  }
  // test helpers
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  receive(frame: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
  drop(code = 1006) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
}

/** Manual clock: timers run only when the test advances time. */
function harness() {
  const sockets: FakeSocket[] = [];
  let now = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let nextId = 1;
  const getToken = jest.fn(async (fresh: boolean) => (fresh ? "fresh-token" : "token"));
  const socket = new ChatSocket({
    url: "wss://api/v1/ws",
    getToken,
    random: () => 0.5, // no jitter: exact delays
    makeSocket: (url) => {
      const s = new FakeSocket(url);
      sockets.push(s);
      return s;
    },
    setTimer: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimer: (id) => void timers.delete(id as number),
  });
  async function advance(ms: number) {
    now += ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= now).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      due[1].fn();
      await flush();
    }
  }
  return { socket, sockets, getToken, advance, last: () => sockets[sockets.length - 1] };
}

const flush = () => new Promise<void>((r) => setImmediate(() => r()));

async function connected() {
  const h = harness();
  h.socket.start();
  await flush();
  h.last().open();
  h.last().receive({ type: "ready", user_id: "me" });
  return h;
}

describe("backoff", () => {
  it("doubles from 1 s and stops at 30 s, with ±20% jitter", () => {
    expect([0, 1, 2, 3, 4, 5, 9].map((n) => backoffMs(n, () => 0.5))).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000]);
    expect(backoffMs(0, () => 0)).toBe(800);
    expect(backoffMs(0, () => 1)).toBe(1200);
  });
});

describe("ChatSocket", () => {
  it("sends the token in the first frame, not the URL", async () => {
    const h = await connected();
    expect(h.last().url).toBe("wss://api/v1/ws");
    expect(h.last().sent[0]).toEqual({ type: "auth", token: "token" });
    expect(h.socket.state).toBe("open");
  });

  it("reconnects with growing delays and resets after a good ready", async () => {
    const h = await connected();
    h.last().drop();
    expect(h.socket.state).toBe("waiting");
    await h.advance(999);
    expect(h.sockets).toHaveLength(1);
    await h.advance(1);
    expect(h.sockets).toHaveLength(2); // after 1 s
    h.last().drop();
    await h.advance(2000);
    expect(h.sockets).toHaveLength(3); // after 2 s more
    h.last().open();
    h.last().receive({ type: "ready" });
    h.last().drop();
    await h.advance(1000);
    expect(h.sockets).toHaveLength(4); // back to 1 s
  });

  it("asks for a fresh token after the server rejects it (4401)", async () => {
    const h = await connected();
    h.last().drop(4401);
    await h.advance(1000);
    expect(h.getToken).toHaveBeenLastCalledWith(true);
    h.last().open();
    expect(h.last().sent[0]).toEqual({ type: "auth", token: "fresh-token" });
  });

  it("pings every 25 s and drops a link that stops answering", async () => {
    const h = await connected();
    await h.advance(PING_EVERY_MS);
    expect(h.last().sent.at(-1)).toEqual({ type: "ping" });
    h.last().receive({ type: "pong" });
    await h.advance(PONG_WITHIN_MS);
    expect(h.last().closed).toBeNull(); // answered in time
    await h.advance(PING_EVERY_MS - PONG_WITHIN_MS);
    await h.advance(PONG_WITHIN_MS); // no pong this time
    expect(h.last().closed).toBe(4000);
    expect(h.socket.state).toBe("waiting");
  });

  it("resolves a send on the ack with the same client_msg_id", async () => {
    const h = await connected();
    const sent = h.socket.sendMessage("c1", "hi", "k1");
    expect(h.last().sent.at(-1)).toEqual({ type: "message.send", conversation_id: "c1", body: "hi", client_msg_id: "k1" });
    h.last().receive({ type: "message.ack", client_msg_id: "k1", message_id: "m1", created_at: "2026-12-06T05:00:00Z" });
    await expect(sent).resolves.toMatchObject({ message_id: "m1" });
  });

  it("rejects a send so the caller can fall back to REST: not connected, server error, no ack", async () => {
    const idle = harness();
    await expect(idle.socket.sendMessage("c1", "hi", "k0")).rejects.toEqual(new SendFailed("NOT_CONNECTED"));

    const h = await connected();
    const refused = h.socket.sendMessage("c1", "hi", "k1");
    h.last().receive({ type: "error", code: "NOT_PARTICIPANT", client_msg_id: "k1" });
    await expect(refused).rejects.toEqual(new SendFailed("NOT_PARTICIPANT"));

    // Catch at once: these reject while the fake clock runs, before `expect` would attach.
    const slow = h.socket.sendMessage("c1", "hi", "k2").catch((e: unknown) => e);
    await h.advance(ACK_WITHIN_MS);
    expect(await slow).toEqual(new SendFailed("ACK_TIMEOUT"));

    const cut = h.socket.sendMessage("c1", "hi", "k3").catch((e: unknown) => e);
    h.last().drop();
    expect(await cut).toEqual(new SendFailed("SOCKET_CLOSED"));
  });

  it("stop() closes, cancels the reconnect and stays idle (app in background)", async () => {
    const h = await connected();
    h.last().drop();
    h.socket.stop();
    await h.advance(60_000);
    expect(h.sockets).toHaveLength(1);
    expect(h.socket.state).toBe("idle");
  });
});

describe("applyPushedMessage", () => {
  const frame = (id: string) => ({
    type: "message.new",
    message: { message_id: id, conversation_id: "c1", sender_id: "u2", client_msg_id: null, kind: "text", body: "hey", created_at: "x" },
  });

  it("adds a pushed message once, newest first", () => {
    let cache: { message_id: string }[] | undefined = [{ message_id: "m0" }];
    const qc = {
      setQueryData: jest.fn((_key: unknown, fn: (old: typeof cache) => typeof cache) => {
        cache = fn(cache);
      }),
      invalidateQueries: jest.fn(),
    };
    applyPushedMessage(qc as never, frame("m1"));
    applyPushedMessage(qc as never, frame("m1")); // the same push twice (reconnect overlap)
    expect(cache?.map((m) => m.message_id)).toEqual(["m1", "m0"]);
    expect(qc.setQueryData.mock.calls[0][0]).toEqual(["conversations", "c1", "messages"]);
    expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["conversations"], exact: true });
  });

  it("replaces my own copy with the server's, where phone numbers are hidden", () => {
    let cache: { message_id: string; body: string }[] | undefined = [{ message_id: "m1", body: "call 98765 43210" }];
    const qc = {
      setQueryData: (_key: unknown, fn: (old: typeof cache) => typeof cache) => (cache = fn(cache)),
      invalidateQueries: jest.fn(),
    };
    applyPushedMessage(qc as never, frame("m1"));
    expect(cache).toEqual([expect.objectContaining({ message_id: "m1", body: "hey" })]);
  });

  it("ignores other frames", () => {
    const qc = { setQueryData: jest.fn(), invalidateQueries: jest.fn() };
    applyPushedMessage(qc as never, { type: "pong" });
    expect(qc.setQueryData).not.toHaveBeenCalled();
  });
});
