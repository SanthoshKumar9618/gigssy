import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Linking } from "react-native";
import PlanScreen from "../app/plan";
import { ApiError } from "../src/api/errors";
import { CheckoutNotFinished, CheckoutUnavailable } from "../src/payments/checkout";
import { applyRefusal, planBlock } from "../src/lib/applyGate";
import { type Plan, autopayLine, perMonth, planErrorMessage, savedPercent, statusLine } from "../src/lib/plan";

const mockPost = jest.fn();
const mockGet = jest.fn();
const mockDelete = jest.fn();
const mockSetData = jest.fn();
const mockCheckout = jest.fn();
const mockPush = jest.fn();
const mockBack = jest.fn();
let mockParams: { jobId?: string } = {};
let mockPlan: Record<string, unknown>;

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn(), back: mockBack, canGoBack: () => true }),
  useLocalSearchParams: () => mockParams,
}));
jest.mock("../src/payments/checkout", () => ({
  ...jest.requireActual("../src/payments/checkout"),
  openCheckout: (o: unknown) => mockCheckout(o),
}));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn(), setQueryData: mockSetData }),
}));
jest.mock("../src/api/instance", () => ({
  api: {
    post: (...a: unknown[]) => mockPost(...a),
    get: (...a: unknown[]) => mockGet(...a),
    delete: (...a: unknown[]) => mockDelete(...a),
  },
}));
jest.mock("../src/api/queries", () => ({
  queryKeys: { plan: ["me", "plan"], payments: ["me", "payments"] },
  useJob: (id?: string) => ({ data: id ? { title: "Stage crew" } : undefined }),
  usePlan: () => ({ isPending: false, isError: false, data: mockPlan }),
  useMeta: () => ({ data: { legal: { terms_url: "https://gigssy.com/terms" } } }),
}));

const PLAN: Plan = {
  active: true,
  access_until: "2027-01-11T10:00:00Z",
  days_left: 30,
  in_free_period: true,
  options: [
    { code: "month", period_days: 30, price_paise: 5900, gst_paise: 900 },
    { code: "half_year", period_days: 182, price_paise: 29900, gst_paise: 4561 },
    { code: "year", period_days: 365, price_paise: 52900, gst_paise: 8069 },
  ],
  gst_bps: 1800,
  welcome_days: 30,
  referral_days: 30,
  can_pay_now: true,
  autopay_status: "none",
  autopay_url: null,
  autopay_available: false,
  autopay_amount_paise: null,
  autopay_next_charge_at: null,
  pending_order_id: null,
};
const ORDER = {
  order_id: "o1",
  gateway: "cashfree",
  gateway_order_id: "o1",
  payment_session_id: "session_1",
  amount_paise: 52900,
  tax_paise: 8069,
  period_days: 365,
  currency: "INR",
  status: "created",
  access_until: null,
};
const PAID = { ...ORDER, status: "paid", access_until: "2028-01-11T10:00:00Z" };

beforeEach(() => {
  for (const m of [mockPost, mockGet, mockDelete, mockSetData, mockCheckout, mockPush, mockBack]) m.mockReset();
  mockPlan = { ...PLAN };
  mockParams = {};
});

describe("plan helpers", () => {
  it("words the longer plans per month and never promises more than they save", () => {
    const [month, half, year] = PLAN.options;
    expect([month, half, year].map(perMonth)).toEqual([null, "₹49.83 a month", "₹44.08 a month"]);
    expect([month, half, year].map((o) => savedPercent(o, PLAN.options))).toEqual([0, 15, 25]);
    // the admin made the long plan dearer: no "Save -10%"
    expect(savedPercent({ ...year, price_paise: 80000 }, PLAN.options)).toBe(0);
  });

  it("says free / active / ended", () => {
    expect(statusLine(PLAN)).toBe("Free until 11 Jan 2027");
    expect(statusLine({ ...PLAN, in_free_period: false })).toBe("Active until 11 Jan 2027");
    expect(statusLine({ ...PLAN, active: false })).toBe("Your plan ended on 11 Jan 2027");
  });

  it("books auto-pay's first charge for when the current days end", () => {
    expect(autopayLine(PLAN)).toBe(
      "Renew every 30 days by UPI, card or bank. The first charge is on 11 Jan 2027, when your current days end.",
    );
    expect(autopayLine({ ...PLAN, autopay_status: "active", autopay_amount_paise: 5900, autopay_next_charge_at: "2027-01-11T10:00:00Z" })).toBe(
      "Next charge: ₹59 on 11 Jan 2027.",
    );
  });

  it("explains each refusal", () => {
    expect(planErrorMessage(new ApiError(409, "PLAN_CHANGED", "x"))).toMatch(/Another plan was chosen/);
    expect(planErrorMessage(new ApiError(503, "AUTOPAY_UNAVAILABLE", "x"))).toMatch(/isn't available/);
    expect(planErrorMessage(new Error("boom"))).toBe("");
  });

  it("blocks applying only when the days ran out, with the lowest price", () => {
    expect(planBlock(undefined)).toBeNull(); // not loaded: the server is the judge
    expect(planBlock(PLAN)).toBeNull();
    const block = planBlock({ ...PLAN, active: false })!;
    expect(block.title).toBe("Your plan ended on 11 Jan 2027");
    expect(block.message).toMatch(/Plans start at ₹59 for 30 days\.$/);
    expect(block.action).toEqual({ label: "Choose a plan to apply", fix: "plan" });
    expect(applyRefusal("PLAN_REQUIRED")?.action?.fix).toBe("plan");
  });
});

describe("My plan screen", () => {
  it("shows the three plans, 1 year chosen, and that GST is inside the price", async () => {
    await render(<PlanScreen />);
    expect(screen.getByText("Free until 11 Jan 2027")).toBeTruthy();
    expect(screen.getAllByRole("radio")).toHaveLength(3);
    expect(screen.getByRole("radio", { name: "1 year, ₹529, 365 days, ₹44.08 a month, Save 25%" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "1 month, ₹59, 30 days" })).not.toBeChecked();
    expect(screen.getByText("GST included in the price")).toBeTruthy();
    expect(screen.getByText("Pay early and the new days are added after your free days.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pay ₹529 for 1 year" })).toBeTruthy();
  });

  it("pays for the plan chosen, through the server's order; an honest refusal keeps the page", async () => {
    mockPost.mockResolvedValue(ORDER);
    mockCheckout.mockRejectedValue(new CheckoutUnavailable());
    await render(<PlanScreen />);
    await fireEvent.press(screen.getByRole("radio", { name: /^6 months/ }));
    await fireEvent.press(screen.getByRole("button", { name: "Pay ₹299 for 6 months" }));
    expect(mockPost).toHaveBeenCalledWith("/v1/plan/orders", { body: { plan: "half_year" }, idempotencyKey: expect.any(String) });
    expect(await screen.findByText(/Online payment isn't switched on yet/)).toBeTruthy();
    expect(mockGet).not.toHaveBeenCalled(); // no polling for a payment that never started
  });

  it("retries one plan with the same key, and never reuses a key after another plan", async () => {
    mockPost.mockRejectedValue(new ApiError(0, "NETWORK_ERROR", "x"));
    await render(<PlanScreen />);
    const pay = async (name: RegExp) => fireEvent.press(await screen.findByRole("button", { name }));
    const pick = (name: RegExp) => fireEvent.press(screen.getByRole("radio", { name }));
    await pay(/for 1 year/);
    await pay(/for 1 year/);
    await pick(/^1 month/);
    await pay(/for 1 month/);
    await pick(/^1 year/); // the month order closed the first year order on the server
    await pay(/for 1 year/);
    const keys = mockPost.mock.calls.map((c) => c[1].idempotencyKey);
    expect(keys[1]).toBe(keys[0]);
    expect(new Set(keys).size).toBe(3);
  });

  it("after paying: until when, the GST, and back to the gig it came from", async () => {
    mockParams = { jobId: "j1" };
    mockPlan = { ...PLAN, active: false, in_free_period: false, days_left: 0 };
    mockPost.mockResolvedValue(ORDER);
    mockGet.mockResolvedValue(PAID);
    await render(<PlanScreen />);
    expect(screen.getByText("Choose a plan to keep applying")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Pay ₹529 for 1 year" }));
    expect(await screen.findByText("You can apply again")).toBeTruthy();
    expect(screen.getByText("Paid. Your plan now runs until 11 Jan 2028.")).toBeTruthy();
    expect(screen.getByText("₹80.69")).toBeTruthy();
    mockGet.mockImplementation(async (url: string) =>
      url === "/v1/me/payments"
        ? { items: [{ payment_id: "p9", refund_id: null, kind: "subscription" }] }
        : { payment_id: "p9", reference: "o1" },
    );
    await fireEvent.press(screen.getByRole("button", { name: "See the receipt" }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/money/p9"));
    await fireEvent.press(screen.getByRole("button", { name: "Back to Stage crew" }));
    expect(mockBack).toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "See my plan" }));
    expect(screen.getAllByRole("radio")).toHaveLength(3);
  });

  it("waits for the bank without offering to pay again, then asks to check again", async () => {
    jest.useFakeTimers();
    try {
      mockPost.mockResolvedValue(ORDER);
      mockGet.mockResolvedValue(ORDER);
      await render(<PlanScreen />);
      await fireEvent.press(screen.getByRole("button", { name: "Pay ₹529 for 1 year" }));
      expect(await screen.findByText("Confirming your payment")).toBeTruthy();
      expect(screen.getByText(/You won't pay twice/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: /^Pay/ })).toBeNull();
      await act(async () => jest.advanceTimersByTimeAsync(32_000));
      expect(screen.getByText(/your days are added by themselves/)).toBeTruthy();
      expect(screen.getByRole("button", { name: "Get help" })).toBeTruthy();
      mockGet.mockResolvedValue(PAID);
      await fireEvent.press(screen.getByRole("button", { name: "Check again" }));
      expect(await screen.findByText("Your plan is active")).toBeTruthy();
      expect(mockPost).toHaveBeenCalledTimes(1); // one order, however long the bank takes
    } finally {
      jest.useRealTimers();
    }
  });

  it("not finished at the bank: its own page, and trying again keeps the same order", async () => {
    mockPost.mockResolvedValue(ORDER);
    mockCheckout.mockImplementation(async () => {
      throw new CheckoutNotFinished();
    });
    await render(<PlanScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Pay ₹529 for 1 year" }));
    expect(await screen.findByText("Payment not finished")).toBeTruthy();
    expect(screen.getByText(/If money left your account/)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("Payment not finished");
    const keys = mockPost.mock.calls.map((c) => c[1].idempotencyKey);
    expect(keys[1]).toBe(keys[0]);
    mockGet.mockResolvedValue(PAID);
    await fireEvent.press(screen.getByRole("button", { name: "I paid, check it" }));
    expect(await screen.findByText("Your plan is active")).toBeTruthy();
  });

  it("money that had to go back: says so, and trying again is a new order", async () => {
    mockPost.mockResolvedValue(ORDER);
    mockGet.mockResolvedValue({ ...ORDER, status: "failed" });
    await render(<PlanScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Pay ₹529 for 1 year" }));
    expect(await screen.findByText(/it goes back to you by itself/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "I paid, check it" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Back to the plans" }));
    await fireEvent.press(screen.getByRole("button", { name: "Pay ₹529 for 1 year" }));
    const keys = mockPost.mock.calls.map((c) => c[1].idempotencyKey);
    expect(new Set(keys).size).toBe(2);
  });

  it("says that a payment from an earlier visit is waiting, and adds the days when it arrived", async () => {
    mockPlan = { ...PLAN, pending_order_id: "o1" };
    mockGet.mockResolvedValue(ORDER);
    await render(<PlanScreen />);
    expect(screen.getByText("A payment isn't confirmed yet")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Pay/ })).toBeEnabled(); // maybe they never paid
    await fireEvent.press(screen.getByRole("button", { name: "Check this payment" }));
    expect(mockGet).toHaveBeenCalledWith("/v1/plan/orders/{order_id}", { path: { order_id: "o1" } });
    expect(await screen.findByText("Still not confirmed. Try again in a few minutes.")).toBeTruthy();
    mockGet.mockResolvedValue(PAID);
    await fireEvent.press(screen.getByRole("button", { name: "Check this payment" }));
    expect(await screen.findByText("Your plan is active")).toBeTruthy();
    expect(mockPost).not.toHaveBeenCalled();
  });

  it("shows nothing waiting without such a payment, and links the refund rules", async () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    await render(<PlanScreen />);
    expect(screen.queryByText("A payment isn't confirmed yet")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Refund rules" }));
    expect(open).toHaveBeenCalledWith("https://gigssy.com/refunds");
    open.mockRestore();
  });

  it("hides auto-pay while the server doesn't offer it", async () => {
    await render(<PlanScreen />);
    expect(screen.queryByText("Auto-pay")).toBeNull();
    expect(screen.queryByText("Turn on auto-pay")).toBeNull();
  });

  it("turns on auto-pay and opens the bank's approval page", async () => {
    mockPlan = { ...PLAN, autopay_available: true };
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    mockPost.mockResolvedValue({ ...PLAN, autopay_status: "pending", autopay_url: "https://rzp.io/i/abc" });
    await render(<PlanScreen />);
    await fireEvent.press(screen.getByText("Turn on auto-pay"));
    expect(mockPost).toHaveBeenCalledWith("/v1/plan/autopay", {});
    expect(open).toHaveBeenCalledWith("https://rzp.io/i/abc");
    open.mockRestore();
  });

  it("with auto-pay on: shows the next charge and can turn it off", async () => {
    mockPlan = { ...PLAN, can_pay_now: false, autopay_status: "active", autopay_amount_paise: 5900, autopay_next_charge_at: "2027-01-11T10:00:00Z" };
    mockDelete.mockResolvedValue({ ...PLAN, autopay_status: "cancelled" });
    await render(<PlanScreen />);
    expect(screen.getByText("Next charge: ₹59 on 11 Jan 2027.")).toBeTruthy();
    expect(screen.queryByRole("radio")).toBeNull(); // it renews by itself: nothing to pay
    await fireEvent.press(screen.getByText("Turn off auto-pay"));
    expect(mockDelete).toHaveBeenCalledWith("/v1/plan/autopay", {});
  });
});
