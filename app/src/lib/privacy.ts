import { ApiError } from "../api/errors";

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

const PURPOSES: Record<string, { label: string; about: string; required?: boolean; afterWithdraw?: string }> = {
  terms: {
    label: "Terms of use",
    about: "The rules for using Gigssy.",
    required: true,
  },
  privacy: {
    label: "Privacy notice",
    about: "How Gigssy collects and uses your personal data.",
    required: true,
  },
  kyc_processing: {
    label: "ID verification",
    about: "Using your ID and selfie photos to verify who you are.",
    afterWithdraw: "A check already done stays on your profile. To verify again later you'll be asked to agree again.",
  },
  location: {
    label: "Location",
    about: "Using where you are to show nearby gigs and send alerts.",
  },
  marketing: {
    label: "Offers and news",
    about: "Messages about Gigssy offers and new features.",
  },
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
      const info = PURPOSES[c.purpose] ?? { label: c.purpose.replace(/_/g, " "), about: "" };
      const active = c.withdrawn_at === null;
      return {
        purpose: c.purpose,
        label: info.label,
        about: info.about,
        active,
        canWithdraw: active && !info.required,
        afterWithdraw: info.afterWithdraw,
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
    return "There is no deletion you can still undo. If 7 days have passed, the account has been erased.";
  }
  return fallback(err);
}
