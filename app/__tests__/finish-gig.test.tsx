import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import RateGigScreen from "../app/rate/[jobId]";
import { ApiError } from "../src/api/errors";
import {
  canMarkDone,
  noShowState,
  rateeName,
  ratingErrorMessage,
  ratingProblem,
} from "../src/lib/finishGig";
import { inboxTarget } from "../src/lib/notifications";

const mockPost = jest.fn();
const mockReplace = jest.fn();
let mockJob: Record<string, unknown>;
let mockPending: string[];

jest.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ jobId: "j1" }),
  useRouter: () => ({ replace: mockReplace, push: jest.fn() }),
}));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("@tanstack/react-query", () => {
  const actual = jest.requireActual("@tanstack/react-query");
  return { ...actual, useQueryClient: () => ({ invalidateQueries: jest.fn() }) };
});
jest.mock("../src/api/instance", () => ({ api: { post: (...a: unknown[]) => mockPost(...a) } }));
jest.mock("../src/api/queries", () => ({
  queryKeys: { pendingRatings: (id: string) => ["job", id, "ratings", "pending"] },
  useJob: () => ({ isPending: false, isError: false, data: mockJob }),
  usePendingRatings: () => ({ isPending: false, isError: false, data: { ratee_ids: mockPending } }),
  useApplicants: () => ({ data: [{ freelancer_id: "w1", display_name: "Asha K" }] }),
  usePublicProfile: () => ({ data: undefined }),
}));

function withClient(ui: React.ReactElement) {
  const { QueryClient, QueryClientProvider } = jest.requireActual("@tanstack/react-query");
  // gcTime Infinity: no 5-minute clean-up timer left running, so Jest can exit.
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: Infinity } } });
  return <QueryClientProvider client={client}>{ui}</QueryClientProvider>;
}

beforeEach(() => {
  mockPost.mockReset();
  mockReplace.mockReset();
  mockJob = { job_id: "j1", title: "Shelf fitting", status: "completed", is_mine: true, client_id: "c1", client_name: "Ravi" };
  mockPending = ["w1"];
});

describe("finish a gig: rules shown in the app", () => {
  it("offers Mark done only once someone is on the gig", () => {
    expect(canMarkDone({ status: "filled", filled_slots: 1 })).toBe(true);
    expect(canMarkDone({ status: "in_progress", filled_slots: 1 })).toBe(true);
    expect(canMarkDone({ status: "open", filled_slots: 1 })).toBe(true);
    expect(canMarkDone({ status: "open", filled_slots: 0 })).toBe(false);
    expect(canMarkDone({ status: "completed", filled_slots: 1 })).toBe(false);
  });

  it("allows a no-show only for an accepted worker from start + 30 min", () => {
    const start = "2026-12-06T04:30:00Z"; // 10:00 IST
    const early = new Date("2026-12-06T04:59:00Z");
    const late = new Date("2026-12-06T05:00:00Z");
    expect(noShowState("accepted", "filled", start, early)).toEqual({ kind: "later", at: new Date("2026-12-06T05:00:00Z") });
    expect(noShowState("unlocked", "in_progress", start, late)).toEqual({ kind: "allowed" });
    expect(noShowState("pending", "filled", start, late)).toEqual({ kind: "hidden" });
    expect(noShowState("accepted", "completed", start, late)).toEqual({ kind: "hidden" });
  });

  it("checks a rating like the server and explains refusals", () => {
    expect(ratingProblem(0, "")).toMatch(/1 to 5/);
    expect(ratingProblem(4, "x".repeat(501))).toMatch(/500/);
    expect(ratingProblem(5, "great")).toBeNull();
    expect(ratingErrorMessage(new ApiError(409, "ALREADY_RATED", "x"))).toEqual(expect.objectContaining({ done: true }));
    expect(ratingErrorMessage(new ApiError(409, "CONFLICT", "window"))).toEqual({
      text: "The 72-hour rating window has closed.",
      done: true,
    });
    expect(ratingErrorMessage(new Error("offline")).done).toBe(false);
  });

  it("names the person being rated, and the inbox opens the rate screen", () => {
    const job = { client_id: "c1", client_name: "Ravi" };
    expect(rateeName("c1", job, undefined)).toBe("Ravi");
    expect(rateeName("w1", job, [{ freelancer_id: "w1", display_name: "Asha K" }])).toBe("Asha K");
    expect(inboxTarget({ type: "rate_gig", data: { job_id: "j1" } })).toBe("/rate/j1");
  });
});

describe("Rate your gig screen", () => {
  it("needs stars, then sends one rating and thanks the person", async () => {
    mockPost.mockResolvedValue({ rating_id: "r1" });
    await render(withClient(<RateGigScreen />));
    expect(screen.getByText("Rate Asha K")).toBeTruthy();
    await fireEvent.press(screen.getByText("Send rating"));
    expect(screen.getByText(/1 to 5/)).toBeTruthy();
    expect(mockPost).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText("4 stars"));
    await fireEvent.changeText(screen.getByPlaceholderText(/What went well/), "  On time, tidy  ");
    await fireEvent.press(screen.getByText("Send rating"));
    await waitFor(() => expect(screen.getByText("Thanks for rating")).toBeTruthy());
    expect(mockPost).toHaveBeenCalledWith("/v1/jobs/{job_id}/ratings", {
      path: { job_id: "j1" },
      body: { ratee_id: "w1", stars: 4, comment: "On time, tidy" },
    });
  });

  it("says why there is nothing to rate before the gig is done", async () => {
    mockJob = { ...mockJob, status: "filled" };
    mockPending = [];
    await render(withClient(<RateGigScreen />));
    expect(screen.getByText(/Ratings open once the client marks the gig done/)).toBeTruthy();
  });
});
