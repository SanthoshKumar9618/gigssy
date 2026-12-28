/**
 * The typed Gigssy API client (F0-A step 3).
 *
 *   const job = await api.get("/v1/jobs/{job_id}", { path: { job_id: id } });
 *
 * Paths, params, bodies and responses are all checked against contracts/openapi.json.
 *
 * Auth: a 15-minute access token in memory + a rotating refresh token in SecureStore.
 *   - no access token yet (fresh launch)  -> refresh first
 *   - 401 on a call                       -> refresh once, retry the call once
 *   - refresh says SESSION_INVALID/REVOKED -> forget the token, onSessionEnded() (back to login)
 *   - refresh fails on the NETWORK        -> keep the token (the user is just offline)
 *
 * The backend rotates refresh tokens and treats a reused one as theft (revokes every session
 * of the family). So concurrent refreshes must never happen: all callers share ONE in-flight
 * refresh promise ("single flight").
 */
import type { paths } from "./schema";
import { ApiError, errorFromResponse } from "./errors";
import type { Method, Operation, PathsWith, RequestOptions, Response, Schemas } from "./types";
import type { TokenStore } from "../auth/tokenStore";

export { ApiError, friendlyMessage, isApiError } from "./errors";

export const APP_VERSION = "1.0.0";
const DEFAULT_TIMEOUT_MS = 15_000;
/** The session is over: these mean "log in again", not "try again". */
const SESSION_ENDED = new Set(["SESSION_INVALID", "SESSION_REVOKED", "UNAUTHORIZED"]);

export type TokenPair = Schemas["TokenResponse"];

export interface ApiClientOptions {
  baseUrl: string;
  store: TokenStore;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  appVersion?: string;
  /** Called once when the refresh token stops working (show the login screen). */
  onSessionEnded?: () => void;
  /** After every request: did the server answer at all? (drives the offline banner) */
  onReachable?: (reachable: boolean) => void;
  /** The server refused this app version (true), or accepted a request again (false). */
  onTooOld?: (tooOld: boolean) => void;
}

export function makeIdempotencyKey(): string {
  const rnd = () => Math.random().toString(36).slice(2, 10);
  return `${Date.now().toString(36)}-${rnd()}${rnd()}`;
}

function buildPath(template: string, params?: Record<string, unknown>): string {
  return template.replace(/\{(\w+)\}/g, (_, name: string) => {
    const v = params?.[name];
    if (v === undefined || v === null) throw new Error(`missing path param ${name}`);
    return encodeURIComponent(String(v));
  });
}

function buildQuery(query?: Record<string, unknown>): string {
  if (!query) return "";
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null) continue;
    if (Array.isArray(v)) v.forEach((x) => sp.append(k, String(x)));
    else sp.append(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

export function createApiClient(opts: ApiClientOptions) {
  const doFetch = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const appVersion = opts.appVersion ?? APP_VERSION;
  let accessToken: string | null = null;
  let refreshing: Promise<string> | null = null;

  /**
   * S8: public GETs that send an ETag (today `/v1/meta`) are kept here with their tag. The next
   * request sends `If-None-Match`; an unchanged answer is a `304` with no body, and the kept
   * body is used. Memory only, public data only (never a signed-in user's answers).
   */
  const revalidated = new Map<string, { etag: string; body: unknown }>();

  /** One HTTP round trip: timeout, headers, JSON, errors. No auth logic here. */
  async function send(
    method: Method,
    url: string,
    body: unknown,
    headers: Record<string, string>,
    signal?: AbortSignal,
    revalidate = false
  ): Promise<unknown> {
    const kept = revalidate ? revalidated.get(url) : undefined;
    if (kept) headers = { ...headers, "If-None-Match": kept.etag };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const onAbort = () => ctrl.abort();
    signal?.addEventListener("abort", onAbort);
    let res: globalThis.Response;
    try {
      res = await doFetch(`${opts.baseUrl}${url}`, {
        method: method.toUpperCase(),
        headers: {
          Accept: "application/json",
          "X-App-Version": appVersion,
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          ...headers,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
    } catch {
      if (signal?.aborted) throw new ApiError(0, "CANCELLED");
      opts.onReachable?.(false);
      if (ctrl.signal.aborted) throw new ApiError(0, "TIMEOUT");
      throw new ApiError(0, "NETWORK_ERROR");
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
    opts.onReachable?.(true);
    if (res.ok || res.status === 304) opts.onTooOld?.(false);
    if (res.status === 204) return undefined;
    if (res.status === 304 && kept) return kept.body;
    const text = await res.text();
    let json: unknown = undefined;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = undefined; // e.g. an HTML error page from a proxy
      }
    }
    if (!res.ok) {
      const error = errorFromResponse(res.status, json);
      if (error.code === "UPGRADE_REQUIRED") opts.onTooOld?.(true);
      throw error;
    }
    const etag = revalidate ? res.headers?.get?.("etag") : null;
    if (etag && json !== undefined) revalidated.set(url, { etag, body: json });
    return json;
  }

  async function endSession(): Promise<void> {
    accessToken = null;
    await opts.store.clear();
    opts.onSessionEnded?.();
  }

  async function doRefresh(): Promise<string> {
    const refreshToken = await opts.store.load();
    if (!refreshToken) {
      await endSession();
      throw new ApiError(401, "SESSION_INVALID");
    }
    try {
      const pair = (await send("post", "/v1/auth/refresh", { refresh_token: refreshToken }, {
        "Idempotency-Key": makeIdempotencyKey(),
      })) as TokenPair;
      // Save the NEW refresh token before anything else: the old one is now dead.
      await opts.store.save(pair.refresh_token);
      accessToken = pair.access_token;
      return pair.access_token;
    } catch (err) {
      if (err instanceof ApiError && (SESSION_ENDED.has(err.code) || err.status === 403)) {
        await endSession();
      }
      throw err; // network trouble: keep the refresh token, the user is just offline
    }
  }

  /** Single flight: every caller that needs a fresh token waits for the same refresh. */
  function refreshAccessToken(): Promise<string> {
    refreshing ??= doRefresh().finally(() => {
      refreshing = null;
    });
    return refreshing;
  }

  async function request<M extends Method, P extends PathsWith<M>>(
    method: M,
    path: P,
    options?: RequestOptions<Operation<P, M>>
  ): Promise<Response<P, M>> {
    const o = (options ?? {}) as {
      path?: Record<string, unknown>;
      query?: Record<string, unknown>;
      body?: unknown;
      idempotencyKey?: string;
      anonymous?: boolean;
      signal?: AbortSignal;
    };
    const url = buildPath(path as string, o.path) + buildQuery(o.query);
    const headers: Record<string, string> = {};
    // One key per user action, kept across the 401 retry, so the server sees ONE request.
    if (method !== "get") headers["Idempotency-Key"] = o.idempotencyKey ?? makeIdempotencyKey();

    if (o.anonymous) {
      return (await send(method, url, o.body, headers, o.signal, method === "get")) as Response<P, M>;
    }

    const token = accessToken ?? (await refreshAccessToken());
    try {
      return (await send(method, url, o.body, { ...headers, Authorization: `Bearer ${token}` }, o.signal)) as Response<P, M>;
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 401) throw err;
      // The access token expired (or the server restarted with new keys): refresh, retry once.
      if (accessToken === token) accessToken = null;
      const fresh = await refreshAccessToken();
      return (await send(method, url, o.body, { ...headers, Authorization: `Bearer ${fresh}` }, o.signal)) as Response<P, M>;
    }
  }

  return {
    get: <P extends PathsWith<"get">>(path: P, options?: RequestOptions<Operation<P, "get">>) =>
      request("get", path, options),
    post: <P extends PathsWith<"post">>(path: P, options?: RequestOptions<Operation<P, "post">>) =>
      request("post", path, options),
    put: <P extends PathsWith<"put">>(path: P, options?: RequestOptions<Operation<P, "put">>) =>
      request("put", path, options),
    patch: <P extends PathsWith<"patch">>(path: P, options?: RequestOptions<Operation<P, "patch">>) =>
      request("patch", path, options),
    delete: <P extends PathsWith<"delete">>(path: P, options?: RequestOptions<Operation<P, "delete">>) =>
      request("delete", path, options),

    /**
     * An access token for the chat WebSocket's first frame. `fresh` forces a refresh: the
     * socket asks for that after the server closed it with 4401 (token expired).
     */
    async socketToken(fresh = false): Promise<string> {
      if (fresh) accessToken = null;
      return accessToken ?? (await refreshAccessToken());
    },

    // ---------------------------------------------------------------- session
    async hasSession(): Promise<boolean> {
      return (await opts.store.load()) !== null;
    },
    /** After OTP verify: keep the access token in memory, the refresh token in SecureStore. */
    async startSession(pair: TokenPair): Promise<void> {
      await opts.store.save(pair.refresh_token);
      accessToken = pair.access_token;
    },
    /** Revoke on the server (best effort: offline logout still logs out), then forget. */
    async signOut(): Promise<void> {
      const refreshToken = await opts.store.load();
      accessToken = null;
      await opts.store.clear();
      if (refreshToken) {
        try {
          await send("post", "/v1/auth/logout", { refresh_token: refreshToken }, {
            "Idempotency-Key": makeIdempotencyKey(),
          });
        } catch {
          // the server-side session expires on its own
        }
      }
    },
  };
}

export type { paths };
