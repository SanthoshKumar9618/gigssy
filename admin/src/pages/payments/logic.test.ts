import { describe, expect, it } from "vitest";
import {
  canRequestRefund,
  deadLetterEvent,
  refundFormProblem,
  rupeesToPaise,
  isOrderStatus, isUuid, orderKind, orderTone, paidTotalPaise, webhookProblem, webhookTone } from "./logic";

describe("orders", () => {
  it("accepts only the statuses the database allows", () => {
    expect(isOrderStatus("paid")).toBe(true);
    expect(isOrderStatus("partially_refunded")).toBe(true);
    expect(isOrderStatus("captured")).toBe(false);
    expect(isOrderStatus(null)).toBe(false);
  });

  it("colours paid teal, waiting amber, failed coral", () => {
    expect(orderTone("paid")).toBe("teal");
    expect(orderTone("created")).toBe("amber");
    expect(orderTone("failed")).toBe("coral");
    expect(orderTone("refunded")).toBe("ink");
  });

  it("names the kinds and checks user ids before the server does", () => {
    expect(orderKind("unlock")).toBe("Contact unlock");
    expect(orderKind("boost")).toBe("Gig boost");
    expect(isUuid(" 3f2b6c1e-8a4d-4f7e-9b1a-2c3d4e5f6a7b ")).toBe(true);
    expect(isUuid("3f2b6c1e")).toBe(false);
  });

  it("totals only paid orders", () => {
    expect(
      paidTotalPaise([
        { status: "paid", amount_paise: 3900, gateway: "razorpay" },
        { status: "created", amount_paise: 3900, gateway: "razorpay" },
        { status: "paid", amount_paise: 4900, gateway: "razorpay" },
      ]),
    ).toBe(8800);
  });

  it("leaves free referral unlocks out of the paid money", () => {
    expect(
      paidTotalPaise([
        { status: "paid", amount_paise: 2900, gateway: "fake" },
        { status: "paid", amount_paise: 2900, gateway: "credit" },
      ]),
    ).toBe(2900);
  });
});

describe("webhooks", () => {
  const ok = { signature_ok: true, error: null, processed_at: "2026-12-06T05:00:00Z" };

  it("calls a clean, processed event handled", () => {
    expect(webhookProblem(ok)).toBeNull();
    expect(webhookTone(ok)).toBe("teal");
  });

  it("puts a bad signature first, then the error, then not processed", () => {
    expect(webhookProblem({ ...ok, signature_ok: false, error: "x" })).toBe("Bad signature: ignored");
    expect(webhookProblem({ ...ok, error: "AMOUNT_MISMATCH" })).toBe("AMOUNT_MISMATCH");
    expect(webhookProblem({ ...ok, processed_at: null })).toBe("Not processed yet");
    expect(webhookTone({ ...ok, processed_at: null })).toBe("amber");
    expect(webhookTone({ ...ok, signature_ok: false })).toBe("coral");
  });
});

describe("refund requests", () => {
  it("offers a refund only on a paid order with money left on it", () => {
    expect(canRequestRefund({ status: "paid", payment_id: "p1", refundable_paise: 3900 })).toBe(true);
    expect(canRequestRefund({ status: "partially_refunded", payment_id: "p1", refundable_paise: 100 })).toBe(true);
    expect(canRequestRefund({ status: "paid", payment_id: "p1", refundable_paise: 0 })).toBe(false);
    expect(canRequestRefund({ status: "created", payment_id: null, refundable_paise: 0 })).toBe(false);
  });

  it("reads rupees exactly (no float maths)", () => {
    expect(rupeesToPaise("39")).toBe(3900);
    expect(rupeesToPaise("19.5")).toBe(1950);
    expect(rupeesToPaise(" 0.07 ")).toBe(7);
    expect(rupeesToPaise("1.234")).toBeNull();
    expect(rupeesToPaise("-5")).toBeNull();
    expect(rupeesToPaise("abc")).toBeNull();
  });

  it("checks amount and note like the server", () => {
    const ok = { amount: "39", refundablePaise: 3900, note: "client cancelled late" };
    expect(refundFormProblem(ok)).toBeNull();
    expect(refundFormProblem({ ...ok, amount: "0" })).toMatch(/amount/);
    expect(refundFormProblem({ ...ok, amount: "39.01" })).toMatch(/more than is left/);
    expect(refundFormProblem({ ...ok, note: " ok " })).toMatch(/at least 5/);
    expect(refundFormProblem({ ...ok, note: "x".repeat(301) })).toMatch(/300/);
  });
});

describe("dead letters", () => {
  it("shows the event name without the relay prefix", () => {
    expect(deadLetterEvent("relay:application.accepted")).toBe("application.accepted");
    expect(deadLetterEvent("cron")).toBe("cron");
  });
});
