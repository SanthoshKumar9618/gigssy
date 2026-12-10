import { applyPrecheck, applyRefusal, closedJobBlock } from "../src/lib/applyGate";

describe("applyRefusal", () => {
  it.each([
    ["KYC_REQUIRED", "kyc"],
    ["POLICE_CHECK_REQUIRED", "police"],
    ["BLOCKED", "feed"],
    ["SLOTS_FULL", "feed"],
    ["JOB_NOT_OPEN", "feed"],
    ["OWN_JOB", "refresh"],
    ["ALREADY_APPLIED", "refresh"],
  ])("%s offers the fix '%s'", (code, fix) => {
    expect(applyRefusal(code)?.action?.fix).toBe(fix);
  });

  it.each(["APPLY_BANNED", "ACCOUNT_SUSPENDED"])("%s explains but offers no button", (code) => {
    const block = applyRefusal(code);
    expect(block?.message).toBeTruthy();
    expect(block?.action).toBeUndefined();
  });

  it("returns null for codes that aren't about eligibility", () => {
    expect(applyRefusal("NETWORK_ERROR")).toBeNull();
  });
});

describe("applyPrecheck", () => {
  const verified = { kycStatus: "verified", policeStatus: "none" };

  it("lets a verified person try an ordinary gig", () => {
    expect(applyPrecheck(verified, false)).toBeNull();
  });

  it("sends an unverified person to KYC", () => {
    expect(applyPrecheck({ kycStatus: "none", policeStatus: "none" }, false)?.action?.fix).toBe("kyc");
    expect(applyPrecheck({ kycStatus: "rejected", policeStatus: "none" }, false)?.code).toBe("KYC_REQUIRED");
  });

  it("says the ID is in review instead of asking again", () => {
    const block = applyPrecheck({ kycStatus: "in_review", policeStatus: "none" }, false);
    expect(block?.title).toBe("Your ID is being checked");
  });

  it("asks for police verification only on flagged categories, and KYC comes first", () => {
    expect(applyPrecheck(verified, true)?.code).toBe("POLICE_CHECK_REQUIRED");
    expect(applyPrecheck({ kycStatus: "verified", policeStatus: "cleared" }, true)).toBeNull();
    expect(applyPrecheck({ kycStatus: "verified", policeStatus: "expired" }, true)?.code).toBe("POLICE_EXPIRED");
    expect(applyPrecheck({ kycStatus: "verified", policeStatus: "in_review" }, true)?.code).toBe("POLICE_IN_REVIEW");
    expect(applyPrecheck({ kycStatus: "verified", policeStatus: "rejected" }, true)?.action?.fix).toBe("police");
    expect(applyPrecheck({ kycStatus: "none", policeStatus: "none" }, true)?.code).toBe("KYC_REQUIRED");
  });
});

describe("closedJobBlock", () => {
  it("open with slots left is fine", () => expect(closedJobBlock("open", 1)).toBeNull());
  it("filled is slots full", () => expect(closedJobBlock("filled", 0)?.code).toBe("SLOTS_FULL"));
  it("cancelled is closed", () => expect(closedJobBlock("cancelled", 2)?.code).toBe("JOB_NOT_OPEN"));
});
