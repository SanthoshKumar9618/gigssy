/** KYC screen rules, kept pure so they are unit-tested. */
import { ApiError, friendlyMessage } from "../api/errors";
import { type StringKey, translate as tr } from "../i18n";

/** Version of the KYC consent text the person agrees to (DPDP: consent is tied to the notice
 * they saw). "2026-12c" (28 Dec 2026) says what the DigiLocker check really does: our own
 * selfie, the face match, and what is kept. "2026-12b" promised a selfie on the partner's page. The server accepts any version: an older consent stays valid history, and the
 * app records the new one each time the box is ticked. Change the version when the text changes.
 *
 * The English text is kept here as the reference the version points to; screens show
 * `kyc.consent` in the app's language (the same words, translated). */
export const KYC_CONSENT_VERSION = "2026-12c";
export const KYC_CONSENT_TEXT =
  "I agree that Gigssy may verify who I am. With DigiLocker: I take a selfie and share my Aadhaar details, and our verification partner Cashfree checks that the selfie is a real person and matches my Aadhaar photo. Or with photos of my ID and a selfie. Our team sees these to decide. Gigssy keeps the result, my name on the ID, whether I am 18 or older, at most the last 4 characters of my ID number, and a code made from my ID details that stops one ID being used on two accounts. The photos are deleted 30 days after the decision.";

/** Reviewer reason codes (trust RejectReason) -> what the person should do next. */
const REJECT_TEXT: Record<string, StringKey> = {
  blurry: "kyc.rejBlurry",
  mismatch_face: "kyc.rejFace",
  // K2: refusals from the hosted check (DigiLocker, selfie, face match).
  liveness_failed: "kyc.rejLiveness",
  document_not_verified: "kyc.rejDocument",
  under_age: "kyc.rejUnderAge",
  mismatch_name: "kyc.rejName",
  expired_id: "kyc.rejExpired",
  tampered: "kyc.rejTampered",
  other: "kyc.rejOther",
};

export function rejectText(code: string | null | undefined): string {
  return tr((code && REJECT_TEXT[code]) || REJECT_TEXT.other);
}

const ENDED_TEXT: Record<string, StringKey> = {
  cancelled: "kyc.endedCancelled",
  expired: "kyc.endedExpired",
  abandoned: "kyc.endedAbandoned",
};

/** Why the last DigiLocker check ended with nothing checked; null when there is nothing to say. */
export function endedText(code: string | null | undefined): string | null {
  const key = code ? ENDED_TEXT[code] : undefined;
  return key ? tr(key) : null;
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

// ---- K2: hosted KYC ("Verify with DigiLocker") -------------------------------------------

/** The deep link the provider's page sends the person back to (backend default KYC_RETURN_URL
 * is `gigssy://kyc/done`). Only closes the browser: the result comes from GET /v1/kyc/status. */
export const KYC_RETURN_PATH = "kyc/done";

/** Waits between status checks while the provider's result is on its way: quick at first,
 * then slower. After the last one the screen stops asking and offers "Check again". */
const POLL_DELAYS_MS = [2_000, 3_000, 5_000, 8_000, 13_000, 20_000, 30_000, 30_000];

/** How long to wait before status check number `attempt` (0-based), or null to stop. */
export function nextPollDelay(attempt: number): number | null {
  return attempt >= 0 && attempt < POLL_DELAYS_MS.length ? POLL_DELAYS_MS[attempt] : null;
}

/** What the screen does when "Verify with DigiLocker" fails. */
export interface HostedStartFailure {
  message: string;
  /** The provider can't be used: point to "Use ID photos instead". */
  offerPhotos: boolean;
  /** The server already has a newer state (verified, or a review is open): reload it. */
  refresh: boolean;
}

export function hostedStartFailure(err: unknown): HostedStartFailure {
  const code = err instanceof ApiError ? err.code : "";
  const status = err instanceof ApiError ? err.status : 0;
  if (code === "VERIFICATION_UNAVAILABLE") {
    return { message: tr("kyc.hostedUnavailable"), offerPhotos: true, refresh: false };
  }
  if (code === "KYC_ALREADY_VERIFIED") {
    return { message: tr("kyc.alreadyVerified"), offerPhotos: false, refresh: true };
  }
  if (code === "KYC_CONSENT_REQUIRED") {
    return { message: tr("kyc.hostedConsent"), offerPhotos: false, refresh: false };
  }
  if (status === 409) {
    return { message: tr("kyc.reviewOpen"), offerPhotos: false, refresh: true };
  }
  return { message: friendlyMessage(err), offerPhotos: false, refresh: false };
}
