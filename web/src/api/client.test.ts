import { describe, expect, it, vi } from "vitest";
import { createTokenStore, type KeyValueStorage } from "../auth/session";
import { ApiError, createApiClient, formatPaise, storageUrl } from "./client";

describe("formatPaise", () => {
  it("formats whole rupees cleanly", () => {
    expect(formatPaise(2900)).toBe("₹29");
    expect(formatPaise(4900)).toBe("₹49");
  });

  it("formats fractional paise cleanly", () => {
    expect(formatPaise(2950)).toBe("₹29.50");
  });
});

// ---------------------------------------------------------------- helpers
function json(status: number, body: unknown): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const problem = (status: number, code: string) => ({ type: "x", title: code, status, code, detail: code });

function memoryStorage(): KeyValueStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

function tokens(access: string, refresh: string) {
  return { user_id: "u1", access_token: access, refresh_token: refresh, token_type: "bearer", expires_in: 900 };
}

// ---------------------------------------------------------------- auth header + refresh
describe("API client authentication", () => {
  it("sends the bearer token and stores tokens after OTP login", async () => {
    const store = createTokenStore(memoryStorage());
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/v1/auth/otp/verify")) return json(200, tokens("A1", "R1"));
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer A1");
      return json(200, { user_id: "u1", roles: ["reviewer"] });
    });
    const api = createApiClient(fetchMock, store, "http://api");

    await api.verifyOtp("+919876543210", "123456");
    await api.getMe();

    expect(store.getAccess()).toBe("A1");
    expect(store.getRefresh()).toBe("R1");
    // The login call itself must not carry an (old) token.
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get("Authorization")).toBeNull();
  });

  it("password login sends no token and stores the new pair", async () => {
    const store = createTokenStore(memoryStorage());
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe("http://api/v1/auth/password/login");
      expect(JSON.parse(String(init?.body))).toEqual({ identifier: "admin@gigssy.com", password: "pw pw pw pw" });
      expect(new Headers(init?.headers).get("Authorization")).toBeNull();
      return json(200, tokens("A2", "R2"));
    });
    const api = createApiClient(fetchMock, store, "http://api");
    await api.passwordLogin("admin@gigssy.com", "pw pw pw pw");
    expect(store.getAccess()).toBe("A2");
    expect(store.getRefresh()).toBe("R2");
  });

  it("wrong password surfaces INVALID_CREDENTIALS and stores nothing", async () => {
    const store = createTokenStore(memoryStorage());
    const api = createApiClient(
      vi.fn(async () => json(401, problem(401, "INVALID_CREDENTIALS"))),
      store,
      "http://api"
    );
    await expect(api.passwordLogin("+919876543210", "nope")).rejects.toMatchObject({
      code: "INVALID_CREDENTIALS",
    });
    expect(store.getRefresh()).toBeNull();
  });

  it("on 401 refreshes once and retries with the new token", async () => {
    const store = createTokenStore(memoryStorage());
    store.set("EXPIRED", "R1");
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/v1/auth/refresh")) return json(200, tokens("A2", "R2"));
      const auth = new Headers(init?.headers).get("Authorization");
      return auth === "Bearer A2" ? json(200, { items: [], oldest_age_minutes: 0 }) : json(401, problem(401, "UNAUTHORIZED"));
    });
    const api = createApiClient(fetchMock, store, "http://api");

    const queue = await api.getKycQueue();

    expect(queue.items).toEqual([]);
    expect(store.getAccess()).toBe("A2");
    expect(store.getRefresh()).toBe("R2"); // rotated refresh token is saved
  });

  it("parallel 401s share ONE refresh (reusing a refresh token would revoke the session)", async () => {
    const store = createTokenStore(memoryStorage());
    store.set("EXPIRED", "R1");
    let refreshCalls = 0;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/v1/auth/refresh")) {
        refreshCalls += 1;
        await new Promise((r) => setTimeout(r, 5));
        return json(200, tokens("A2", "R2"));
      }
      const auth = new Headers(init?.headers).get("Authorization");
      return auth === "Bearer A2" ? json(200, { ok: true }) : json(401, problem(401, "UNAUTHORIZED"));
    });
    const api = createApiClient(fetchMock, store, "http://api");

    await Promise.all([api.getMe(), api.getKycQueue(), api.getAdminKpis()]);

    expect(refreshCalls).toBe(1);
  });

  it("clears the session and notifies when the refresh token is rejected", async () => {
    const storage = memoryStorage();
    const store = createTokenStore(storage);
    store.set("EXPIRED", "R-STOLEN");
    const expired = vi.fn();
    const fetchMock = vi.fn(async (url: string) =>
      url.endsWith("/v1/auth/refresh") ? json(403, problem(403, "SESSION_REVOKED")) : json(401, problem(401, "UNAUTHORIZED"))
    );
    const api = createApiClient(fetchMock, store, "http://api", expired);

    await expect(api.getMe()).rejects.toMatchObject({ status: 401, code: "UNAUTHORIZED" });
    expect(store.getAccess()).toBeNull();
    expect(storage.data.size).toBe(0);
    expect(expired).toHaveBeenCalledOnce();
  });

  it("surfaces problem+json errors as ApiError with the stable code", async () => {
    const store = createTokenStore(memoryStorage());
    store.set("A1", "R1");
    const fetchMock = vi.fn(async () => json(409, problem(409, "CONFLICT")));
    const api = createApiClient(fetchMock, store, "http://api");

    const err = await api.decideKyc("s1", { approve: true }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 409, code: "CONFLICT" });
  });

  it("logout clears tokens locally even if the server call fails", async () => {
    const store = createTokenStore(memoryStorage());
    store.set("A1", "R1");
    const api = createApiClient(vi.fn(async () => Promise.reject(new Error("offline"))), store, "http://api");

    await api.logout();

    expect(store.getAccess()).toBeNull();
    expect(store.getRefresh()).toBeNull();
  });
});

describe("token store", () => {
  it("keeps the access token in memory only, refresh token in storage", () => {
    const storage = memoryStorage();
    createTokenStore(storage).set("ACCESS", "REFRESH");
    expect([...storage.data.values()]).toEqual(["REFRESH"]);
  });

  it("still works when storage throws (privacy mode)", () => {
    const broken: KeyValueStorage = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    const store = createTokenStore(broken);
    store.set("A", "R");
    expect(store.getRefresh()).toBe("R");
    store.clear();
    expect(store.getRefresh()).toBeNull();
  });
});

describe("storageUrl", () => {
  it("prefixes only relative dev-storage links", () => {
    expect(storageUrl("/v1/dev-storage/kyc-private/a?exp=1&sig=s", "http://localhost:8080/")).toBe(
      "http://localhost:8080/v1/dev-storage/kyc-private/a?exp=1&sig=s"
    );
    expect(storageUrl("/v1/dev-storage/a", "")).toBe("/v1/dev-storage/a"); // via the Vite proxy
    const gcs = "https://storage.googleapis.com/gigssy-prod-kyc-private/a?X-Goog-Signature=x";
    expect(storageUrl(gcs, "http://localhost:8080")).toBe(gcs);
  });
});

// ---------------------------------------------------------------- ids in URLs (audit, 10 Dec 2026)
describe("ids are encoded in request paths", () => {
  it("an id with '/', '?' or '#' can't change which endpoint is called", async () => {
    const store = createTokenStore(memoryStorage());
    store.set("A1", "R1");
    const urls: string[] = [];
    const fetchMock = vi.fn(async (url: string) => {
      urls.push(url);
      return json(200, {});
    });
    const api = createApiClient(fetchMock, store, "http://api");
    const evil = "x/../../refunds?all=1#";

    await api.openKycSubmission(evil);
    await api.decideKyc(evil, { approve: true } as never);
    await api.openPoliceCheck(evil);
    await api.decidePoliceCheck(evil, { clear: true });
    await api.decideRefund(evil, true);
    await api.retryRefund(evil);
    await api.resolveReport(evil, { action: "dismiss", note: "n" } as never);
    await api.suspendUser(evil, { reason: "r" });
    await api.unsuspendUser(evil, "n");
    await api.getPublicProfile(evil);
    await api.listRefunds("a&b" as never);

    const encoded = encodeURIComponent(evil);
    for (const u of urls.slice(0, 10)) {
      expect(u).toContain(encoded);
      expect(u).not.toContain("/../");
      expect(u).not.toContain("#");
    }
    expect(urls[10]).toBe("http://api/admin/v1/refunds?limit=100&status=a%26b");
  });
});
