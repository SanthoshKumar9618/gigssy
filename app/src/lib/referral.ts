import { translate as tr } from "../i18n";

/**
 * F5.5 referral rules for the screens (the server decides; these only word and tidy things).
 * Codes are 8 letters/digits without look-alikes (no 0/O, 1/I), shown as "ABCD 2345".
 */
export const CODE_LENGTH = 8;

/** "abcd-23 45" -> "ABCD2345": what the server also accepts. */
export function tidyCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Shown in two groups of four so it's easy to read out on the phone. */
export function displayCode(code: string): string {
  return code.length === CODE_LENGTH ? `${code.slice(0, 4)} ${code.slice(4)}` : code;
}

/** The text the share sheet sends (WhatsApp, SMS...). `days` = what each of the two gets. */
export function shareMessage(code: string, days: number): string {
  return tr("invite.shareText", { code: displayCode(code), days });
}

/** Problem with what was typed before sending, or null. */
export function codeProblem(raw: string): string | null {
  return tidyCode(raw).length === CODE_LENGTH ? null : tr("invite.codeLength", { n: CODE_LENGTH });
}

