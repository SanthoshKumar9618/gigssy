export const APP_VERSION = "1.0.0";

const API_BASE_URL =
  process.env.EXPO_PUBLIC_API_URL ?? "https://api.gigssy.com";

export type DomainErrorCode =
  | "KYC_REQUIRED"
  | "POLICE_CHECK_REQUIRED"
  | "ACCOUNT_SUSPENDED"
  | "BLOCKED"
  | "SLOTS_FULL"
  | "ILLEGAL_TRANSITION"
  | "NOT_JOB_OWNER"
  | "CONFLICT"
  | "BOOST_REQUIRED"
  | "PAYMENT_UNAVAILABLE"
  | "UPGRADE_REQUIRED"
  | "VALIDATION_ERROR";

export interface ProblemDetail {
  type: string;
  title: string;
  status: number;
  code: DomainErrorCode | string;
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

export function formatRupeesFromPaise(paise: number): string {
  return `₹${(paise / 100).toFixed(paise % 100 === 0 ? 0 : 2)}`;
}

export function formatUtcToIst(isoUtc: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(isoUtc));
}

function makeIdempotencyKey(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
  token?: string
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json");
  headers.set("X-App-Version", APP_VERSION);
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (init.method === "POST" && !headers.has("Idempotency-Key")) {
    headers.set("Idempotency-Key", makeIdempotencyKey());
  }

  const res = await fetch(`${API_BASE_URL}${path}`, { ...init, headers });
  if (!res.ok) {
    const problem = (await res.json().catch(() => null)) as ProblemDetail | null;
    if (problem?.code) {
      throw new ApiError(problem);
    }
    throw new Error(`HTTP ${res.status}`);
  }
  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}
