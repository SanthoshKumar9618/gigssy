import type { IdType, KycRejectReason } from "../../api/types";

/** Doc 9 SLO: KYC queue age under 2 h in business hours; alert at 90 min. */
export const KYC_SLO_MINUTES = 120;
export const KYC_WARN_MINUTES = 90;

export type Tone = "teal" | "amber" | "coral";

export function ageTone(minutes: number): Tone {
  if (minutes >= KYC_SLO_MINUTES) return "coral";
  if (minutes >= KYC_WARN_MINUTES) return "amber";
  return "teal";
}

export function formatAge(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

export const ID_TYPE_LABEL: Record<IdType, string> = {
  aadhaar: "Aadhaar",
  pan: "PAN",
  driving_licence: "Driving licence",
  voter_id: "Voter ID",
};

export const REJECT_REASONS: Array<{ value: KycRejectReason; label: string }> = [
  { value: "blurry", label: "Blurry" },
  { value: "mismatch_face", label: "Face mismatch" },
  { value: "mismatch_name", label: "Name mismatch" },
  { value: "expired_id", label: "Expired" },
  { value: "tampered", label: "Tampered" },
  { value: "other", label: "Other (add a note)" },
];

/** What a reviewer confirms before approving: all of them, so one stray key can't approve an ID. */
export const APPROVE_CHECKS = [
  "The name on the ID matches the profile name above",
  "The selfie is the same person as the ID photo",
  "All text is readable and the ID is in date",
  "No signs of editing or tampering",
] as const;

/** Image slots in the order a reviewer compares them. */
export const SLOT_ORDER = ["front", "back", "selfie", "business_proof"] as const;
export const SLOT_LABEL: Record<string, string> = {
  front: "ID front",
  back: "ID back",
  selfie: "Live selfie",
  business_proof: "Business proof",
};

export function orderedSlots(urls: Record<string, string>): Array<[string, string]> {
  return SLOT_ORDER.filter((slot) => slot in urls).map((slot) => [slot, urls[slot]]);
}

/** Seconds left before the signed URLs expire (never negative). */
export function secondsLeft(expiresAtMs: number, nowMs: number): number {
  return Math.max(0, Math.ceil((expiresAtMs - nowMs) / 1000));
}

export function shortId(id: string): string {
  return id.slice(-8);
}

/** "Other" must explain itself: a rejection the user can't understand can't be fixed. */
export function rejectionIsValid(reason: KycRejectReason | "", note: string): boolean {
  if (!reason) return false;
  return reason !== "other" || note.trim().length >= 5;
}
