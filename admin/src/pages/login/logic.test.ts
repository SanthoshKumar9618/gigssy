import { describe, expect, it } from "vitest";
import { toLoginIdentifier } from "./logic";

describe("toLoginIdentifier", () => {
  it("turns typed mobile numbers into E.164", () => {
    expect(toLoginIdentifier("98765 43210")).toBe("+919876543210");
    expect(toLoginIdentifier("9876543210")).toBe("+919876543210");
    expect(toLoginIdentifier("+91 98765 43210")).toBe("+919876543210");
  });

  it("lower-cases and trims emails", () => {
    expect(toLoginIdentifier("  Admin@Gigssy.COM ")).toBe("admin@gigssy.com");
  });

  it("refuses anything else", () => {
    expect(toLoginIdentifier("12345")).toBeNull();
    expect(toLoginIdentifier("098765 43210")).toBeNull(); // leading 0
    expect(toLoginIdentifier("98765-43210")).toBeNull(); // special characters
    expect(toLoginIdentifier("98765abcde")).toBeNull(); // letters
    expect(toLoginIdentifier("admin@gigssy")).toBeNull(); // no domain ending
    expect(toLoginIdentifier("admin@")).toBeNull();
    expect(toLoginIdentifier("")).toBeNull();
  });
});
