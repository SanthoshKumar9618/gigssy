/** KYC screen rules, kept pure so they are unit-tested. */

/** Version of the "use my photos to verify me" text the person agrees to (DPDP consent). */
export const KYC_CONSENT_VERSION = "2026-12";
export const KYC_CONSENT_TEXT =
  "I agree that Gigssy may use these photos and the last 4 characters of my ID only to verify who I am. They are deleted 30 days after the decision.";

/** Reviewer reason codes (trust RejectReason) -> what the person should do next. */
const REJECT_TEXT: Record<string, string> = {
  blurry: "The photos were blurry or too dark. Retake them in good light, holding the phone steady.",
  mismatch_face: "The selfie didn't clearly match the photo on the ID. Take a fresh selfie facing the camera.",
  mismatch_name: "The name on the ID didn't match your profile name. Check your name in Edit profile, then submit again.",
  expired_id: "The ID has expired. Please use a valid one.",
  tampered: "The ID photo looked edited. Please send unedited photos of the original ID.",
  other: "Our team couldn't accept these photos. Please submit clearer photos.",
};

export function rejectText(code: string | null | undefined): string {
  return (code && REJECT_TEXT[code]) || REJECT_TEXT.other;
}

export type Slot = "front" | "back" | "selfie" | "business";
export type MediaPurpose = "kyc_id_front" | "kyc_id_back" | "kyc_selfie" | "business_proof";

const PURPOSE: Record<Slot, MediaPurpose> = {
  front: "kyc_id_front",
  back: "kyc_id_back",
  selfie: "kyc_selfie",
  business: "business_proof",
};
const ORDER: Slot[] = ["front", "back", "selfie", "business"];

/** The photos to upload, in a fixed order, skipping the optional ones left empty. */
export function uploadPlan(
  photos: Record<Slot, string | null>
): { slot: Slot; uri: string; purpose: MediaPurpose }[] {
  return ORDER.flatMap((slot) => {
    const uri = photos[slot];
    return uri ? [{ slot, uri, purpose: PURPOSE[slot] }] : [];
  });
}

/** What is still missing before "Submit" can work, or null when ready. */
export function missingForSubmit(
  last4: string,
  photos: Record<Slot, string | null>,
  consent: boolean
): string | null {
  if (!photos.front) return "Add a photo of the front of your ID.";
  if (!photos.selfie) return "Add a selfie.";
  if (!/^[0-9A-Z]{4}$/i.test(last4)) return "Enter the last 4 characters of the ID.";
  if (!consent) return "Tick the box to agree to the check.";
  return null;
}

/** "Uploading photo 2 of 3…" */
export const progressLabel = (done: number, total: number) =>
  done < total ? `Uploading photo ${done + 1} of ${total}…` : "Sending for review…";
