import type { OpsKpiSnapshot, ProblemDetail } from "./types";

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

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json");
  if (init.method === "POST" && !headers.has("Idempotency-Key")) {
    headers.set("Idempotency-Key", crypto.randomUUID());
  }

  const res = await fetch(`${BASE_URL}${path}`, { ...init, headers });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ProblemDetail | null;
    if (body?.code) {
      throw new ApiError(body);
    }
    throw new Error(`HTTP ${res.status}`);
  }
  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

export const gigssyWebApi = {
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
    }>("/v1/meta"),

  getAdminKpis: () => request<OpsKpiSnapshot>("/admin/v1/kpis"),

  decideKyc: (
    submissionId: string,
    payload: { approve: boolean; reject_reason?: string; note?: string }
  ) =>
    request<{ submission_id: string; status: string }>(
      `/admin/v1/kyc/${submissionId}/decision`,
      { method: "POST", body: JSON.stringify(payload) }
    ),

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
