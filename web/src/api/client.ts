import { tokenStore as defaultTokenStore, type TokenStore } from "../auth/session";
import type {
  KycDecision,
  KycQueueResponse,
  KycStatus,
  KycSubmissionDetail,
  Me,
  OpsKpiSnapshot,
  ProblemDetail,
  PublicProfile,
  TokenResponse,
} from "./types";

const BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8080";

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(problem: ProblemDetail) {
    super(problem.detail);
    this.code = problem.code;
    this.status = problem.status;
  }
}

export function formatPaise(paise: number): string {
  return `₹${(paise / 100).toFixed(paise % 100 === 0 ? 0 : 2)}`;
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

interface RequestOptions extends RequestInit {
  /** Send the bearer token (default true). Login endpoints set this to false. */
  auth?: boolean;
}

/**
 * Builds the API client. Exposed as a factory so tests can inject a fake fetch and store.
 *
 * Token refresh: on 401, refresh once and retry the request. Concurrent 401s share ONE
 * refresh: two parallel refreshes would present the same refresh token twice, and the
 * backend treats reuse as theft and revokes the whole session family (doc 3).
 */
export function createApiClient(
  fetchImpl: FetchFn = (input, init) => fetch(input, init),
  store: TokenStore = defaultTokenStore,
  baseUrl: string = BASE_URL,
  onSessionExpired: () => void = () => undefined
) {
  let refreshing: Promise<boolean> | null = null;

  async function parse<T>(res: Response): Promise<T> {
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as ProblemDetail | null;
      if (body?.code) throw new ApiError(body);
      throw new ApiError({
        type: "about:blank",
        title: "HTTP error",
        status: res.status,
        code: `HTTP_${res.status}`,
        detail: `Request failed with HTTP ${res.status}`,
      });
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  function send(path: string, init: RequestOptions): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("Content-Type", "application/json");
    if (init.method === "POST" && !headers.has("Idempotency-Key")) {
      headers.set("Idempotency-Key", crypto.randomUUID());
    }
    const access = store.getAccess();
    if (init.auth !== false && access) headers.set("Authorization", `Bearer ${access}`);
    return fetchImpl(`${baseUrl}${path}`, { ...init, headers });
  }

  async function refreshOnce(): Promise<boolean> {
    if (!refreshing) {
      refreshing = (async () => {
        const refresh = store.getRefresh();
        if (!refresh) return false;
        try {
          const res = await send("/v1/auth/refresh", {
            method: "POST",
            auth: false,
            body: JSON.stringify({ refresh_token: refresh }),
          });
          if (!res.ok) return false;
          const tokens = (await res.json()) as TokenResponse;
          store.set(tokens.access_token, tokens.refresh_token);
          return true;
        } catch {
          return false;
        }
      })().finally(() => {
        refreshing = null;
      });
    }
    return refreshing;
  }

  async function request<T>(path: string, init: RequestOptions = {}): Promise<T> {
    let res = await send(path, init);
    if (res.status === 401 && init.auth !== false) {
      if (await refreshOnce()) {
        res = await send(path, init);
      } else {
        store.clear();
        onSessionExpired();
      }
    }
    return parse<T>(res);
  }

  return {
    /** Restore a session after a page reload (access token is memory-only). */
    restoreSession: refreshOnce,

    // ---------------------------------------------------------------- auth
    requestOtp: (phone_e164: string) =>
      request<{ status: string; phone_last4: string }>("/v1/auth/otp/request", {
        method: "POST",
        auth: false,
        body: JSON.stringify({ phone_e164 }),
      }),

    async verifyOtp(phone_e164: string, code: string): Promise<TokenResponse> {
      const tokens = await request<TokenResponse>("/v1/auth/otp/verify", {
        method: "POST",
        auth: false,
        body: JSON.stringify({ phone_e164, code }),
      });
      store.set(tokens.access_token, tokens.refresh_token);
      return tokens;
    },

    async logout(): Promise<void> {
      const refresh = store.getRefresh();
      store.clear();
      if (refresh) {
        await request<void>("/v1/auth/logout", {
          method: "POST",
          auth: false,
          body: JSON.stringify({ refresh_token: refresh }),
        }).catch(() => undefined); // already logged out locally; server revoke is best effort
      }
    },

    getMe: () => request<Me>("/v1/me"),
    getPublicProfile: (userId: string) => request<PublicProfile>(`/v1/users/${userId}/public`),

    // ---------------------------------------------------------------- meta / ops
    getMeta: () =>
      request<{
        min_app_version: string;
        cities: Array<{ code: string; name: string; is_live: boolean }>;
        categories: Array<{
          code: string;
          name: string;
          requires_police_check: boolean;
          unlock_paise: number;
        }>;
      }>("/v1/meta", { auth: false }),

    getAdminKpis: () => request<OpsKpiSnapshot>("/admin/v1/kpis"),

    // ---------------------------------------------------------------- KYC review (Trust)
    getKycQueue: (limit = 50) => request<KycQueueResponse>(`/admin/v1/kyc/queue?limit=${limit}`),

    /** Opens the ID images. The server writes a `pii.view` audit row on EVERY call. */
    openKycSubmission: (submissionId: string) =>
      request<KycSubmissionDetail>(`/admin/v1/kyc/${submissionId}`),

    decideKyc: (submissionId: string, decision: KycDecision) =>
      request<KycStatus>(`/admin/v1/kyc/${submissionId}/decision`, {
        method: "POST",
        body: JSON.stringify(decision),
      }),

    // ---------------------------------------------------------------- not yet wired (Phase 4)
    suspendUser: (userId: string, payload: { reason: string; duration_days?: number }) =>
      request<{ user_id: string; status: string }>(`/admin/v1/users/${userId}/suspend`, {
        method: "POST",
        body: JSON.stringify(payload),
      }),

    replayDeadLetter: (id: number) =>
      request<{ id: number; status: string }>(`/admin/v1/dead-letters/${id}/replay`, {
        method: "POST",
      }),
  };
}

export type GigssyApi = ReturnType<typeof createApiClient>;

/** Session-expired listeners (the auth context logs the reviewer out). */
const sessionExpiredListeners = new Set<() => void>();
export function onSessionExpired(listener: () => void): () => void {
  sessionExpiredListeners.add(listener);
  return () => sessionExpiredListeners.delete(listener);
}

export const gigssyWebApi = createApiClient(undefined, undefined, undefined, () =>
  sessionExpiredListeners.forEach((listener) => listener())
);
