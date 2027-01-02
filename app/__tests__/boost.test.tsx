import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import BoostScreen from "../app/boost/[jobId]";
import { ApiError } from "../src/api/errors";
import { CheckoutNotFinished, CheckoutUnavailable } from "../src/payments/checkout";
import { type BoostOption, activeBoosts, boostErrorMessage, formatUntil, optionView } from "../src/lib/boost";

const mockPost = jest.fn();
const mockGet = jest.fn();
const mockInvalidate = jest.fn();
let mockOptions: Record<string, unknown>;

const mockPush = jest.fn();
const mockDismissTo = jest.fn();
const mockCheckout = jest.fn();
jest.mock("../src/payments/checkout", () => {
  const real = jest.requireActual("../src/payments/checkout");
  return { ...real, openCheckout: (o: unknown) => (mockCheckout.getMockImplementation() ? mockCheckout(o) : real.openCheckout(o)) };
});
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, dismissTo: mockDismissTo }),
  useLocalSearchParams: () => ({ jobId: "job-1" }),
}));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: mockInvalidate }) }));
jest.mock("../src/api/instance", () => ({
  api: { post: (...a: unknown[]) => mockPost(...a), get: (...a: unknown[]) => mockGet(...a) },
}));
jest.mock("../src/api/queries", () => ({
  queryKeys: {
    job: (id: string) => ["job", id],
    boostOptions: (id: string) => ["job", id, "boost-options"],
    feedAll: ["feed"],
  },
  useJob: () => ({ isPending: false, data: { job_id: "job-1", title: "Registration desk", category: "event_staff", starts_at: "2030-01-01T10:00:00Z", interested: 0 } }),
  useBoostOptions: () => mockOptions,
  useMeta: () => ({ data: { legal: { terms_url: "https://gigssy.com/terms" } } }),
}));

const opt = (over: Partial<BoostOption> = {}): BoostOption => ({
  tier: "urgent",
  price_paise: 4900,
  available: true,
  reason: null,
  active_until: null,
  pending_order_id: null,
  ...over,
});

const loaded = (options: BoostOption[]) => ({ isPending: false, isError: false, data: { job_id: "job-1", options } });
const apiError = (status: number, code: string) => new ApiError(status, code, code);
const NOW = new Date("2026-12-09T10:00:00Z"); // 15:30 IST

beforeEach(() => {
  mockPost.mockReset();
  mockGet.mockReset();
  mockInvalidate.mockReset();
  mockPush.mockReset();
  mockDismissTo.mockReset();
  mockCheckout.mockReset();
});

describe("boost helpers", () => {
  it("offers a buy button with the server's price", () => {
    expect(optionView(opt(), NOW)).toEqual({ kind: "buy", price: "₹49", button: "Boost for ₹49" });
  });

  it("resumes an unpaid order instead of starting a second one", () => {
    const v = optionView(opt({ reason: "pending", pending_order_id: "o1" }), NOW);
    expect(v.kind).toBe("resume");
    expect(v).toMatchObject({ button: "Finish paying ₹49" });
  });

  it("shows when a running boost ends, in IST", () => {
    const v = optionView(opt({ available: false, reason: "active", active_until: "2026-12-09T13:00:00Z" }), NOW);
    expect(v).toEqual({ kind: "active", note: "Running until 18:30." });
    expect(formatUntil("2026-12-10T13:00:00Z", NOW)).toBe("10 Dec, 18:30");
  });

  it("explains each reason a boost can't be bought", () => {
    const why = (reason: string) => optionView(opt({ available: false, reason }), NOW);
    expect(why("starts_too_late")).toEqual({ kind: "blocked", note: "URGENT is for gigs that start within 24 hours." });
    expect(why("not_open")).toMatchObject({ note: "Only open gigs can be boosted." });
    expect(why("no_price")).toMatchObject({ note: /isn't priced/ });
    expect(why("something_new")).toMatchObject({ kind: "blocked", note: /isn't available/ });
    // available but no price: never show "Boost for "
    expect(optionView(opt({ price_paise: null }), NOW).kind).toBe("blocked");
  });

  it("lists only running boosts for the gig page badge", () => {
    const list = [opt(), opt({ tier: "wide", available: false, reason: "active", active_until: "2026-12-09T13:00:00Z" })];
    expect(activeBoosts(list)).toEqual([{ tier: "wide", until: "2026-12-09T13:00:00Z" }]);
    expect(activeBoosts(undefined)).toEqual([]);
  });

  it("words each refusal; ALREADY_BOOSTED counts as success", () => {
    expect(boostErrorMessage(new CheckoutUnavailable())).toMatch(/isn't switched on yet/);
    expect(boostErrorMessage(apiError(409, "ALREADY_BOOSTED"))).toBeNull();
    expect(boostErrorMessage(apiError(409, "BOOST_NOT_ALLOWED"))).toMatch(/refreshed/);
    expect(boostErrorMessage(apiError(409, "PRICE_NOT_SET"))).toMatch(/Nothing was charged/);
    expect(boostErrorMessage(new Error("boom"))).toBe("");
  });
});

describe("Boost screen", () => {
  it("shows both tiers with prices and the reason one can't be bought", async () => {
    mockOptions = loaded([
      opt({ available: false, reason: "starts_too_late" }),
      opt({ tier: "wide", price_paise: 2900 }),
    ]);
    await render(<BoostScreen />);
    expect(screen.getByText("URGENT tag")).toBeTruthy();
    expect(screen.getByText("URGENT is for gigs that start within 24 hours.")).toBeTruthy();
    expect(screen.queryByText("Boost for ₹49")).toBeNull();
    expect(screen.getByText("Boost for ₹29")).toBeTruthy();
  });

  it("one button pays for the chosen boost, and nothing is chosen for you after paying", async () => {
    mockOptions = loaded([opt(), opt({ tier: "wide", price_paise: 2900 })]);
    mockPost.mockResolvedValue({ order_id: "o1", tier: "wide", gateway_order_id: "o1", active: true });
    await render(<BoostScreen />);
    expect(screen.getByText(/No applicants yet/)).toBeTruthy();
    expect(screen.getByRole("radio", { name: /URGENT tag/ })).toBeChecked();
    expect(screen.getByRole("button", { name: "Boost for ₹49" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("radio", { name: /Wider reach/ }));
    await fireEvent.press(screen.getByRole("button", { name: "Boost for ₹29" }));
    expect(mockPost).toHaveBeenCalledWith("/v1/boosts", expect.objectContaining({ body: { job_id: "job-1", tier: "wide" } }));
    expect(await screen.findByText("Boost on")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Boost for/ })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Back to my gig" }));
    expect(mockDismissTo).toHaveBeenCalledWith("/jobs/job-1");
    // the other boost can still be bought, but it is never chosen for them
    await fireEvent.press(screen.getByRole("button", { name: "See the boosts" }));
    expect(screen.getByRole("button", { name: "Choose a boost" })).toBeDisabled();
    await fireEvent.press(screen.getByRole("radio", { name: /URGENT tag/ }));
    expect(screen.getByRole("button", { name: "Boost for ₹49" })).toBeTruthy();
  });

  const ORDER = { order_id: "o1", job_id: "job-1", tier: "urgent", gateway: "cashfree", gateway_order_id: "g1", amount_paise: 4900, active: false, status: "created" };

  it("opens the receipt of this payment, and the list of fees when it isn't sure", async () => {
    mockOptions = loaded([opt()]);
    mockPost.mockResolvedValue({ ...ORDER, active: true, status: "paid" });
    let reference = "g1";
    mockGet.mockImplementation(async (url: string) =>
      url === "/v1/me/payments"
        ? { items: [{ payment_id: "r", refund_id: "x", kind: "boost" }, { payment_id: "p1", refund_id: null, kind: "boost" }] }
        : { reference },
    );
    await render(<BoostScreen />);
    await fireEvent.press(screen.getByText("Boost for ₹49"));
    await fireEvent.press(await screen.findByRole("button", { name: "See the receipt" }));
    await waitFor(() => expect(mockPush).toHaveBeenLastCalledWith("/money/p1"));
    reference = "another payment";
    await fireEvent.press(screen.getByRole("button", { name: "See the receipt" }));
    await waitFor(() => expect(mockPush).toHaveBeenLastCalledWith("/money?tab=fees"));
    mockGet.mockRejectedValue(apiError(0, "NETWORK_ERROR"));
    await fireEvent.press(screen.getByRole("button", { name: "See the receipt" }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledTimes(3));
    expect(mockPush).toHaveBeenLastCalledWith("/money?tab=fees");
  });

  it("slow bank: checks again and offers help, and never a second payment", async () => {
    jest.useFakeTimers();
    try {
      mockOptions = loaded([opt(), opt({ tier: "wide", price_paise: 2900 })]);
      mockPost.mockResolvedValue(ORDER);
      mockCheckout.mockImplementation(async () => undefined);
      mockGet.mockResolvedValue(ORDER);
      await render(<BoostScreen />);
      await fireEvent.press(screen.getByText("Boost for ₹49"));
      await act(async () => jest.advanceTimersByTimeAsync(32_000));
      expect(screen.getByText("Payment pending")).toBeTruthy();
      expect(screen.queryByText(/^Boost for/)).toBeNull();
      await fireEvent.press(screen.getByRole("button", { name: "Get help" }));
      expect(mockPush).toHaveBeenCalledWith("/help/account?kind=payment");
      mockGet.mockResolvedValue({ ...ORDER, active: true, status: "paid" });
      await fireEvent.press(screen.getByRole("button", { name: "Check again" }));
      expect(await screen.findByText("Boost on")).toBeTruthy();
      expect(mockPost).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it("the gig closed while paying: says the money comes back, and a new try is a new order", async () => {
    mockOptions = loaded([opt()]);
    mockPost.mockResolvedValue(ORDER);
    mockCheckout.mockImplementation(async () => undefined);
    mockGet.mockResolvedValue({ ...ORDER, status: "refunded" });
    await render(<BoostScreen />);
    await fireEvent.press(screen.getByText("Boost for ₹49"));
    expect(await screen.findByText(/the money goes back to you by itself/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "I paid, check it" })).toBeNull(); // it is over
    await fireEvent.press(screen.getByRole("button", { name: "See the boosts" }));
    await fireEvent.press(screen.getByText("Boost for ₹49"));
    const keys = mockPost.mock.calls.map((c) => (c[1] as { idempotencyKey: string }).idempotencyKey);
    expect(new Set(keys).size).toBe(2);
  });

  it("not finished at the bank: its own page, where trying again keeps the same order", async () => {
    mockOptions = loaded([opt()]);
    mockPost.mockResolvedValue(ORDER);
    mockCheckout.mockImplementation(async () => {
      throw new CheckoutNotFinished();
    });
    await render(<BoostScreen />);
    await fireEvent.press(screen.getByText("Boost for ₹49"));
    expect(await screen.findByText("Payment not finished")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("Payment not finished");
    const keys = mockPost.mock.calls.map((c) => (c[1] as { idempotencyKey: string }).idempotencyKey);
    expect(keys[1]).toBe(keys[0]);
    // their UPI app finished it after the page was closed
    mockGet.mockResolvedValue({ ...ORDER, active: true, status: "paid" });
    await fireEvent.press(screen.getByRole("button", { name: "I paid, check it" }));
    expect(await screen.findByText("Boost on")).toBeTruthy();
  });

  it("shows that the payment page is opening", async () => {
    mockOptions = loaded([opt()]);
    mockPost.mockResolvedValue(ORDER);
    mockCheckout.mockImplementation(() => new Promise(() => undefined));
    await render(<BoostScreen />);
    await fireEvent.press(screen.getByText("Boost for ₹49"));
    expect(await screen.findByText("Opening the payment page")).toBeTruthy();
    expect(screen.getByText("Boost")).toBeTruthy();
    expect(screen.queryByText("Plan price")).toBeNull();
    expect(screen.queryByText(/^Boost for/)).toBeNull();
  });

  it("says that GST is in the price, and links the refund rules", async () => {
    mockOptions = loaded([opt()]);
    await render(<BoostScreen />);
    expect(screen.getByText("GST included in the price")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Refund rules" })).toBeTruthy();
  });

  it("refuses honestly while checkout isn't available, and charges nothing", async () => {
    mockOptions = loaded([opt()]);
    mockPost.mockResolvedValue({ order_id: "o1", job_id: "job-1", tier: "urgent", amount_paise: 4900, active: false, status: "created" });
    await render(<BoostScreen />);
    await fireEvent.press(screen.getByText("Boost for ₹49"));
    expect(mockPost).toHaveBeenCalledWith(
      "/v1/boosts",
      expect.objectContaining({ body: { job_id: "job-1", tier: "urgent" }, idempotencyKey: expect.any(String) }),
    );
    expect(await screen.findByText(/Online payment isn't switched on yet/)).toBeTruthy();
    expect(mockGet).not.toHaveBeenCalled(); // no polling for a payment that never started
  });

  it("a retry reuses the same idempotency key (one order, never two)", async () => {
    mockOptions = loaded([opt()]);
    mockPost.mockRejectedValue(apiError(503, "PAYMENT_UNAVAILABLE"));
    await render(<BoostScreen />);
    await fireEvent.press(screen.getByText("Boost for ₹49"));
    await screen.findByText(/Payments are busy/);
    await fireEvent.press(screen.getByText("Boost for ₹49"));
    const keys = mockPost.mock.calls.map((c) => (c[1] as { idempotencyKey: string }).idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });

  it("treats ALREADY_BOOSTED as on, and refreshes the choices", async () => {
    mockOptions = loaded([opt()]);
    mockPost.mockRejectedValue(apiError(409, "ALREADY_BOOSTED"));
    await render(<BoostScreen />);
    await fireEvent.press(screen.getByText("Boost for ₹49"));
    expect(await screen.findByText("Boost on")).toBeTruthy();
    expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ["job", "job-1", "boost-options"] });
  });

  it("shows a running boost without a buy button", async () => {
    mockOptions = loaded([opt({ available: false, reason: "active", active_until: "2030-01-01T13:00:00Z" })]);
    await render(<BoostScreen />);
    expect(screen.getByText("Running")).toBeTruthy();
    expect(screen.queryByText(/Boost for/)).toBeNull();
  });

  it("shows an error with retry, not prices, when the options can't load", async () => {
    const refetch = jest.fn();
    mockOptions = { isPending: false, isError: true, data: undefined, error: apiError(0, "NETWORK_ERROR"), refetch, isFetching: false };
    await render(<BoostScreen />);
    expect(screen.queryByText(/Boost for/)).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalled();
  });
});
