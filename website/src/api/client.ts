/**
 * The four public API calls the website makes. No sign-in, no tokens. (The staff console in
 * `admin/` has its own, larger client.)
 *
 * VITE_API_BASE_URL picks another API. Without it a built site calls the live one on Railway, and
 * in development Vite passes /v1 on (vite.config.ts). The API must list the site's address in
 * CORS_ORIGINS, or the browser blocks every answer.
 */
const LIVE_API = "https://gigssy-production.up.railway.app";
const BASE_URL = (import.meta.env.VITE_API_BASE_URL || (import.meta.env.PROD ? LIVE_API : "")).replace(/\/$/, "");

interface ProblemDetail {
  code: string;
  status: number;
  detail: string;
}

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

async function request<T>(path: string, post?: object): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: post ? "POST" : "GET",
    headers: post
      ? { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }
      : undefined,
    body: post && JSON.stringify(post),
  });
  if (!res.ok) {
    const problem = (await res.json().catch(() => null)) as ProblemDetail | null;
    throw new ApiError(
      problem?.code
        ? problem
        : { status: res.status, code: `HTTP_${res.status}`, detail: `Request failed with HTTP ${res.status}` }
    );
  }
  return (await res.json()) as T;
}

export const gigssyWebApi = {
  /** Categories, plans and support contact. The contract has no fields for it: see readMeta(). */
  getMeta: () => request<unknown>("/v1/meta"),
  requestEmailCode: (email: string) =>
    request<{ status: string; email_masked: string }>("/v1/auth/email/code", { email }),
  requestOtp: (phone_e164: string) =>
    request<{ status: string; phone_last4: string }>("/v1/auth/otp/request", { phone_e164 }),
  /** "Delete my account" without the app (Google Play): the email or phone + the code sent there. */
  requestDeletionOnWeb: (target: string, code: string) =>
    request<{ status: string; erase_after: string; undo_window_days: number }>(
      "/v1/account/deletion-request",
      target.includes("@") ? { email: target, code } : { phone_e164: target, code }
    ),
};
