import { toIndianE164 } from "../src/lib/phone";

it("normalises Indian mobile numbers the way people type them", () => {
  expect(toIndianE164("98765 43210")).toBe("+919876543210");
  expect(toIndianE164("+91 98765-43210")).toBe("+919876543210");
  expect(toIndianE164("09876543210")).toBe("+919876543210");
  expect(toIndianE164("12345 67890")).toBeNull(); // Indian mobiles start 6-9
  expect(toIndianE164("98765")).toBeNull();
});
