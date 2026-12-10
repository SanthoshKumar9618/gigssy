/** Pure helpers for the staff user pages (kept apart so they are unit-tested). */

export type Tone = "amber" | "teal" | "coral" | "ink";

/**
 * What the search box will match, so staff know before they press Search. The server
 * matches a phone only as a FULL number (through its hash); there is no partial number
 * search on purpose, so a part of a number is searched as a name and finds nothing.
 */
export function describeQuery(raw: string): { ok: boolean; hint: string } {
  const q = raw.trim();
  if (q.length < 2) return { ok: false, hint: "Type at least 2 characters." };
  const digits = q.replace(/[\s-]/g, "").replace(/^\+/, "");
  if (/^\d+$/.test(digits)) {
    return digits.length >= 10
      ? { ok: true, hint: "Searching by the full mobile number." }
      : { ok: false, hint: "Enter the full 10-digit mobile number (part of a number is not searched)." };
  }
  return { ok: true, hint: "Searching names that contain this text." };
}

export function accountTone(status: string): Tone {
  if (status === "active") return "teal";
  if (status === "suspended" || status === "deleted") return "coral";
  return "amber"; // deletion_pending
}

export function badgeTone(status: string): Tone {
  if (status === "verified" || status === "cleared") return "teal";
  if (status === "rejected" || status === "expired") return "coral";
  if (status === "in_review") return "amber";
  return "ink"; // none
}

export const label = (s: string) => s.replace(/_/g, " ");

export const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";

/** A suspension still in force: not lifted and either open-ended or ending in the future. */
export function isActiveSuspension(
  s: { lifted_at: string | null; ends_at: string | null },
  now: Date = new Date()
): boolean {
  if (s.lifted_at) return false;
  return s.ends_at == null || new Date(s.ends_at) > now;
}
