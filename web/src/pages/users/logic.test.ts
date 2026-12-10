import { describe, expect, it } from "vitest";
import { accountTone, badgeTone, describeQuery, isActiveSuspension } from "./logic";

describe("describeQuery", () => {
  it("needs 2 characters", () => {
    expect(describeQuery(" a ").ok).toBe(false);
  });
  it("accepts a full number in any common format", () => {
    for (const q of ["9876543210", "+91 98765 43210", "98765-43210"]) {
      expect(describeQuery(q)).toEqual({ ok: true, hint: expect.stringMatching(/full mobile/) });
    }
  });
  it("refuses part of a number instead of searching it as a name", () => {
    expect(describeQuery("43210")).toEqual({ ok: false, hint: expect.stringMatching(/10-digit/) });
  });
  it("searches anything else as a name", () => {
    expect(describeQuery("Asha")).toEqual({ ok: true, hint: expect.stringMatching(/names/) });
  });
});

describe("tones", () => {
  it("colours account and badge states", () => {
    expect(accountTone("active")).toBe("teal");
    expect(accountTone("suspended")).toBe("coral");
    expect(accountTone("deletion_pending")).toBe("amber");
    expect(badgeTone("verified")).toBe("teal");
    expect(badgeTone("in_review")).toBe("amber");
    expect(badgeTone("expired")).toBe("coral");
    expect(badgeTone("none")).toBe("ink");
  });
});

describe("isActiveSuspension", () => {
  const now = new Date("2026-12-04T10:00:00Z");
  it("is active when open-ended or ending later, and not after a lift or the end", () => {
    expect(isActiveSuspension({ lifted_at: null, ends_at: null }, now)).toBe(true);
    expect(isActiveSuspension({ lifted_at: null, ends_at: "2026-12-05T00:00:00Z" }, now)).toBe(true);
    expect(isActiveSuspension({ lifted_at: null, ends_at: "2026-12-03T00:00:00Z" }, now)).toBe(false);
    expect(isActiveSuspension({ lifted_at: "2026-12-04T09:00:00Z", ends_at: null }, now)).toBe(false);
  });
});
