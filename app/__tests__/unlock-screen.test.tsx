import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import UnlockScreen from "../app/unlock/[applicationId]";
import { ApiError } from "../src/api/errors";
import { CheckoutUnavailable } from "../src/payments/checkout";
import { alreadyUnlocked, unlockErrorMessage, unlockPriceFor } from "../src/lib/unlock";

const mockPost = jest.fn();
const mockGet = jest.fn();
let mockJob: Record<string, unknown>;
let mockCredits = 0;
let mockPlanMeta: Record<string, unknown> | null = null; // null: fee per unlock (an older server)
let mockPlan: Record<string, unknown> | undefined;
const mockPush = jest.fn();

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn() }),
  useLocalSearchParams: () => ({ applicationId: "app-1", jobId: "job-1" }),
}));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: jest.fn() }) }));
jest.mock("../src/api/instance", () => ({
  api: { post: (...a: unknown[]) => mockPost(...a), get: (...a: unknown[]) => mockGet(...a) },
}));
jest.mock("../src/components/PosterAvatar", () => ({ PosterAvatar: () => null }));
jest.mock("../src/components/LocationBlock", () => {
  const { Text } = jest.requireActual("react-native");
  return { LocationBlock: ({ exactAddress }: { exactAddress?: string }) => <Text>{exactAddress}</Text> };
});
jest.mock("../src/api/queries", () => ({
  queryKeys: {
    myApplications: ["me", "applications"],
    job: (id: string) => ["job", id],
    referral: ["me", "referral"],
    plan: ["me", "plan"],
    meta: ["meta"],
  },
  useReferral: () => ({ data: { credits_available: mockCredits } }),
  usePlan: () => ({ data: mockPlan }),
  useJob: () => mockJob,
  useMeta: () => ({
    data: {
      categories: [{ code: "event_staff", name: "Event staff", requires_police_check: false, unlock_paise: 2900 }],
      plan: mockPlanMeta,
    },
  }),
}));

const job = (over: Record<string, unknown> = {}) => ({
  isPending: false,
  data: {
    job_id: "job-1",
    title: "Registration desk",
    category: "event_staff",
    area_label: "Indiranagar",
    client_id: "client-1",
    client_name: "Rohan S",
    client_verified: true,
    client_rating: 4.5,
    my_application_status: "accepted",
    address_revealed: false,
    address: null,
    lat: null,
    lng: null,
    ...over,
  },
});

const apiError = (status: number, code: string) =>
  new ApiError(status, code, code);

beforeEach(() => {
  mockPost.mockReset();
  mockGet.mockReset();
  mockCredits = 0;
  mockPlanMeta = null;
  mockPlan = undefined;
  mockPush.mockReset();
});

describe("unlock helpers", () => {
  it("prices the unlock from the category before an order exists", () => {
    expect(unlockPriceFor([{ code: "event_staff", unlock_paise: 2900 }], "event_staff")).toBe(2900);
    expect(unlockPriceFor([{ code: "event_staff", unlock_paise: 2900 }], "delivery")).toBeNull();
    expect(unlockPriceFor(undefined, "event_staff")).toBeNull();
  });

  it("explains each refusal; 'already unlocked' counts as success", () => {
    expect(unlockErrorMessage(new CheckoutUnavailable())).toMatch(/Razorpay/);
    expect(unlockErrorMessage(apiError(409, "ALREADY_UNLOCKED"))).toBeNull();
    expect(unlockErrorMessage(apiError(503, "PAYMENT_UNAVAILABLE"))).toMatch(/busy/);
    expect(unlockErrorMessage(apiError(409, "NOT_ACCEPTED"))).toMatch(/accepts you/);
    expect(unlockErrorMessage(new Error("boom"))).toBe("");
  });

  it("knows when the contact is already open", () => {
    expect(alreadyUnlocked({ my_application_status: "unlocked" })).toBe(true);
    expect(alreadyUnlocked({ my_application_status: "accepted", address_revealed: false })).toBe(false);
    expect(alreadyUnlocked(undefined)).toBe(false);
  });
});

describe("Unlock screen", () => {
  it("shows the price and what you get before paying", async () => {
    mockJob = job();
    await render(<UnlockScreen />);
    expect(screen.getByText("Pay ₹29 to unlock")).toBeTruthy();
    expect(screen.getByText("Exact address and map pin")).toBeTruthy();
    // U3: good news first, the refund promise apart, the fee on its own row.
    expect(screen.getByText("Rohan S accepted you")).toBeTruthy();
    expect(screen.getByText("Money back automatically if the client cancels")).toBeTruthy();
    expect(screen.getByText("One-time fee")).toBeTruthy();
  });

  it("refuses honestly while checkout isn't available, and charges nothing", async () => {
    mockJob = job();
    mockPost.mockResolvedValue({ order_id: "o1", amount_paise: 2900, unlocked: false });
    await render(<UnlockScreen />);
    await fireEvent.press(screen.getByText("Pay ₹29 to unlock"));
    expect(mockPost).toHaveBeenCalledWith("/v1/unlocks", expect.objectContaining({ body: { application_id: "app-1" } }));
    expect(await screen.findByText(/Online payment isn't switched on yet/)).toBeTruthy();
    expect(mockGet).not.toHaveBeenCalled(); // no polling for a payment that never started
  });

  it("goes straight to the contact card when the contact is already unlocked", async () => {
    mockJob = job({ my_application_status: "unlocked", address_revealed: true, address: "12, 100 Feet Road" });
    await render(<UnlockScreen />);
    expect(screen.getByText("Unlocked")).toBeTruthy();
    expect(screen.getByText("Rohan S")).toBeTruthy();
    expect(screen.getByText("12, 100 Feet Road")).toBeTruthy();
    expect(screen.getByText("Chat with the client")).toBeTruthy();
    expect(screen.queryByText(/Pay/)).toBeNull();
  });

  it("treats ALREADY_UNLOCKED from the server as unlocked", async () => {
    mockJob = job();
    mockPost.mockRejectedValue(apiError(409, "ALREADY_UNLOCKED"));
    await render(<UnlockScreen />);
    await fireEvent.press(screen.getByText("Pay ₹29 to unlock"));
    expect(await screen.findByText("Unlocked")).toBeTruthy();
  });
});

describe("free unlocks (F5.5)", () => {
  it("offers no free unlock when there are none", async () => {
    mockJob = job();
    await render(<UnlockScreen />);
    expect(screen.queryByText(/free unlock/)).toBeNull();
  });

  it("spends a free unlock without checkout and opens the contact", async () => {
    mockJob = job();
    mockCredits = 2;
    mockPost.mockResolvedValue({ order_id: "o9", gateway: "credit", status: "paid", unlocked: true });
    await render(<UnlockScreen />);
    await fireEvent.press(screen.getByText("Use a free unlock (2 left)"));
    expect(mockPost).toHaveBeenCalledWith(
      "/v1/unlocks/credit",
      expect.objectContaining({ body: { application_id: "app-1" } }),
    );
    expect(await screen.findByText("Unlocked")).toBeTruthy();
    expect(mockGet).not.toHaveBeenCalled(); // nothing to poll: no bank involved
  });

  it("says so when the credit is already gone", async () => {
    mockJob = job();
    mockCredits = 1;
    mockPost.mockRejectedValue(apiError(409, "NO_UNLOCK_CREDIT"));
    await render(<UnlockScreen />);
    await fireEvent.press(screen.getByText("Use a free unlock (1 left)"));
    expect(await screen.findByText("You have no free unlocks left.")).toBeTruthy();
  });
});

describe("unlock screen without the gig", () => {
  it("shows an error, not a Pay button, when the gig can't be loaded", async () => {
    const refetch = jest.fn();
    mockJob = { isPending: false, isError: true, data: undefined, error: apiError(0, "NETWORK_ERROR"), refetch } as never;
    await render(<UnlockScreen />);
    expect(screen.queryByText(/to unlock/)).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalled();
  });
});

describe("worker plan (12 Dec 2026)", () => {
  const PLAN_META = { unlock_model: "plan", base_paise: 4900, gst_paise: 882, total_paise: 5782, gst_bps: 1800, period_days: 30 };
  const plan = (over: Record<string, unknown> = {}) => ({
    ...PLAN_META,
    active: true,
    in_free_period: true,
    access_until: "2027-01-11T10:00:00Z",
    ...over,
  });

  it("shows the unlock as included and unlocks without any checkout", async () => {
    mockJob = job();
    mockPlanMeta = PLAN_META;
    mockPlan = plan();
    mockPost.mockResolvedValue({ order_id: "o5", gateway: "plan", amount_paise: 0, status: "paid", unlocked: true });
    await render(<UnlockScreen />);
    expect(screen.getByText("Included in your plan")).toBeTruthy();
    expect(screen.getByText(/Your plan is active until 11 Jan 2027/)).toBeTruthy();
    expect(screen.queryByText(/Pay/)).toBeNull();
    expect(screen.queryByText("Money back automatically if the client cancels")).toBeNull(); // no money
    await fireEvent.press(screen.getByText("Unlock contact"));
    expect(mockPost).toHaveBeenCalledWith("/v1/unlocks", expect.objectContaining({ body: { application_id: "app-1" } }));
    expect(await screen.findByText("Unlocked")).toBeTruthy();
    expect(mockGet).not.toHaveBeenCalled(); // nothing to poll: no bank involved
  });

  it("sends the worker to the plan when the server says the days ran out", async () => {
    mockJob = job();
    mockPlanMeta = PLAN_META;
    mockPost.mockRejectedValue(apiError(402, "PLAN_REQUIRED"));
    await render(<UnlockScreen />);
    await fireEvent.press(screen.getByText("Unlock contact"));
    expect(await screen.findByText(/Your plan days have ended/)).toBeTruthy();
    await fireEvent.press(screen.getByText("See my plan"));
    expect(mockPush).toHaveBeenCalledWith("/plan");
  });

  it("an ended plan shows the price with GST and no unlock button", async () => {
    mockJob = job();
    mockPlanMeta = PLAN_META;
    mockPlan = plan({ active: false });
    await render(<UnlockScreen />);
    expect(screen.getByText(/₹49 \+ ₹8.82 GST = ₹57.82 for 30 days/)).toBeTruthy();
    expect(screen.queryByText("Unlock contact")).toBeNull();
  });
});
