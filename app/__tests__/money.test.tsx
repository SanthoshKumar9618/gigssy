/** Redesign 6.6: the Money page, a payment's page, and the text that is shared. */
import React from "react";
import { Alert, Share } from "react-native";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import MoneyScreen from "../app/money/index";
import PaymentScreen from "../app/money/[paymentId]";
import { monthLabel, paymentHeadline, receiptText, shiftMonth, thisMonth } from "../src/lib/money";

let mockHasPrint = true;
const mockPrint = jest.fn();
jest.mock("expo", () => ({ ...jest.requireActual("expo"), requireOptionalNativeModule: () => (mockHasPrint ? {} : null) }));
jest.mock("expo-print", () => ({ printAsync: (...a: unknown[]) => mockPrint(...a) }));
const mockRouter = { push: jest.fn() };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter, useLocalSearchParams: () => mockParams }));
let mockParams: Record<string, string> = { paymentId: "p1" };
const mockApi = { put: jest.fn(), delete: jest.fn() };
jest.mock("../src/api/instance", () => ({
  api: { put: (...a: unknown[]) => mockApi.put(...a), delete: (...a: unknown[]) => mockApi.delete(...a) },
}));
let mockMode = "freelancer";
jest.mock("../src/state/RoleContext", () => ({ useRoleMode: () => ({ mode: mockMode }) }));
let mockEarned: (month: string) => unknown;
let mockPaid: (month: string) => unknown;
let mockPayment: unknown;
jest.mock("../src/api/queries", () => ({
  queryKeys: { earnings: ["me", "earnings"], payments: ["me", "payments"] },
  useEarnings: (m: string) => mockEarned(m),
  useMyPayments: (m: string) => mockPaid(m),
  useMyPayment: () => mockPayment,
}));

const ok = (data: unknown) => ({ isPending: false, isError: false, isFetching: false, isRefetching: false, data, refetch: jest.fn() });
const failed = () => ({ ...ok(undefined), isError: true, error: new Error("No internet") });
const NOW = thisMonth();
const BEFORE = shiftMonth(NOW, -1);
const GIG = {
  application_id: "a1",
  job_id: "j1",
  title: "Stage crew",
  category: "event_staff",
  client_name: "Priya",
  pay_paise: 120_000,
  completed_at: "2026-12-10T10:00:00Z",
  received_at: null,
};
const GOT = { ...GIG, application_id: "a2", job_id: "j2", title: "Lunch delivery", pay_paise: 45_000, received_at: "2026-12-11T10:00:00Z" };
const EARNED = {
  month: NOW,
  first_month: BEFORE,
  items: [GIG, GOT],
  earned_paise: 165_000,
  received_paise: 45_000,
  to_collect_paise: 120_000,
  to_collect_before_paise: 30_000,
};
const FEE = { payment_id: "p1", refund_id: null, kind: "unlock", gig_title: "Packing help", amount_paise: 2900, at: "2026-12-10T07:42:00Z", status: "paid", reason: null };
const BACK = { ...FEE, refund_id: "r1", at: "2026-12-11T05:10:00Z", status: "on_the_way", reason: "client_cancelled" };
const PAID = { month: NOW, first_month: NOW, items: [BACK, FEE], fees_paise: 0 };
const PAYMENT = {
  payment_id: "p1",
  kind: "unlock",
  job_id: "j9",
  gig_title: "Packing help",
  amount_paise: 2900,
  tax_paise: null,
  gstin: null,
  paid_at: "2026-12-10T07:42:00Z",
  reference: "order_Q1X30",
  refunds: [
    { refund_id: "r1", amount_paise: 2900, reason: "client_cancelled", status: "refunded" as const, decided_at: "2026-12-11T05:00:00Z", refunded_at: "2026-12-11T05:10:00Z" },
  ],
};

let invalidated: unknown[];
async function page(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  invalidated = [];
  jest.spyOn(client, "invalidateQueries").mockImplementation(async (f) => void invalidated.push(f?.queryKey));
  await render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  jest.restoreAllMocks();
  mockRouter.push.mockReset();
  mockApi.put.mockReset().mockResolvedValue(undefined);
  mockApi.delete.mockReset().mockResolvedValue(undefined);
  mockMode = "freelancer";
  mockEarned = () => ok(EARNED);
  mockPaid = () => ok(PAID);
  mockPayment = ok(PAYMENT);
});

it("opens at the fees when it is asked to, also for a worker", async () => {
  mockParams = { tab: "fees" };
  await page(<MoneyScreen />);
  mockParams = { paymentId: "p1" };
  expect(screen.getByText("Paid to Gigssy this month, without what was refunded")).toBeOnTheScreen();
});

describe("Earnings", () => {
  it("shows the month's sums, and ticks and unticks a gig's pay", async () => {
    await page(<MoneyScreen />);
    expect(screen.getByText("₹1650")).toBeOnTheScreen();
    expect(screen.getByLabelText("₹450 received")).toBeOnTheScreen();
    expect(screen.getByLabelText("₹1200 to collect")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "I got this money: Stage crew" }));
    await waitFor(() => expect(invalidated).toEqual([["me", "earnings"]]));
    expect(mockApi.put).toHaveBeenCalledWith("/v1/me/earnings/{application_id}/received", { path: { application_id: "a1" } });
    await fireEvent.press(screen.getByRole("button", { name: "Not received yet: Lunch delivery" }));
    await waitFor(() => expect(mockApi.delete).toHaveBeenCalledWith("/v1/me/earnings/{application_id}/received", { path: { application_id: "a2" } }));
    await fireEvent.press(screen.getByRole("button", { name: /^Stage crew, ₹1200, To collect/ }));
    expect(mockRouter.push).toHaveBeenCalledWith("/jobs/j1");
  });

  it("says why when the tick can't be saved", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    mockApi.put.mockRejectedValue(new Error("offline"));
    await page(<MoneyScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "I got this money: Stage crew" }));
    await waitFor(() => expect(alert).toHaveBeenCalledWith("Couldn't save it", expect.any(String)));
  });

  it("goes back only as far as the first month, and never past this one", async () => {
    const asked: string[] = [];
    mockEarned = (m) => {
      asked.push(m);
      return ok({ ...EARNED, month: m, to_collect_before_paise: m === NOW ? 30_000 : 0 });
    };
    await page(<MoneyScreen />);
    expect(screen.getByRole("button", { name: "Month after" })).toBeDisabled();
    expect(screen.getByText("₹300 from earlier months is still to collect")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "See the month before" }));
    expect(asked[asked.length - 1]).toBe(BEFORE);
    expect(screen.getByText(monthLabel(BEFORE))).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Month before" })).toBeDisabled();
    await fireEvent.press(screen.getByRole("button", { name: "Month after" }));
    expect(asked[asked.length - 1]).toBe(NOW);
  });

  it("shows a dash, not ₹0, for fees that didn't load, and offers no half statement", async () => {
    mockPaid = failed;
    await page(<MoneyScreen />);
    expect(screen.getByLabelText("– fees paid")).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Share this month" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Fees and refunds" }));
    expect(screen.getByRole("button", { name: "Try again" })).toBeOnTheScreen();
  });

  it("says so when nothing was finished", async () => {
    mockEarned = () => ok({ ...EARNED, items: [], first_month: null, earned_paise: 0, to_collect_before_paise: 0 });
    mockPaid = () => ok({ ...PAID, items: [], first_month: null });
    await page(<MoneyScreen />);
    expect(screen.getByText("No finished gigs in this month")).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Share this month" })).toBeNull();
  });
});

describe("Fees and refunds", () => {
  it("opens first for a client, and each line opens its payment", async () => {
    mockMode = "client";
    await page(<MoneyScreen />);
    expect(screen.getByRole("button", { name: /^Unlock fee · Packing help, −₹29, Paid/ })).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: /^Refund: Unlock fee · Packing help, \+₹29, On the way, .*The client cancelled$/ }));
    expect(mockRouter.push).toHaveBeenCalledWith("/money/p1");
  });

  it("shares the month as text, and says it is not a tax invoice", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction", activityType: undefined });
    await page(<MoneyScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Share this month" }));
    const text = (share.mock.calls[0]![0] as { message: string }).message;
    expect(text).toContain("Stage crew · Priya · ₹1200 · To collect");
    expect(text).toContain("Refund: Unlock fee · Packing help · +₹29 · On the way");
    expect(text).toContain("Not a tax invoice");
  });
});

describe("A payment", () => {
  it("shows the refund, its reason and the way to help", async () => {
    await page(<PaymentScreen />);
    expect(screen.getByText("+₹29")).toBeOnTheScreen();
    expect(screen.getByLabelText("Why: The client cancelled")).toBeOnTheScreen();
    expect(screen.getByLabelText("Reaches you: Usually in 5 to 7 working days")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Something wrong? Get help" }));
    expect(mockRouter.push).toHaveBeenCalledWith("/help/new?jobId=j9");
  });

  it("saves the receipt as a PDF, and hides that on a build that can't", async () => {
    mockPrint.mockResolvedValue(undefined);
    mockPayment = ok({ ...PAYMENT, gig_title: "<script>x</script> & co", refunds: [] });
    await page(<PaymentScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Save as PDF" }));
    await waitFor(() => expect(mockPrint).toHaveBeenCalledTimes(1));
    const { html } = mockPrint.mock.calls[0]![0] as { html: string };
    expect(html).toContain("₹29");
    expect(html).toContain("order_Q1X30");
    expect(html).toContain("&lt;script&gt;x&lt;/script&gt; &amp; co"); // a title is text, never code
    expect(html).not.toContain("<script>");
    await cleanup();
    mockHasPrint = false;
    await page(<PaymentScreen />);
    mockHasPrint = true;
    expect(screen.queryByRole("button", { name: "Save as PDF" })).toBeNull();
    expect(screen.getByRole("button", { name: "Share receipt" })).toBeOnTheScreen();
  });

  it("promises no date for a refund the bank refused", async () => {
    mockPayment = ok({ ...PAYMENT, refunds: [{ ...PAYMENT.refunds[0], status: "delayed", refunded_at: null }] });
    await page(<PaymentScreen />);
    expect(screen.getByText("Delayed")).toBeOnTheScreen();
    expect(screen.getByText(/Our team is on it/)).toBeOnTheScreen();
    expect(screen.queryByLabelText(/^Reaches you/)).toBeNull();
  });

  it("names a part refund, and a payment without one", () => {
    expect(paymentHeadline({ ...PAYMENT, refunds: [{ ...PAYMENT.refunds[0]!, amount_paise: 1000 }] })).toEqual({
      amount: "+₹10",
      title: "Part refund: Unlock fee",
      status: "refunded",
    });
    const plain = { ...PAYMENT, kind: "subscription", gig_title: null, tax_paise: 882, amount_paise: 5782, refunds: [] };
    expect(paymentHeadline(plain)).toEqual({ amount: "−₹57.82", title: "Gigssy plan", status: "paid" });
    expect(receiptText(plain)).toContain("GST in it: ₹8.82");
    expect(receiptText(plain)).not.toContain("Gig:");
  });
});

it("counts months across a new year, by the clock in India", () => {
  expect(shiftMonth("2026-12", 1)).toBe("2027-01");
  expect(shiftMonth("2027-01", -1)).toBe("2026-12");
  expect(thisMonth(new Date("2026-12-31T18:30:00Z"))).toBe("2027-01");
  expect(monthLabel("2026-12")).toBe("December 2026");
});
