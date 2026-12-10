import { ApiError } from "../api/errors";
import { type StringKey, translate as tr } from "../i18n";

/**
 * Privacy (F4.4, DPDP Act): see and withdraw consents, download my data, delete my account with
 * a 7-day undo. The server keeps the record of every consent and the notice version agreed to.
 */
export interface Consent {
  purpose: string;
  version: string;
  granted_at: string;
  withdrawn_at: string | null;
}

const PURPOSES: Record<string, { label: StringKey; about: StringKey; required?: boolean; afterWithdraw?: StringKey }> = {
  terms: { label: "consent.terms", about: "consent.termsAbout", required: true },
  privacy: { label: "consent.privacy", about: "consent.privacyAbout", required: true },
  kyc_processing: { label: "consent.kyc", about: "consent.kycAbout", afterWithdraw: "consent.kycAfter" },
  location: { label: "consent.location", about: "consent.locationAbout" },
  marketing: { label: "consent.marketing", about: "consent.marketingAbout" },
};

export interface ConsentRow {
  purpose: string;
  label: string;
  about: string;
  active: boolean;
  /** Can be withdrawn in the app (terms and privacy can't: delete the account instead). */
  canWithdraw: boolean;
  afterWithdraw?: string;
  version: string;
  since: string; // granted_at or withdrawn_at
}

/** Newest record per purpose, required ones first. */
export function consentRows(consents: Consent[]): ConsentRow[] {
  const latest = new Map<string, Consent>();
  for (const c of consents) {
    const prev = latest.get(c.purpose);
    if (!prev || c.granted_at > prev.granted_at) latest.set(c.purpose, c);
  }
  return [...latest.values()]
    .map((c) => {
      const info = PURPOSES[c.purpose];
      const active = c.withdrawn_at === null;
      return {
        purpose: c.purpose,
        label: info ? tr(info.label) : c.purpose.replace(/_/g, " "),
        about: info ? tr(info.about) : "",
        active,
        canWithdraw: active && !info?.required,
        afterWithdraw: info?.afterWithdraw ? tr(info.afterWithdraw) : undefined,
        version: c.version,
        since: active ? c.granted_at : (c.withdrawn_at as string),
      };
    })
    .sort((a, b) => Number(!!PURPOSES[b.purpose]?.required) - Number(!!PURPOSES[a.purpose]?.required));
}

export const DELETE_WORD = "DELETE";
export const UNDO_DAYS = 7;

/** The person types DELETE (any case) to confirm: a deliberate step for something this big. */
export const deleteConfirmed = (typed: string) => typed.trim().toUpperCase() === DELETE_WORD;

/** Short summary of the export for the screen: sections and size. */
export function exportSummary(data: Record<string, unknown>): { sections: string[]; text: string; kb: number } {
  const text = JSON.stringify(data, null, 2);
  return { sections: Object.keys(data), text, kb: Math.max(1, Math.round(text.length / 1024)) };
}

export function deletionErrorMessage(err: unknown, fallback: (e: unknown) => string): string {
  if (err instanceof ApiError && err.status === 409) {
    return tr("privacy.noUndo");
  }
  return fallback(err);
}
