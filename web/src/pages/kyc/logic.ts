import type { DecidedKyc, DecidedKycStatus, FaceMatchLimits, IdType, KycCheckResult, KycQueueItem, KycRejectReason } from "../../api/types";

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
  { value: "under_age", label: "Under 18" },
  { value: "other", label: "Other (add a note)" },
];

/** A DigiLocker document can't be blurry, expired or edited; the rest can still be wrong. */
export const HOSTED_REJECT_REASONS: Array<{ value: KycRejectReason; label: string }> = [
  { value: "mismatch_face", label: "Face mismatch" },
  { value: "mismatch_name", label: "Name mismatch" },
  { value: "liveness_failed", label: "Liveness failed" },
  { value: "document_not_verified", label: "Document not verified" },
  { value: "under_age", label: "Under 18" },
  { value: "other", label: "Other (add a note)" },
];

/** The profile name is shown next to this one. */
export const NAME_CHECK = "The name on the ID matches the profile";

/** What a reviewer confirms before approving: all of them, so one stray key can't approve an ID. */
export const APPROVE_CHECKS = [
  NAME_CHECK,
  "The selfie is the same person as the ID photo",
  "The date of birth shows 18 or older",
  "All text is readable and the ID is in date",
  "No signs of editing or tampering",
] as const;

/** The machine compared the faces; the reviewer looks too, and only they can judge the name. */
export const HOSTED_APPROVE_CHECKS = [
  NAME_CHECK,
  "The selfie is the same person as the DigiLocker photo",
  "I read every check result and score above",
] as const;

const BLOCKER_TEXT: Record<string, string> = {
  digilocker: "the DigiLocker document did not pass",
  liveness: "the selfie check did not pass",
  face_match: "there is no passed face match",
  age: "the ID does not show 18 or older",
  duplicate: "this ID already verifies another account",
};

/** Why Approve is off, in one line (null when it isn't). The server refuses these as well. */
export function blockedBecause(blockers: string[] | undefined): string | null {
  if (!blockers?.length) return null;
  return `Can't be approved: ${blockers.map((b) => BLOCKER_TEXT[b] ?? b).join("; ")}.`;
}

export const CHECK_LABEL: Record<string, string> = {
  digilocker: "DigiLocker document",
  liveness: "Selfie check (liveness)",
  face_match: "Face match with the DigiLocker photo",
};

export function checkLabel(type: string): string {
  return CHECK_LABEL[type] ?? type;
}

/** Colour of a check's badge: failed is coral, an error or a grey-zone face score amber.
 * The limits come from the API (one source: the backend rule); without them no grey zone. */
export function checkTone(check: KycCheckResult, limits?: FaceMatchLimits): Tone {
  if (check.status === "failed") return "coral";
  if (check.status !== "passed") return "amber";
  if (check.check_type === "face_match" && check.score != null && limits && check.score < limits.auto_approve) {
    return "amber";
  }
  return "teal";
}

/** Why the rule sent it to a person, in one line (null when nothing stands out). */
export function whyInReview(checks: KycCheckResult[], limits?: FaceMatchLimits): string | null {
  const types = ["digilocker", "liveness", "face_match"];
  const missing = types.filter((t) => !checks.some((c) => c.check_type === t));
  if (missing.length) return `No result for: ${missing.map(checkLabel).join(", ")}.`;
  const errored = checks.filter((c) => c.status === "error");
  if (errored.length) return `The provider couldn't finish: ${errored.map((c) => checkLabel(c.check_type)).join(", ")}.`;
  const face = checks.find((c) => c.check_type === "face_match");
  if (limits && face?.score != null && face.score >= limits.auto_reject && face.score < limits.auto_approve) {
    return `Face match ${face.score} is between ${limits.auto_reject} and ${limits.auto_approve}: a person decides.`;
  }
  return null;
}

export function isHosted(item: { method?: string | null }): boolean {
  return item.method === "hosted";
}

/** The queue row's title: the ID type, or "DigiLocker" for a hosted check without one. */
export function queueTitle(item: Pick<KycQueueItem, "method"> & { id_type: string | null }): string {
  const id = item.id_type ? (ID_TYPE_LABEL[item.id_type as IdType] ?? item.id_type) : null;
  if (isHosted(item)) return id ? `DigiLocker · ${id}` : "DigiLocker";
  return id ?? "ID";
}

export const DECIDED_KYC_TABS: Array<{ value: DecidedKycStatus; label: string; empty: string }> = [
  { value: "approved", label: "Approved", empty: "Nobody has been approved yet." },
  { value: "rejected", label: "Rejected", empty: "Nobody has been rejected." },
];

export function rejectLabel(reason: string | null): string {
  if (!reason || reason === "other") return "Other";
  return [...REJECT_REASONS, ...HOSTED_REJECT_REASONS].find((r) => r.value === reason)?.label ?? reason;
}

/** Hosted checks can be decided by the rule alone, without a person. */
export function decidedBy(d: Pick<DecidedKyc, "decided_by" | "reviewer_id" | "reviewer_name">): string {
  if (d.reviewer_name) return d.reviewer_name;
  if (d.reviewer_id) return `…${shortId(d.reviewer_id)}`;
  return d.decided_by === "auto" ? "Automatic check" : "—";
}

/** Image slots in the order a reviewer compares them. */
export const SLOT_ORDER = ["front", "back", "selfie", "business_proof"] as const;
export const SLOT_LABEL: Record<string, string> = {
  front: "ID front",
  back: "ID back",
  selfie: "Selfie",
  business_proof: "Business proof",
};

/** The front slot of a hosted check holds the photo from the DigiLocker document. */
export function slotLabel(slot: string, hosted: boolean): string {
  return hosted && slot === "front" ? "DigiLocker photo" : (SLOT_LABEL[slot] ?? slot);
}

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
