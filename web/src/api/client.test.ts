import { describe, expect, it } from "vitest";
import { formatPaise } from "./client";

describe("formatPaise", () => {
  it("formats whole rupees cleanly", () => {
    expect(formatPaise(2900)).toBe("₹29");
    expect(formatPaise(4900)).toBe("₹49");
  });

  it("formats fractional paise cleanly", () => {
    expect(formatPaise(2950)).toBe("₹29.50");
  });
});
