import { toIndianE164 } from "../src/lib/phone";

describe("toIndianE164 (owner's phone rules)", () => {
  it("takes 10 digits, +91 optional, spaces dropped", () => {
    expect(toIndianE164("9876543210")).toBe("+919876543210");
    expect(toIndianE164("98765 43210")).toBe("+919876543210");
    expect(toIndianE164("+919876543210")).toBe("+919876543210");
    expect(toIndianE164(" +91 98765 43210 ")).toBe("+919876543210");
  });

  it.each([
    ["", "required"],
    ["98765", "too short"],
    ["98765432101", "11 digits"],
    ["12345 67890", "must start 6-9"],
    ["98765abcde", "letters"],
    ["98765-43210", "special characters"],
    ["09876543210", "leading 0"],
    ["919876543210", "91 without +"],
  ])("refuses %p (%s)", (input) => {
    expect(toIndianE164(input)).toBeNull();
  });
});
