import { describe, expect, it } from "vitest";
import { isStaff } from "../../auth/AuthContext";
import { safeAdminRedirect } from "../AdminLoginPage";
import { ageTone, formatAge, orderedSlots, rejectionIsValid, secondsLeft } from "./logic";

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
