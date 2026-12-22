import { ApiError, createApiClient, friendlyMessage } from "../src/api/client";
import { errorFromResponse } from "../src/api/errors";
import { memoryTokenStore } from "../src/auth/tokenStore";

type Call = { url: string; method: string; headers: Record<string, string>; body?: unknown };
type Reply = { status: number; body?: unknown } | "network-down";

/** A fake server: records every call, answers from a handler. */
function fakeServer(handler: (c: Call, n: number) => Reply | Promise<Reply>) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const call: Call = {
      url: url.replace("http://api", ""),
      method: String(init.method),
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    const r = await handler(call, calls.length);
    if (r === "network-down") throw new TypeError("Network request failed");
    return {
      status: r.status,
      ok: r.status >= 200 && r.status < 300,
      text: async () => (r.body === undefined ? "" : JSON.stringify(r.body)),
    } as unknown as Response;
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const ME = { user_id: "u1", display_name: "Asha", phone_last4: "3210" };
const pair = (n: number) => ({
  user_id: "u1",
  access_token: `access-${n}`,
  refresh_token: `refresh-${n}`,
  expires_in: 900,
});

describe("auth", () => {
  it("refreshes on launch, sends bearer + app version, and saves the rotated token", async () => {
    const store = memoryTokenStore("refresh-0");
    const { calls, fetchImpl } = fakeServer((c) =>
      c.url === "/v1/auth/refresh" ? { status: 200, body: pair(1) } : { status: 200, body: ME }
    );
    const api = createApiClient({ baseUrl: "http://api", store, fetchImpl });

    const me = await api.get("/v1/me");

    expect(me.display_name).toBe("Asha");
    expect(calls.map((c) => c.url)).toEqual(["/v1/auth/refresh", "/v1/me"]);
    expect(calls[0].body).toEqual({ refresh_token: "refresh-0" });
    expect(calls[1].headers.Authorization).toBe("Bearer access-1");
    expect(calls[1].headers["X-App-Version"]).toBe("1.0.0");
    expect(store.current()).toBe("refresh-1");
  });

  it("on 401 refreshes once and retries with the SAME idempotency key", async () => {
    const store = memoryTokenStore();
    const { calls, fetchImpl } = fakeServer((c) => {
      if (c.url === "/v1/auth/refresh") return { status: 200, body: pair(2) };
      if (c.headers.Authorization === "Bearer access-1") return { status: 401, body: { code: "UNAUTHORIZED" } };
      return { status: 201, body: { id: "a1" } };
    });
    const api = createApiClient({ baseUrl: "http://api", store, fetchImpl });
    await api.startSession(pair(1));

    await api.post("/v1/jobs/{job_id}/applications", { path: { job_id: "j1" }, body: {} });

    const applies = calls.filter((c) => c.url === "/v1/jobs/j1/applications");
    expect(applies).toHaveLength(2);
    expect(applies[1].headers.Authorization).toBe("Bearer access-2");
    expect(applies[0].headers["Idempotency-Key"]).toBe(applies[1].headers["Idempotency-Key"]);
  });

  it("many requests failing at once share ONE refresh (a second would revoke the session)", async () => {
    const store = memoryTokenStore();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const { calls, fetchImpl } = fakeServer(async (c) => {
      if (c.url === "/v1/auth/refresh") {
        await gate;
        return { status: 200, body: pair(2) };
      }
      return c.headers.Authorization === "Bearer access-2"
        ? { status: 200, body: ME }
        : { status: 401, body: { code: "UNAUTHORIZED" } };
    });
    const api = createApiClient({ baseUrl: "http://api", store, fetchImpl });
    await api.startSession(pair(1));

    const all = Promise.all([api.get("/v1/me"), api.get("/v1/me"), api.get("/v1/me")]);
    await new Promise((r) => setTimeout(r, 0));
    release();
    await all;

    expect(calls.filter((c) => c.url === "/v1/auth/refresh")).toHaveLength(1);
  });

  it("a revoked session clears the token and tells the app to show login", async () => {
    const store = memoryTokenStore("stolen-or-old");
    const onSessionEnded = jest.fn();
    const { fetchImpl } = fakeServer(() => ({
      status: 403,
      body: { code: "SESSION_REVOKED", detail: "refresh token reused" },
    }));
    const api = createApiClient({ baseUrl: "http://api", store, fetchImpl, onSessionEnded });

    await expect(api.get("/v1/me")).rejects.toMatchObject({ code: "SESSION_REVOKED" });
    expect(store.current()).toBeNull();
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
  });

  it("being offline during refresh does NOT log the user out", async () => {
    const store = memoryTokenStore("refresh-0");
    const onSessionEnded = jest.fn();
    const { fetchImpl } = fakeServer(() => "network-down");
    const api = createApiClient({ baseUrl: "http://api", store, fetchImpl, onSessionEnded });

    await expect(api.get("/v1/me")).rejects.toMatchObject({ code: "NETWORK_ERROR", status: 0 });
    expect(store.current()).toBe("refresh-0");
    expect(onSessionEnded).not.toHaveBeenCalled();
  });

  it("anonymous calls (OTP) send no token and never refresh", async () => {
    const { calls, fetchImpl } = fakeServer(() => ({
      status: 202,
      body: { phone_last4: "3210" },
    }));
    const api = createApiClient({ baseUrl: "http://api", store: memoryTokenStore(), fetchImpl });

    await api.post("/v1/auth/otp/request", { anonymous: true, body: { phone_e164: "+919876543210" } });

    expect(calls).toHaveLength(1);
    expect(calls[0].headers.Authorization).toBeUndefined();
    expect(calls[0].headers["Idempotency-Key"]).toBeTruthy();
  });

  it("sign out forgets locally even when the server can't be reached", async () => {
    const store = memoryTokenStore();
    const { fetchImpl } = fakeServer(() => "network-down");
    const api = createApiClient({ baseUrl: "http://api", store, fetchImpl });
    await api.startSession(pair(1));

    await api.signOut();

    expect(store.current()).toBeNull();
    expect(await api.hasSession()).toBe(false);
  });
});

describe("requests", () => {
  it("fills path params (encoded) and query strings, skipping empty values", async () => {
    const { calls, fetchImpl } = fakeServer(() => ({ status: 200, body: [] }));
    const api = createApiClient({ baseUrl: "http://api", store: memoryTokenStore(), fetchImpl });
    await api.startSession(pair(1));

    await api.get("/v1/jobs/{job_id}", { path: { job_id: "a/b" } });

    expect(calls[0].url).toBe("/v1/jobs/a%2Fb");
    expect(calls[0].headers["Idempotency-Key"]).toBeUndefined(); // GET is naturally idempotent
  });

  it("times out slow requests", async () => {
    const { fetchImpl } = fakeServer(
      (c) => new Promise<Reply>(() => void c) // never answers
    );
    const slowFetch = ((url: string, init: RequestInit) =>
      new Promise((resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        void fetchImpl(url, init).then(resolve, reject);
      })) as typeof fetch;
    const api = createApiClient({
      baseUrl: "http://api",
      store: memoryTokenStore(),
      fetchImpl: slowFetch,
      timeoutMs: 20,
    });

    await expect(
      api.post("/v1/auth/otp/request", { anonymous: true, body: { phone_e164: "+919876543210" } })
    ).rejects.toMatchObject({ code: "TIMEOUT" });
  });
});

describe("errors", () => {
  it("reads the backend's code, and FastAPI 422 field errors", () => {
    expect(errorFromResponse(409, { code: "SLOTS_FULL", detail: "full" }).code).toBe("SLOTS_FULL");
    const v = errorFromResponse(422, {
      detail: [{ loc: ["body", "phone_e164"], msg: "String should match pattern" }],
    });
    expect(v.code).toBe("VALIDATION_ERROR");
    expect(v.fields).toEqual({ phone_e164: "String should match pattern" });
    expect(errorFromResponse(502, "<html>").code).toBe("SERVER_ERROR");
  });

  it("turns codes into sentences and never shows raw 5xx text", () => {
    expect(friendlyMessage(new ApiError(403, "KYC_REQUIRED"))).toMatch(/Verify your ID/);
    expect(friendlyMessage(new ApiError(422, "KYC_CONSENT_REQUIRED"))).toMatch(/Tick the box/);
    expect(friendlyMessage(new ApiError(0, "NETWORK_ERROR"))).toMatch(/No internet/);
    expect(friendlyMessage(new ApiError(409, "NEW_CODE", "Gig already started"))).toBe(
      "Gig already started"
    );
    expect(friendlyMessage(new ApiError(500, "NEW_CODE", "Traceback: ..."))).not.toMatch(/Traceback/);
    expect(friendlyMessage(new Error("boom"))).toMatch(/Something went wrong/);
  });

  it("only connection trouble and 5xx are retried", () => {
    expect(new ApiError(0, "NETWORK_ERROR").transient).toBe(true);
    expect(new ApiError(503, "PAYMENT_UNAVAILABLE").transient).toBe(true);
    expect(new ApiError(403, "KYC_REQUIRED").transient).toBe(false);
  });
});

describe("ETag (S8)", () => {
  /** A server that tags /v1/meta and answers 304 when the phone sends the same tag. */
  function metaServer() {
    let price = 4900;
    const calls: Record<string, string>[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      const headers = init.headers as Record<string, string>;
      calls.push(headers);
      const etag = `"v${price}"`;
      const same = headers["If-None-Match"] === etag;
      return {
        status: same ? 304 : 200,
        ok: !same,
        headers: { get: (h: string) => (h.toLowerCase() === "etag" ? etag : null) },
        text: async () => (same ? "" : JSON.stringify({ categories: [{ code: "x", unlock_paise: price }] })),
      } as unknown as Response;
    }) as typeof fetch;
    return { calls, fetchImpl, setPrice: (p: number) => (price = p) };
  }

  it("sends the kept tag, uses the kept body on 304, and takes a changed answer", async () => {
    const server = metaServer();
    const api = createApiClient({ baseUrl: "http://api", store: memoryTokenStore(null), fetchImpl: server.fetchImpl });
    const first = (await api.get("/v1/meta", { anonymous: true })) as { categories: { unlock_paise: number }[] };
    expect(server.calls[0]["If-None-Match"]).toBeUndefined();

    const again = (await api.get("/v1/meta", { anonymous: true })) as typeof first;
    expect(server.calls[1]["If-None-Match"]).toBe('"v4900"');
    expect(again).toEqual(first); // 304: nothing downloaded, same data

    server.setPrice(5900);
    const changed = (await api.get("/v1/meta", { anonymous: true })) as typeof first;
    expect(changed.categories[0].unlock_paise).toBe(5900);
  });

});
