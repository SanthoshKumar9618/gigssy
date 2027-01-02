/**
 * Every failure the app can see becomes an ApiError with a stable `code`:
 * the backend's own codes (`{"code": "KYC_REQUIRED", ...}`), plus three made on the phone:
 * NETWORK_ERROR (no connection), TIMEOUT, and VALIDATION_ERROR (FastAPI's 422 body).
 *
 * Screens never show raw server text or "HTTP 500": they call friendlyMessage(err).
 */

import { type StringKey, translate } from "../i18n";

export interface FieldErrors {
  [field: string]: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail: string;
  readonly fields: FieldErrors;

  constructor(
    status: number,
    code: string,
    detail = "",
    fields: FieldErrors = {},
  ) {
    super(detail || code);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.detail = detail;
    this.fields = fields;
  }

  /** Worth retrying automatically (react-query): connection trouble or a server hiccup. */
  get transient(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

interface FastApiValidation {
  detail: { loc: (string | number)[]; msg: string }[];
}

/** Turn any non-2xx response body into an ApiError. */
export function errorFromResponse(status: number, body: unknown): ApiError {
  if (body && typeof body === "object") {
    const b = body as Record<string, unknown>;
    if (typeof b.code === "string") {
      return new ApiError(
        status,
        b.code,
        typeof b.detail === "string" ? b.detail : "",
      );
    }
    if (status === 422 && Array.isArray(b.detail)) {
      const fields: FieldErrors = {};
      for (const d of (body as FastApiValidation).detail) {
        const name = String(d.loc[d.loc.length - 1] ?? "body");
        fields[name] ??= d.msg;
      }
      return new ApiError(
        422,
        "VALIDATION_ERROR",
        "Some details need fixing",
        fields,
      );
    }
  }
  const code =
    status === 401
      ? "UNAUTHORIZED"
      : status >= 500
        ? "SERVER_ERROR"
        : "HTTP_ERROR";
  return new ApiError(status, code);
}

/** Codes with a sentence of their own; the words live in src/i18n (en, kn, hi). */
export const KNOWN_ERROR_CODES = new Set([
  "MAP_AREA_TOO_LARGE",
  "NETWORK_ERROR",
  "TIMEOUT",
  "SERVER_ERROR",
  "VALIDATION_ERROR",
  "UPGRADE_REQUIRED",
  "INVALID_OTP",
  "INVALID_CREDENTIALS",
  "LOGIN_LOCKED",
  "WEAK_PASSWORD",
  "INVALID_EMAIL",
  "ACCOUNT_EXISTS",
  "EMAIL_TAKEN",
  "WRONG_PASSWORD",
  "PASSWORD_MISSING",
  "PHONE_NEEDED",
  "OTP_RATE_LIMITED",
  "RATE_LIMITED",
  "IDEMPOTENCY_KEY_REUSED",
  "SMS_UNAVAILABLE",
  "SMS_CODES_OFF",
  "EMAIL_UNAVAILABLE",
  "PHONE_TAKEN",
  "UNAUTHORIZED",
  "SESSION_INVALID",
  "SESSION_REVOKED",
  "ACCOUNT_SUSPENDED",
  "WORKER_UNAVAILABLE",
  "NAME_LOCKED",
  "DISPUTE_OPEN",
  "DRAFTS_FULL",
  "SAVED_FULL",
  "REMINDERS_FULL",
  "REMINDER_PAST",
  "GIG_NOT_FINISHED",
  "NOT_ON_GIG",
  "ARRIVAL_CLOSED",
  "GIG_LOCKED",
  "GIG_NOT_STARTED",
  "GIG_OVER",
  "START_PASSED",
  "TOO_MANY_DISPUTES",
  "FORBIDDEN",
  "KYC_REQUIRED",
  "TERMS_REQUIRED",
  "TERMS_OUTDATED",
  "KYC_CONSENT_REQUIRED",
  "APPLY_BANNED",
  "BLOCKED",
  "SLOTS_FULL",
  "JOB_NOT_OPEN",
  "OWN_JOB",
  "ALREADY_APPLIED",
  "ILLEGAL_TRANSITION",
  "NOT_JOB_OWNER",
  "NOT_FOUND",
  "CONFLICT",
  "PAYMENT_UNAVAILABLE",
  "PRICE_NOT_SET",
  "ALREADY_UNLOCKED",
  "NOT_ACCEPTED",
  "BOOST_REQUIRED",
  "BOOST_NOT_ALLOWED",
  "AREA_TOO_EXACT",
  "ALREADY_BOOSTED",
  "UPLOAD_REJECTED",
  "UPLOAD_MISSING",
  "KYC_MEDIA_INVALID",
  "PANO_LOCKED",
  "TOO_MANY_REPORTS",
  "ALREADY_RATED",
  "NOT_RATEABLE",
  "REFERRAL_CODE_UNKNOWN",
  "REFERRAL_OWN_CODE",
  "REFERRAL_ALREADY_SET",
  "REFERRAL_TOO_LATE",
  "PLAN_REQUIRED",
  "PLAN_CHANGED",
  "MAPS_UNAVAILABLE",
  "MAPS_BUSY",
  "ADDRESS_LOCKED",
  "NO_ROUTE",
]);

function messageFor(code: string): string | null {
  return KNOWN_ERROR_CODES.has(code) ? translate(`err.${code}` as StringKey) : null;
}

/** The sentence to show a person for any thrown value. */
export function friendlyMessage(err: unknown): string {
  if (err instanceof ApiError) {
    const known = messageFor(err.code);
    if (known) return known;
    // An unknown code from a newer backend: its detail is written for users, but never
    // show raw text from a 5xx.
    if (err.status < 500 && err.detail) return err.detail;
    return err.status >= 500
      ? translate("err.SERVER_ERROR")
      : translate("err.generic");
  }
  return translate("err.generic");
}

export function isApiError(err: unknown, code?: string): err is ApiError {
  return err instanceof ApiError && (code === undefined || err.code === code);
}
