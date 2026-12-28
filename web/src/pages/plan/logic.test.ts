import { describe, expect, it } from "vitest";
import type { PlanSettings } from "../../api/types";
import { formFrom, grantProblem, gstInside, percentToBps, planChange, planFormProblem, pricesLine, youKeep } from "./logic";

const LAUNCH: PlanSettings = {
  options: [
    { code: "month", period_days: 30, price_paise: 5900, gst_paise: 900 },
    { code: "half_year", period_days: 182, price_paise: 29900, gst_paise: 4561 },
    { code: "year", period_days: 365, price_paise: 52900, gst_paise: 8069 },
  ],
  gst_bps: 1800,
  gstin: null,
  welcome_days: 30,
  referral_days: 30,
  updated_at: null,
  stats: {},
};

describe("worker plan form", () => {
  it("takes GST out of the price, rounded the same way as the server", () => {
    expect([5900, 29900, 52900].map((p) => gstInside(p, 1800))).toEqual([900, 4561, 8069]);
    expect(gstInside(100, 1250)).toBe(11);
    expect(gstInside(5900, 0)).toBe(0);
    expect(youKeep(5900, 1800)).toBe(4885); // ₹59 less ₹9 GST and about ₹1.15 to Cashfree
    expect(pricesLine(LAUNCH)).toBe("₹59 for 1 month, ₹299 for 6 months, ₹529 for 1 year");
  });

  it("reads percentages as basis points", () => {
    expect(percentToBps("18")).toBe(1800);
    expect(percentToBps("12.5")).toBe(1250);
    expect(percentToBps("eighteen")).toBeNull();
  });

  it("starts from the current settings and sends only what changed", () => {
    const f = formFrom(LAUNCH);
    expect(f).toMatchObject({ month: "59", half_year: "299", year: "529", gstPercent: "18", gstin: "" });
    expect(planChange({ ...f, reason: "no change" }, LAUNCH)).toBeNull();
    expect(planChange({ ...f, month: "69", gstin: " 29abcde1234f1z5 ", reason: "pilot price" }, LAUNCH)).toEqual({
      month_paise: 6900,
      gstin: "29ABCDE1234F1Z5",
      reason: "pilot price",
    });
    const withNumber = { ...LAUNCH, gstin: "29ABCDE1234F1Z5" };
    expect(planChange({ ...formFrom(withNumber), gstin: "", reason: "not registered" }, withNumber)).toEqual({
      gstin: "", // the server removes it
      reason: "not registered",
    });
  });

  it("refuses what the server would refuse", () => {
    const f = { ...formFrom(LAUNCH), reason: "a good reason" };
    expect(planFormProblem(f)).toBeNull();
    expect(planFormProblem({ ...f, month: "0.5" })).toMatch(/^1 month: a price between/);
    expect(planFormProblem({ ...f, year: "10001" })).toMatch(/^1 year: a price between/);
    expect(planFormProblem({ ...f, gstPercent: "29" })).toMatch(/0% and 28%/);
    expect(planFormProblem({ ...f, gstin: "29ABCDE1234F1X5" })).toMatch(/isn't a GST number/);
    expect(planFormProblem({ ...f, welcomeDays: "-1" })).toMatch(/new account/);
    expect(planFormProblem({ ...f, reason: "x" })).toMatch(/audit log/);
  });

  it("free days for one person: 1 to 90, with a reason", () => {
    expect(grantProblem("7", "payment problem")).toBeNull();
    expect(grantProblem("0", "payment problem")).toMatch(/1 to 90/);
    expect(grantProblem("91", "payment problem")).toMatch(/1 to 90/);
    expect(grantProblem("7", "no")).toMatch(/audit log/);
  });
});
