import { describe, expect, it } from "vitest";
import { isStaff } from "../../auth/AuthContext";
import { safeAdminRedirect } from "../AdminLoginPage";
import {
  ageTone,
  checkTone,
  formatAge,
  orderedSlots,
  queueTitle,
  rejectionIsValid,
  secondsLeft,
  whyInReview,
} from "./logic";

describe("KYC queue age vs the 2-hour promise (doc 9 SLO)", () => {
  it.each([
    [0, "teal"],
    [89, "teal"],
    [90, "amber"],
    [119, "amber"],
    [120, "coral"],
    [600, "coral"],
  ])("%i minutes -> %s", (minutes, tone) => {
    expect(ageTone(minutes)).toBe(tone);
  });

  it("formats ages for humans", () => {
    expect(formatAge(7)).toBe("7m");
    expect(formatAge(60)).toBe("1h");
    expect(formatAge(135)).toBe("2h 15m");
  });
});

describe("review panel rules", () => {
  it("shows images in comparison order and skips missing slots", () => {
    const urls = { selfie: "s", front: "f", business_proof: "b" };
    expect(orderedSlots(urls).map(([slot]) => slot)).toEqual(["front", "selfie", "business_proof"]);
  });

  it("counts down the 60-second signed URL and never goes negative", () => {
    expect(secondsLeft(60_000, 0)).toBe(60);
    expect(secondsLeft(60_000, 59_001)).toBe(1);
    expect(secondsLeft(60_000, 90_000)).toBe(0);
  });

  it("a rejection needs a reason, and 'other' needs a real note", () => {
    expect(rejectionIsValid("", "")).toBe(false);
    expect(rejectionIsValid("blurry", "")).toBe(true);
    expect(rejectionIsValid("other", "bad")).toBe(false);
    expect(rejectionIsValid("other", "Selfie is a photo of a screen")).toBe(true);
  });
});

describe("access control helpers", () => {
  it("only reviewer/admin count as staff", () => {
    expect(isStaff({ roles: ["client", "freelancer"] })).toBe(false);
    expect(isStaff({ roles: ["freelancer", "reviewer"] })).toBe(true);
    expect(isStaff({ roles: ["admin"] })).toBe(true);
    expect(isStaff(null)).toBe(false);
  });

  it.each([
    ["/admin/kyc", "/admin/kyc"],
    ["/admin", "/admin"],
    ["//evil.example.com", "/admin"],
    ["/admin//evil.example.com", "/admin"],
    ["/\\evil.example.com", "/admin"],
    ["https://evil.example.com", "/admin"],
    ["/", "/admin"],
    [undefined, "/admin"],
  ])("login redirect %s -> %s (no open redirect)", (from, expected) => {
    expect(safeAdminRedirect(from)).toBe(expected);
  });
});

describe("K3 hosted check results", () => {
  const limits = { auto_approve: 80, auto_reject: 50 };
  const all = (face: number | null, faceStatus = "passed") => [
    { check_type: "digilocker", status: "passed" },
    { check_type: "liveness", status: "passed", score: 95 },
    { check_type: "face_match", status: faceStatus, score: face },
  ];

  it("colours each check: failed coral, error or grey-zone face amber", () => {
    expect(checkTone({ check_type: "liveness", status: "failed", score: 12 })).toBe("coral");
    expect(checkTone({ check_type: "liveness", status: "error" })).toBe("amber");
    expect(checkTone({ check_type: "face_match", status: "passed", score: 79 }, limits)).toBe("amber");
    expect(checkTone({ check_type: "face_match", status: "passed", score: 80 }, limits)).toBe("teal");
    // the limits come from the API: a changed rule changes the console with it
    expect(checkTone({ check_type: "face_match", status: "passed", score: 80 }, { auto_approve: 85, auto_reject: 50 })).toBe("amber");
    expect(checkTone({ check_type: "digilocker", status: "passed" })).toBe("teal");
  });

  it("says why the rule sent it to a person", () => {
    expect(whyInReview(all(66), limits)).toMatch(/Face match 66 is between 50 and 80/);
    expect(whyInReview(all(66), { auto_approve: 70, auto_reject: 40 })).toMatch(/between 40 and 70/);
    expect(whyInReview(all(66))).toBeNull(); // no limits sent: no grey-zone claim
    expect(whyInReview(all(null, "error"))).toMatch(/couldn't finish: Face match/);
    expect(whyInReview(all(66).slice(0, 2))).toMatch(/No result for: Face match/);
    expect(whyInReview(all(90), limits)).toBeNull();
  });

  it("titles queue rows by method", () => {
    const base = { submission_id: "s", user_id: "u", submitted_at: null, age_minutes: 1 };
    expect(queueTitle({ ...base, id_type: "pan" })).toBe("PAN");
    expect(queueTitle({ ...base, id_type: null, method: "hosted" })).toBe("DigiLocker");
    expect(queueTitle({ ...base, id_type: "aadhaar", method: "hosted" })).toBe("DigiLocker · Aadhaar");
    expect(queueTitle({ ...base, id_type: null, method: "manual" })).toBe("ID");
  });
});
