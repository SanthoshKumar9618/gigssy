/**
 * Every failure the app can see becomes an ApiError with a stable `code`:
 * the backend's own codes (`{"code": "KYC_REQUIRED", ...}`), plus three made on the phone:
 * NETWORK_ERROR (no connection), TIMEOUT, and VALIDATION_ERROR (FastAPI's 422 body).
 *
 * Screens never show raw server text or "HTTP 500": they call friendlyMessage(err).
 */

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

const MESSAGES: Record<string, string> = {
  NETWORK_ERROR:
    "No internet connection. Check your data or Wi-Fi and try again.",
  TIMEOUT: "Gigssy is taking too long to answer. Please try again.",
  SERVER_ERROR:
    "Something went wrong on our side. Please try again in a minute.",
  VALIDATION_ERROR: "Some details need fixing.",
  UPGRADE_REQUIRED: "Please update Gigssy from the store to keep using it.",
  // sign-in
  INVALID_OTP:
    "That code is wrong or has expired. Check the SMS and try again.",
  INVALID_CREDENTIALS: "Wrong mobile number, email or password.",
  LOGIN_LOCKED:
    "Too many wrong passwords. Wait 15 minutes, or reset your password.",
  WEAK_PASSWORD:
    "Choose a different password: 8-64 characters, no spaces, with A-Z, a-z, 0-9 and a symbol like @ # $, not a common password or your number or email name.",
  INVALID_EMAIL: "That email address doesn't look right.",
  ACCOUNT_EXISTS: "This number already has an account. Sign in instead.",
  EMAIL_TAKEN: "This email is already used by another account.",
  OTP_RATE_LIMITED:
    "Too many codes requested. Please wait a few minutes and try again.",
  SMS_UNAVAILABLE:
    "We couldn't send the SMS right now. Please try again shortly.",
  UNAUTHORIZED: "Please sign in again.",
  SESSION_INVALID: "Your session has ended. Please sign in again.",
  SESSION_REVOKED: "For your safety you were signed out. Please sign in again.",
  ACCOUNT_SUSPENDED:
    "Your account is suspended. Contact support if you think this is a mistake.",
  FORBIDDEN: "You don't have access to this.",
  // marketplace
  KYC_REQUIRED: "Verify your ID first. It takes about 2 minutes.",
  KYC_CONSENT_REQUIRED:
    "Tick the box to agree to the ID check, then submit again.",
  POLICE_CHECK_REQUIRED:
    "This gig needs a police verification on your profile.",
  APPLY_BANNED: "You can't apply for gigs right now because of missed gigs.",
  BLOCKED: "You can't interact with this person.",
  SLOTS_FULL: "All slots for this gig are already taken.",
  JOB_NOT_OPEN: "This gig is closed and takes no more applications.",
  OWN_JOB: "You can't apply to a gig you posted.",
  ALREADY_APPLIED: "You already applied to this gig.",
  ILLEGAL_TRANSITION: "This can't be done any more. Pull down to refresh.",
  NOT_JOB_OWNER: "Only the person who posted this gig can do that.",
  NOT_FOUND: "This is no longer available.",
  CONFLICT: "This was changed meanwhile. Pull down to refresh.",
  // payments
  PAYMENT_UNAVAILABLE:
    "Payments are busy right now. Nothing was charged. Try again in a minute.",
  PRICE_NOT_SET: "Payments aren't open in this category yet.",
  ALREADY_UNLOCKED: "You already unlocked this contact.",
  NOT_ACCEPTED: "You can unlock only after the client accepts you.",
  BOOST_REQUIRED: "Boost this gig to reach more people.",
  BOOST_NOT_ALLOWED: "This gig can't be boosted now.",
  ALREADY_BOOSTED: "This gig is already boosted.",
  // uploads, safety, reviews
  UPLOAD_REJECTED:
    "That file couldn't be used. Please take a clear photo and try again.",
  UPLOAD_MISSING: "The upload didn't finish. Please try again.",
  KYC_MEDIA_INVALID:
    "One of the ID photos is missing or unreadable. Please retake it.",
  PANO_LOCKED: "The entrance photo opens after you unlock the contact.",
  TOO_MANY_REPORTS:
    "You've sent several reports already. Our team is reviewing them.",
  ALREADY_RATED: "You already rated this gig.",
  NOT_RATEABLE: "You can rate only after the gig is done.",
};

/** The sentence to show a person for any thrown value. */
export function friendlyMessage(err: unknown): string {
  if (err instanceof ApiError) {
    const known = MESSAGES[err.code];
    if (known) return known;
    // An unknown code from a newer backend: its detail is written for users, but never
    // show raw text from a 5xx.
    if (err.status < 500 && err.detail) return err.detail;
    return err.status >= 500
      ? MESSAGES.SERVER_ERROR
      : "Something went wrong. Please try again.";
  }
  return "Something went wrong. Please try again.";
}

export function isApiError(err: unknown, code?: string): err is ApiError {
  return err instanceof ApiError && (code === undefined || err.code === code);
}
