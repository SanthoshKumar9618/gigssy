import { describe, expect, it } from "vitest";
import type { PlanSettings } from "../../api/types";
import { formFrom, formPriceLine, grantProblem, gstFor, percentToBps, planChange, planFormProblem, priceLine } from "./logic";

const LAUNCH: PlanSettings = {
  unlock_model: "plan",
  base_paise: 4900,
  gst_bps: 1800,
  gst_paise: 882,
  total_paise: 5782,
  period_days: 30,
  welcome_days: 30,
  referral_days: 30,
  updated_at: null,
  stats: {},
};

describe("worker plan form", () => {
  it("₹49 + 18% GST is ₹57.82, rounded the same way as the server", () => {
    expect(gstFor(4900, 1800)).toBe(882);
    expect(gstFor(4999, 1800)).toBe(900);
    expect(gstFor(100, 1250)).toBe(13);
    expect(priceLine(4900, 1800, 30)).toBe("₹49 + ₹8.82 GST (18%) = ₹57.82 for 30 days");
  });

  it("reads percentages as basis points", () => {
    expect(percentToBps("18")).toBe(1800);
    expect(percentToBps("12.5")).toBe(1250);
    expect(percentToBps("eighteen")).toBeNull();
  });

  it("starts from the current settings and sends only what changed", () => {
    const f = formFrom(LAUNCH);
    expect(f).toMatchObject({ base: "49", gstPercent: "18", periodDays: "30", unlockModel: "plan" });
    expect(planChange({ ...f, reason: "no change" }, LAUNCH)).toBeNull();
    expect(planChange({ ...f, base: "59", reason: "pilot price" }, LAUNCH)).toEqual({ base_paise: 5900, reason: "pilot price" });
    expect(planChange({ ...f, unlockModel: "per_unlock", reason: "back to fees" }, LAUNCH)).toEqual({
      unlock_model: "per_unlock",
      reason: "back to fees",
    });
    expect(formPriceLine({ ...f, base: "59" })).toBe("₹59 + ₹10.62 GST (18%) = ₹69.62 for 30 days");
  });

  it("refuses what the server would refuse", () => {
    const f = { ...formFrom(LAUNCH), reason: "a good reason" };
    expect(planFormProblem(f)).toBeNull();
    expect(planFormProblem({ ...f, base: "0.5" })).toMatch(/₹1 and ₹1,000/);
    expect(planFormProblem({ ...f, gstPercent: "29" })).toMatch(/0% and 28%/);
    expect(planFormProblem({ ...f, periodDays: "6" })).toMatch(/7 to 366/);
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
