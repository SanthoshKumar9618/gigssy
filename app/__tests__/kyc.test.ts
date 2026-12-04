import { missingForSubmit, progressLabel, rejectText, uploadPlan } from "../src/lib/kyc";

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
