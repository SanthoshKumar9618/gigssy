import { describe, expect, it } from "vitest";
import type { PriceItem } from "../../api/types";
import { changedMessage, priceFormProblem, priceRequest, priceSummary, rowsFor, type PriceForm } from "./logic";

const NOW = new Date("2026-12-09T10:00:00Z");
const form = (over: Partial<PriceForm> = {}): PriceForm => ({
  kind: "boost_urgent",
  category: "",
  amount: "39",
  when: "now",
  startsAt: "",
  reason: "Pilot pricing review",
  ...over,
});

describe("priceFormProblem", () => {
  it("accepts a plain price starting now", () => {
    expect(priceFormProblem(form(), NOW)).toBeNull();
  });

  it("mirrors the server's limits", () => {
    expect(priceFormProblem(form({ amount: "abc" }), NOW)).toMatch(/rupees/);
    expect(priceFormProblem(form({ amount: "0.50" }), NOW)).toMatch(/₹1 and ₹1,000/);
    expect(priceFormProblem(form({ amount: "1000.01" }), NOW)).toMatch(/₹1 and ₹1,000/);
    expect(priceFormProblem(form({ amount: "1000" }), NOW)).toBeNull();
    expect(priceFormProblem(form({ reason: "abc" }), NOW)).toMatch(/audit log/);
  });

  it("checks a scheduled start: picked, in the future, within 90 days", () => {
    expect(priceFormProblem(form({ when: "later" }), NOW)).toMatch(/Pick when/);
    expect(priceFormProblem(form({ when: "later", startsAt: "2026-12-01T10:00" }), NOW)).toMatch(/future/);
    expect(priceFormProblem(form({ when: "later", startsAt: "2027-06-01T10:00" }), NOW)).toMatch(/90 days/);
    expect(priceFormProblem(form({ when: "later", startsAt: "2026-12-20T10:00" }), NOW)).toBeNull();
  });
});

describe("priceRequest", () => {
  it("sends paise, leaves out category for 'every category' and starts_at for 'now'", () => {
    expect(priceRequest(form({ amount: "19.50" }), NOW)).toEqual({ kind: "boost_urgent", amount_paise: 1950, reason: "Pilot pricing review" });
  });

  it("includes the category and an ISO start when scheduled", () => {
    const r = priceRequest(form({ category: "delivery", when: "later", startsAt: "2026-12-20T10:00" }), NOW)!;
    expect(r.category_code).toBe("delivery");
    expect(r.starts_at).toBe(new Date("2026-12-20T10:00").toISOString());
  });

  it("is null while the form has a problem", () => {
    expect(priceRequest(form({ amount: "" }), NOW)).toBeNull();
  });
});

describe("rowsFor", () => {
  const prices: PriceItem[] = [
    { kind: "boost_urgent", category: "tuition", current: { amount_paise: 4900, valid_from: "2026-12-01T00:00:00Z", valid_to: null }, scheduled: null },
    { kind: "boost_wide", category: "tuition", current: { amount_paise: 2900, valid_from: "2026-12-01T00:00:00Z", valid_to: null }, scheduled: null },
  ];
  it("lists every category for the kind, priced or not, by name", () => {
    const rows = rowsFor("boost_urgent", prices, [
      { code: "tuition", name: "Tuition" },
      { code: "delivery", name: "Delivery" },
    ]);
    expect(rows.map((r) => [r.name, r.item?.current?.amount_paise ?? null])).toEqual([
      ["Delivery", null],
      ["Tuition", 4900],
    ]);
  });
});

describe("messages", () => {
  it("says what will happen before saving", () => {
    expect(priceSummary(form({ category: "tuition", amount: "29" }), () => "Tuition")).toBe(
      "URGENT boost for Tuition becomes ₹29, starting now. Orders already made keep the price they were charged.",
    );
    expect(priceSummary(form(), (c) => c)).toMatch(/for every category becomes ₹39/);
  });

  it("says what happened after saving", () => {
    expect(changedMessage({ kind: "boost_urgent", categories: ["a", "b"], amount_paise: 5900, starts_at: NOW.toISOString() }, NOW)).toBe(
      "URGENT boost is now ₹59 in 2 categories.",
    );
    expect(changedMessage({ kind: "boost_wide", categories: ["a"], amount_paise: 3900, starts_at: "2026-12-20T10:00:00Z" }, NOW)).toMatch(
      /^Wider reach boost will be ₹39 in 1 category from /,
    );
  });
});
