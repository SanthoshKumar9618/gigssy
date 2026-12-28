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
  { value: "other", label: "Other (add a note)" },
];

/** K3: a hosted check has no images, so the face, liveness and document reasons fit it. */
export const HOSTED_REJECT_REASONS: Array<{ value: KycRejectReason; label: string }> = [
  { value: "mismatch_face", label: "Face mismatch" },
  { value: "liveness_failed", label: "Liveness failed" },
  { value: "document_not_verified", label: "Document not verified" },
  { value: "other", label: "Other (add a note)" },
];

/** The profile name is shown next to this one. */
export const NAME_CHECK = "The name on the ID matches the profile";

/** What a reviewer confirms before approving: all of them, so one stray key can't approve an ID. */
export const APPROVE_CHECKS = [
  NAME_CHECK,
  "The selfie is the same person as the ID photo",
  "All text is readable and the ID is in date",
  "No signs of editing or tampering",
] as const;

/** K3: before approving a hosted check, the reviewer has only the results to go on. */
export const HOSTED_APPROVE_CHECKS = [
  "I read every check result and score above",
  "No check failed, and I accept the face match score",
] as const;


export const CHECK_LABEL: Record<string, string> = {
  digilocker: "DigiLocker document",
  liveness: "Live selfie (liveness)",
  face_match: "Face match with the document photo",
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
