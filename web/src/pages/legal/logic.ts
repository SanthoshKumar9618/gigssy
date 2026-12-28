import { ApiError } from "../../api/client";

/** Must match LEGAL_VERSION in backend identity/application/use_cases.py (sent in /v1/meta). */
export const LEGAL_VERSION = "2026-12-24";
export const LEGAL_UPDATED = "24 December 2026";
/**
 * The texts below are drafts written from what the code really does. Set this to true only
 * after a lawyer has checked them; until then the pages say they are a draft.
 */
export const LEGAL_TEXT_REVIEWED = false;

/** 10-digit Indian mobile, with or without +91 / spaces. Returns +91XXXXXXXXXX or null. */
export function normalisePhone(raw: string): string | null {
  const digits = raw.replace(/[\s-]/g, "").replace(/^\+?91(?=\d{10}$)/, "");
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : null;
}

/** "Email or mobile" box -> a lower-cased email or +91XXXXXXXXXX, or null if it is neither. */
export function normaliseTarget(raw: string): string | null {
  const text = raw.trim();
  if (text.includes("@")) {
    const email = text.toLowerCase();
    return /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(email) ? email : null;
  }
  return normalisePhone(text);
}

export function deletionErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === "SMS_CODES_OFF")
      return "Codes by SMS are off for now. Enter the email address of your account instead.";
    if (err.code === "EMAIL_UNAVAILABLE")
      return "We couldn't send the email right now. Please try again shortly.";
    if (err.status === 404) return "No Gigssy account uses this email or number.";
    if (err.status === 401) return "That code is wrong or has expired. Ask for a new one.";
    if (err.status === 429) return "Too many tries. Please wait 10 minutes and try again.";
    if (err.status === 422) return "Check the email or phone number and the 6-digit code.";
    return err.message;
  }
  return "Can't reach Gigssy right now. Check your internet and try again.";
}
