/**
 * Profile rules the app checks before calling the server. They mirror
 * `UserAccount.update_profile` in the backend, which stays the source of truth (it checks
 * everything again); checking here only saves a round trip and gives a clear message.
 */

import { translate as tr } from "../i18n";

/** The name a phone-OTP account gets until the person types their own (backend constant). */
export const PLACEHOLDER_NAME = "Gigssy User";
export const BIO_MAX = 500;
export const MAX_SKILLS = 10;

/** "  Asha   Rao " -> "Asha Rao" (same tidy-up as the server). */
export function tidyName(raw: string): string {
  return raw.split(/\s+/).filter(Boolean).join(" ");
}

/** A message for a bad name, or null when it is fine. */
export function nameProblem(raw: string): string | null {
  const name = tidyName(raw);
  if (name.length < 2) return tr("auth.nameShort");
  if (name.length > 80) return tr("auth.nameLong");
  if (name.toLowerCase() === PLACEHOLDER_NAME.toLowerCase()) return tr("auth.nameOwn");
  return null;
}

/** The name to prefill: empty while the account still has the placeholder. */
export function editableName(current: string): string {
  return current.trim() === PLACEHOLDER_NAME ? "" : current;
}

/** Optional home address, anywhere in India. Only its owner sees it. */
export interface Address {
  line: string;
  city: string;
  state: string;
  pincode: string;
}
export const EMPTY_ADDRESS: Address = { line: "", city: "", state: "", pincode: "" };

/** A message for a bad PIN code, or null. Empty is fine: the whole address is optional. */
export function pincodeProblem(pincode: string): string | null {
  return pincode === "" || /^[1-9]\d{5}$/.test(pincode) ? null : tr("addr.pinBad");
}

export type Intent = "freelancer" | "client" | "both";
export type AppRole = "freelancer" | "client";

/** "What do you want to do?" -> the roles sent to PUT /v1/me/roles. */
export function rolesFor(intent: Intent): AppRole[] {
  return intent === "both" ? ["freelancer", "client"] : [intent];
}

/** The choice that gives these roles: for somebody who already made it. */
export function intentFrom(roles: readonly string[]): Intent {
  const client = roles.includes("client");
  return roles.includes("freelancer") ? (client ? "both" : "freelancer") : client ? "client" : "both";
}

/** Which side the app should open on after onboarding. */
export function startModeFor(intent: Intent): AppRole {
  return intent === "client" ? "client" : "freelancer";
}

/** Add or remove a skill, never going over the limit. */
export function toggleSkill(skills: string[], code: string): string[] {
  if (skills.includes(code)) return skills.filter((s) => s !== code);
  return skills.length >= MAX_SKILLS ? skills : [...skills, code];
}
