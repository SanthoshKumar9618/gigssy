/** KYC screen rules, kept pure so they are unit-tested. */
import { type StringKey, translate as tr } from "../i18n";

/** The English consent text, kept as the reference the recorded version points to. Screens show
 * `kyc.consent` in the app's language (the same words, translated). */
/** Version of the "use my photos to verify me" text the person agrees to (DPDP consent). */
export const KYC_CONSENT_VERSION = "2026-12";
export const KYC_CONSENT_TEXT =
  "I agree that Gigssy may use these photos and the last 4 characters of my ID only to verify who I am. They are deleted 30 days after the decision.";

/** Reviewer reason codes (trust RejectReason) -> what the person should do next. */
const REJECT_TEXT: Record<string, StringKey> = {
  blurry: "kyc.rejBlurry",
  mismatch_face: "kyc.rejFace",
  mismatch_name: "kyc.rejName",
  expired_id: "kyc.rejExpired",
  tampered: "kyc.rejTampered",
  other: "kyc.rejOther",
};

export function rejectText(code: string | null | undefined): string {
  return tr((code && REJECT_TEXT[code]) || REJECT_TEXT.other);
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
  if (!photos.front) return tr("kyc.missFront");
  if (!photos.selfie) return tr("kyc.missSelfie");
  if (!/^[0-9A-Z]{4}$/i.test(last4)) return tr("kyc.missLast4");
  if (!consent) return tr("kyc.missConsent");
  return null;
}

/** "Uploading photo 2 of 3…" */
export const progressLabel = (done: number, total: number) =>
  done < total ? tr("kyc.uploading", { n: done + 1, total }) : tr("kyc.sending");
