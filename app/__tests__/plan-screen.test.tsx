import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { Linking } from "react-native";
import PlanScreen from "../app/plan";
import { ApiError } from "../src/api/errors";
import { autopayLine, needsPlan, planErrorMessage, planIsOn, priceLine, statusLine } from "../src/lib/plan";

const mockPost = jest.fn();
const mockGet = jest.fn();
const mockDelete = jest.fn();
const mockSetData = jest.fn();
let mockPlan: Record<string, unknown>;

jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }) }));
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
  queryKeys: { plan: ["me", "plan"] },
  usePlan: () => ({ isPending: false, isError: false, data: mockPlan }),
}));

const PLAN = {
  unlock_model: "plan",
  active: true,
  access_until: "2027-01-11T10:00:00Z",
  days_left: 30,
  in_free_period: true,
  base_paise: 4900,
  gst_paise: 882,
  total_paise: 5782,
  gst_bps: 1800,
  period_days: 30,
  welcome_days: 30,
  referral_days: 30,
  can_pay_now: false,
  pay_opens_at: "2027-01-06T10:00:00Z",
  autopay_status: "none",
  autopay_url: null,
  autopay_amount_paise: null,
  autopay_next_charge_at: null,
  pending_order_id: null,
};

beforeEach(() => {
  mockPost.mockReset();
  mockGet.mockReset();
  mockDelete.mockReset();
  mockSetData.mockReset();
  mockPlan = { ...PLAN };
});

describe("plan helpers", () => {
  it("words the price with GST on top", () => {
    expect(priceLine(PLAN)).toBe("₹49 + ₹8.82 GST = ₹57.82 for 30 days");
  });

  it("says free / active / ended", () => {
    expect(statusLine(PLAN)).toBe("Free until 11 Jan 2027");
    expect(statusLine({ ...PLAN, in_free_period: false })).toBe("Active until 11 Jan 2027");
    expect(statusLine({ ...PLAN, active: false })).toBe("Your plan ended on 11 Jan 2027");
  });

  it("books auto-pay's first charge for when the current days end", () => {
    expect(autopayLine(PLAN)).toMatch(/The first charge is on 11 Jan 2027/);
    expect(autopayLine({ ...PLAN, autopay_status: "active", autopay_amount_paise: 5782, autopay_next_charge_at: "2027-01-11T10:00:00Z" })).toBe(
      "Next charge: ₹57.82 on 11 Jan 2027.",
    );
  });

  it("knows the plan model and explains each refusal", () => {
    expect(planIsOn({ unlock_model: "plan" } as never)).toBe(true);
    expect(planIsOn({ unlock_model: "per_unlock" } as never)).toBe(false);
    expect(planIsOn(null)).toBe(false); // an older server: fee per unlock
    expect(planErrorMessage(new ApiError(409, "RENEW_TOO_EARLY", "x"))).toMatch(/last 5 days/);
    expect(planErrorMessage(new ApiError(503, "AUTOPAY_UNAVAILABLE", "x"))).toMatch(/isn't available/);
    expect(planErrorMessage(new Error("boom"))).toBe("");
    expect(needsPlan(new ApiError(402, "PLAN_REQUIRED", "x"))).toBe(true);
  });
});

describe("My plan screen", () => {
  it("during free days: no pay button, says nothing is charged", async () => {
    await render(<PlanScreen />);
    expect(screen.getByText("Free until 11 Jan 2027")).toBeTruthy();
    expect(screen.getByText("₹49 + ₹8.82 GST = ₹57.82 for 30 days")).toBeTruthy();
    expect(screen.getByText("You won't be asked to pay during your free days.")).toBeTruthy();
    expect(screen.getByText(/You can renew from 6 Jan 2027/)).toBeTruthy();
    expect(screen.queryByText(/^Pay /)).toBeNull();
  });

  it("when paying is open, pays through the server's order (checkout not on yet: honest refusal)", async () => {
    mockPlan = { ...PLAN, in_free_period: false, can_pay_now: true, pay_opens_at: null };
    mockPost.mockResolvedValue({ order_id: "o1", gateway: "razorpay", gateway_order_id: "order_1", amount_paise: 5782, currency: "INR", status: "created" });
    await render(<PlanScreen />);
    await fireEvent.press(screen.getByText("Pay ₹57.82 for 30 days"));
    expect(mockPost).toHaveBeenCalledWith("/v1/plan/orders", expect.objectContaining({ idempotencyKey: expect.any(String) }));
    expect(await screen.findByText(/Online payment isn't switched on yet/)).toBeTruthy();
    expect(mockGet).not.toHaveBeenCalled(); // no polling for a payment that never started
  });

  it("turns on auto-pay and opens the bank's approval page", async () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    mockPost.mockResolvedValue({ ...PLAN, autopay_status: "pending", autopay_url: "https://rzp.io/i/abc" });
    await render(<PlanScreen />);
    await fireEvent.press(screen.getByText("Turn on auto-pay"));
    expect(mockPost).toHaveBeenCalledWith("/v1/plan/autopay", {});
    expect(open).toHaveBeenCalledWith("https://rzp.io/i/abc");
    open.mockRestore();
  });

  it("with auto-pay on: shows the next charge and can turn it off", async () => {
    mockPlan = { ...PLAN, autopay_status: "active", autopay_amount_paise: 5782, autopay_next_charge_at: "2027-01-11T10:00:00Z" };
    mockDelete.mockResolvedValue({ ...PLAN, autopay_status: "cancelled" });
    await render(<PlanScreen />);
    expect(screen.getByText("Next charge: ₹57.82 on 11 Jan 2027.")).toBeTruthy();
    await fireEvent.press(screen.getByText("Turn off auto-pay"));
    expect(mockDelete).toHaveBeenCalledWith("/v1/plan/autopay", {});
  });

  it("says so when the admin has the fee-per-unlock model on", async () => {
    mockPlan = { ...PLAN, unlock_model: "per_unlock" };
    await render(<PlanScreen />);
    expect(screen.getByText(/there is no plan to buy/)).toBeTruthy();
  });
});
