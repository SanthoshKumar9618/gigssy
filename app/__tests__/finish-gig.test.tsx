import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import RateGigScreen from "../app/rate/[jobId]";
import { ApiError } from "../src/api/errors";
import {
  canCancelGig,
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
  queryKeys: { pendingRatings: (id: string) => ["job", id, "ratings", "pending"], favourites: ["me", "favourite-workers"] },
  useJob: () => ({ isPending: false, isError: false, data: mockJob }),
  usePendingRatings: () => ({ isPending: false, isError: false, data: { ratee_ids: mockPending } }),
  useApplicants: () => ({ data: [{ freelancer_id: "w1", display_name: "Asha K" }, { freelancer_id: "w2", display_name: "Ravi M" }] }),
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
  const starts_at = "2026-12-06T04:30:00Z";
  const ends_at = "2026-12-06T08:30:00Z";

  it("offers Mark done only once someone is on the gig and it has started", () => {
    const at = (status: string, filled_slots: number, now = starts_at) => canMarkDone({ status, filled_slots, starts_at }, new Date(now));
    expect(at("filled", 1)).toBe(true);
    expect(at("in_progress", 1)).toBe(true);
    expect(at("open", 1)).toBe(true);
    expect(at("open", 0)).toBe(false);
    expect(at("completed", 1)).toBe(false);
    expect(at("filled", 1, "2026-12-06T04:29:59Z")).toBe(false);
  });

  it("offers Cancel until the end, and after it only when nobody was hired", () => {
    const at = (status: string, filled_slots: number, now: string) => canCancelGig({ status, filled_slots, ends_at }, new Date(now));
    expect(at("filled", 1, "2026-12-06T08:29:59Z")).toBe(true);
    expect(at("filled", 1, ends_at)).toBe(false);
    expect(at("open", 0, ends_at)).toBe(true);
    expect(at("completed", 1, starts_at)).toBe(false);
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
    expect(screen.getByRole("alert")).toHaveTextContent(/1 to 5/);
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

  it("a team: choose who, a half-filled rating is kept, and after sending the next person is up", async () => {
    mockPending = ["w1", "w2"];
    mockPost.mockResolvedValue({ rating_id: "r1" });
    await render(withClient(<RateGigScreen />));
    await fireEvent.press(screen.getByLabelText("2 stars")); // Asha
    await fireEvent.press(screen.getByRole("button", { name: "Ravi M" }));
    expect(screen.getByText("Rate Ravi M")).toBeTruthy();
    expect(screen.getByLabelText("2 stars")).not.toBeChecked();
    await fireEvent.press(screen.getByLabelText("5 stars"));
    await fireEvent.press(screen.getByText("Send rating"));
    await waitFor(() => expect(screen.getByText("Rate Asha K")).toBeTruthy());
    expect(mockPost.mock.calls[0][1].body).toMatchObject({ ratee_id: "w2", stars: 5 });
    expect(screen.getByText("Thanks for rating")).toBeTruthy();
    expect(screen.getByLabelText("2 stars")).toBeChecked();
  });

  it("names the client, and doesn't thank anyone when the window had closed", async () => {
    mockJob = { ...mockJob, is_mine: false };
    mockPending = ["c1"];
    mockPost.mockRejectedValue(new ApiError(409, "CONFLICT", "window"));
    await render(withClient(<RateGigScreen />));
    expect(screen.getByText("Rate Ravi, the client")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("4 stars"));
    await fireEvent.press(screen.getByText("Send rating"));
    await waitFor(() => expect(screen.getByText("The 72-hour rating window has closed.")).toBeTruthy());
    expect(screen.queryByText("Thanks for rating")).toBeNull();
  });

  it("says why there is nothing to rate before the gig is done", async () => {
    mockJob = { ...mockJob, status: "filled" };
    mockPending = [];
    await render(withClient(<RateGigScreen />));
    expect(screen.getByText(/Ratings open once the client marks the gig done/)).toBeTruthy();
  });
});
