import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import ApplicantsScreen from "../app/applicants/[jobId]";
import { ApiError } from "../src/api/errors";
import { MarkDoneSheet } from "../src/components/MarkDoneSheet";

const mockPost = jest.fn();
const mockBack = jest.fn();
const mockReplace = jest.fn();
let mockCanGoBack = true;
let mockJob: Record<string, unknown>;
let mockApplicants: Record<string, unknown>;

jest.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ jobId: "job-1" }),
  useRouter: () => ({ push: jest.fn(), back: mockBack, replace: mockReplace, canGoBack: () => mockCanGoBack }),
}));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("../src/components/PosterAvatar", () => ({ PosterAvatar: () => null }));
jest.mock("../src/api/instance", () => ({ api: { post: (...a: unknown[]) => mockPost(...a), get: jest.fn() } }));
jest.mock("../src/api/presence", () => ({ usePresence: () => new Map() }));
jest.mock("../src/api/queries", () => ({
  queryKeys: { job: (id: string) => ["job", id], applicants: (id: string) => ["job", id, "applicants"], myJobs: ["me", "jobs"] },
  useJob: () => mockJob,
  useApplicants: () => mockApplicants,
  useInbox: () => ({ data: undefined }),
}));

const STARTED = new Date(Date.now() - 2 * 3_600_000).toISOString();
const person = (id: string, name: string, status: string) => ({
  application_id: id,
  freelancer_id: `user-${id}`,
  status,
  note: null,
  applied_at: "2026-12-04T05:00:00Z",
  display_name: name,
  id_verified: true,
  police_cleared: false,
  rating_avg: 4.6,
  jobs_done: 3,
});
const ok = (data: unknown) => ({ isPending: false, isError: false, isRefetching: false, isFetching: false, data, refetch: jest.fn() });
const JOB = { job_id: "job-1", title: "Stage crew", category: "event_staff", status: "open", slots: 3, filled_slots: 1, starts_at: STARTED };

const show = (ui: React.ReactElement) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: Infinity } } })}>{ui}</QueryClientProvider>,
  );

beforeEach(() => {
  mockPost.mockReset();
  mockBack.mockReset();
  mockReplace.mockReset();
  mockCanGoBack = true;
  mockJob = ok(JOB);
  mockApplicants = ok([person("a1", "Ravi", "pending"), person("a2", "Asha", "unlocked")]);
});

describe("Applicants page (redesign step 4.6)", () => {
  it("shows the gig and the people, and accepts one", async () => {
    mockPost.mockResolvedValue({});
    await show(<ApplicantsScreen />);
    expect(screen.getByText("Stage crew")).toBeOnTheScreen();
    expect(screen.getByText(/1 of 3 filled · 2 left/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Accept" }));
    await waitFor(() =>
      expect(mockPost).toHaveBeenCalledWith("/v1/applications/{application_id}/accept", { path: { application_id: "a1" } }),
    );
  });

  it("offers to compare only when two people wait and a place is free (6.8)", async () => {
    await show(<ApplicantsScreen />);
    expect(screen.queryByRole("button", { name: "Compare" })).toBeNull(); // one is waiting
    mockApplicants = ok([person("a1", "Ravi", "pending"), person("a2", "Asha", "pending")]);
    const view = await show(<ApplicantsScreen />);
    expect(screen.getByRole("button", { name: "Compare" })).toBeOnTheScreen();
    await view.unmount();
    mockJob = ok({ ...JOB, filled_slots: 3 });
    await show(<ApplicantsScreen />);
    expect(screen.queryByRole("button", { name: "Compare" })).toBeNull();
  });

  it("goes back to My gigs when opened from a notification, also when the gig can't load", async () => {
    mockCanGoBack = false;
    mockJob = { ...ok(undefined), isError: true, error: new ApiError(0, "NETWORK_ERROR") };
    await show(<ApplicantsScreen />);
    expect(screen.getByText(/No internet connection/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Back" }));
    expect(mockReplace).toHaveBeenCalledWith("/(tabs)/post");
  });
});

describe("Mark done sheet (redesign step 4.6)", () => {
  const COMPLETE = "/v1/jobs/{job_id}/complete";
  const NO_SHOW = "/v1/jobs/{job_id}/no-show";
  const sheet = (over = {}) => {
    const onClose = jest.fn();
    return { onClose, view: <MarkDoneSheet job={{ ...JOB, ...over }} visible onClose={onClose} /> };
  };
  const markDone = () => fireEvent.press(screen.getByRole("button", { name: "Mark done" }));

  it("records the no-show first, then completes", async () => {
    mockApplicants = ok([person("a1", "Ravi", "unlocked"), person("a2", "Asha", "unlocked"), person("a3", "Waiting", "pending")]);
    mockPost.mockResolvedValue({});
    const { view, onClose } = sheet();
    await show(view);
    expect(screen.queryByText("Waiting")).toBeNull(); // never on the gig
    await fireEvent.press(screen.getAllByRole("button", { name: "Didn't show up" })[1]);
    expect(screen.getByText(/it counts against them/)).toBeOnTheScreen();
    await markDone();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(mockPost.mock.calls.map((c) => [c[0], c[1].body?.application_id])).toEqual([
      [NO_SHOW, "a2"],
      [COMPLETE, undefined],
    ]);
  });

  it("doesn't complete when a no-show is refused, and says so", async () => {
    mockApplicants = ok([person("a1", "Ravi", "unlocked"), person("a2", "Asha", "unlocked")]);
    mockPost.mockRejectedValue(new ApiError(0, "NETWORK_ERROR"));
    const { view, onClose } = sheet();
    await show(view);
    await fireEvent.press(screen.getAllByRole("button", { name: "Didn't show up" })[0]);
    await markDone();
    await waitFor(() => expect(screen.getByText(/Couldn't mark done/)).toBeOnTheScreen());
    expect(mockPost).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("won't mark a gig done that nobody came to", async () => {
    const { view } = sheet();
    await show(view);
    await fireEvent.press(screen.getByRole("button", { name: "Didn't show up" }));
    expect(screen.getByText(/If nobody came, don't mark the gig as done/)).toBeOnTheScreen();
    await markDone();
    expect(mockPost).not.toHaveBeenCalled();
  });

  it("offers no no-show before start + 30 minutes, but does for a hired worker who never opened the contact", async () => {
    const { view } = sheet({ starts_at: new Date(Date.now() + 3_600_000).toISOString() });
    const first = await show(view);
    expect(screen.queryByRole("button", { name: "Didn't show up" })).toBeNull();
    await first.unmount();
    mockApplicants = ok([person("a1", "Ravi", "accepted")]);
    await show(sheet().view);
    expect(screen.getByRole("button", { name: "Didn't show up" })).toBeOnTheScreen();
  });
});
