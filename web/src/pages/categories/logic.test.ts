import { describe, expect, it } from "vitest";
import { categoryFormProblem, createRequest, emptyForm, suggestCode } from "./logic";

const good = () => ({ ...emptyForm(), name: "Lifeguard (swimming pools)", code: "lifeguard", reason: "Pools hire for weekends" });

describe("category form rules", () => {
  it("suggests a code from the name", () => {
    expect(suggestCode("Lifeguard (swimming pools)")).toBe("lifeguard_swimming_pools");
    expect(suggestCode("  Shop & retail staff ")).toBe("shop_retail_staff");
    expect(suggestCode("x".repeat(40)).length).toBe(32);
  });

  it("accepts a good form and leaves empty prices to the server's defaults", () => {
    expect(categoryFormProblem(good())).toBeNull();
    expect(createRequest({ ...good(), police: true })).toEqual({
      code: "lifeguard",
      name: "Lifeguard (swimming pools)",
      requires_police_check: true,
      sort_order: 80,
      reason: "Pools hire for weekends",
    });
  });

  it("sends prices in paise when given", () => {
    const body = createRequest({ ...good(), unlock: "39", urgent: "59.50", wide: "19" });
    expect([body.unlock_paise, body.boost_urgent_paise, body.boost_wide_paise]).toEqual([3900, 5950, 1900]);
  });

  it("names the first problem", () => {
    expect(categoryFormProblem({ ...good(), name: "x" })).toMatch(/^Name/);
    expect(categoryFormProblem({ ...good(), code: "Life Guard" })).toMatch(/^Code/);
    expect(categoryFormProblem({ ...good(), sortOrder: "-1" })).toMatch(/^Order/);
    expect(categoryFormProblem({ ...good(), unlock: "2000" })).toMatch(/^Unlock price/);
    expect(categoryFormProblem({ ...good(), wide: "0" })).toMatch(/^Wider reach/);
    expect(categoryFormProblem({ ...good(), reason: "ok" })).toMatch(/^Why/);
  });
});
