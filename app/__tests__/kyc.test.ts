import { ApiError } from "../src/api/errors";
import { en } from "../src/i18n/en";
import {
  hostedStartFailure,
  KYC_CONSENT_TEXT,
  KYC_CONSENT_VERSION,
  KYC_RETURN_PATH,
  missingForSubmit,
  nextPollDelay,
  progressLabel,
  rejectText,
  uploadPlan,
} from "../src/lib/kyc";

const none = { front: null, back: null, selfie: null, business: null };

describe("KYC rules", () => {
  it("explains each reviewer reason, with a safe fallback", () => {
    expect(rejectText("blurry")).toMatch(/blurry/);
    expect(rejectText("mismatch_name")).toMatch(/Edit profile/);
    expect(rejectText("something_new")).toMatch(/clearer photos/);
    expect(rejectText(null)).toMatch(/clearer photos/);
  });

  it("uploads only the photos given, in a fixed order", () => {
    const plan = uploadPlan({ ...none, selfie: "s.jpg", front: "f.jpg", business: "b.jpg" });
    expect(plan.map((p) => [p.slot, p.purpose])).toEqual([
      ["front", "kyc_id_front"],
      ["selfie", "kyc_selfie"],
      ["business", "business_proof"],
    ]);
  });

  it("says what is missing before submit", () => {
    expect(missingForSubmit("AB12", none, true)).toMatch(/front/);
    expect(missingForSubmit("AB12", { ...none, front: "f" }, true)).toMatch(/selfie/);
    const photos = { ...none, front: "f", selfie: "s" };
    expect(missingForSubmit("AB1", photos, true)).toMatch(/last 4/);
    expect(missingForSubmit("ab12", photos, false)).toMatch(/agree/);
    expect(missingForSubmit("ab12", photos, true)).toBeNull();
  });

  it("counts the uploads", () => {
    expect(progressLabel(0, 3)).toBe("Uploading photo 1 of 3…");
    expect(progressLabel(3, 3)).toBe("Sending for review…");
  });
});

describe("K2 hosted KYC rules", () => {
  it("explains the new hosted refusal codes", () => {
    expect(rejectText("liveness_failed")).toMatch(/new selfie/);
    expect(rejectText("document_not_verified")).toMatch(/DigiLocker/);
    expect(rejectText("mismatch_face")).toMatch(/selfie/);
  });

  it("asks again quickly, then slower, then stops", () => {
    const waits: number[] = [];
    for (let i = 0, w = nextPollDelay(0); w != null; w = nextPollDelay(++i)) waits.push(w);
    expect(waits[0]).toBe(2_000);
    for (let i = 1; i < waits.length; i++) expect(waits[i]).toBeGreaterThanOrEqual(waits[i - 1]);
    expect(waits.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(3 * 60_000);
    expect(nextPollDelay(waits.length)).toBeNull();
    expect(nextPollDelay(-1)).toBeNull();
  });

  it("returns to the app scheme's kyc/done link", () => {
    expect(KYC_RETURN_PATH).toBe("kyc/done");
  });

  it("maps each start error to a message and a next step", () => {
    const off = hostedStartFailure(new ApiError(503, "VERIFICATION_UNAVAILABLE"));
    expect(off).toEqual({ message: expect.stringMatching(/ID photos/), offerPhotos: true, refresh: false });
    const done = hostedStartFailure(new ApiError(409, "KYC_ALREADY_VERIFIED"));
    expect(done).toMatchObject({ offerPhotos: false, refresh: true });
    expect(done.message).toMatch(/already verified/);
    expect(hostedStartFailure(new ApiError(422, "KYC_CONSENT_REQUIRED")).message).toMatch(/Tick the box/);
    const open = hostedStartFailure(new ApiError(409, "CONFLICT", "kyc already in review"));
    expect(open).toMatchObject({ refresh: true, message: expect.stringMatching(/with our team/) });
    expect(hostedStartFailure(new ApiError(0, "NETWORK_ERROR")).offerPhotos).toBe(false);
    expect(hostedStartFailure(new Error("x")).message).toBeTruthy();
  });
});

describe("KYC consent text 2026-12c", () => {
  it("is the English text the screen shows, and names both ways of checking", () => {
    expect(KYC_CONSENT_VERSION).toBe("2026-12c");
    expect(en["kyc.consent"]).toBe(KYC_CONSENT_TEXT);
    expect(KYC_CONSENT_TEXT).toMatch(/DigiLocker/);
    expect(KYC_CONSENT_TEXT).toMatch(/matches my Aadhaar photo/);
    expect(KYC_CONSENT_TEXT).toMatch(/photos of my ID/);
    expect(KYC_CONSENT_TEXT).toMatch(/30 days/);
  });
});
