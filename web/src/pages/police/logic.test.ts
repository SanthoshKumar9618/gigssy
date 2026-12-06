import { describe, expect, it } from "vitest";
import { clearProblem, formatWait, istToday, minutesSince, waitTone } from "./logic";

const TODAY = "2026-12-06";

describe("police review logic", () => {
  it("uses India's date", () => {
    expect(istToday(new Date("2026-12-06T19:00:00Z"))).toBe("2026-12-07");
  });
  it("clears only with a certificate and a sensible future date", () => {
    expect(clearProblem("2027-06-30", true, TODAY)).toBeNull();
    expect(clearProblem("2027-06-30", false, TODAY)).toMatch(/no certificate/);
    expect(clearProblem("", true, TODAY)).toMatch(/enter the date/);
    expect(clearProblem(TODAY, true, TODAY)).toMatch(/isn't in the future/);
    expect(clearProblem("2062-06-30", true, TODAY)).toMatch(/check the year/);
  });
  it("shows how long someone has waited", () => {
    const now = new Date("2026-12-06T12:00:00Z");
    expect(minutesSince("2026-12-06T11:15:00Z", now)).toBe(45);
    expect(minutesSince(null, now)).toBe(0);
    expect([45, 180, 4320].map(formatWait)).toEqual(["45m", "3h", "3 days"]);
    expect([60, 1500, 3000].map(waitTone)).toEqual(["teal", "amber", "coral"]);
  });
});
