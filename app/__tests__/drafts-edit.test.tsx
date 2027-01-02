/** Redesign 6.4: drafts of the post form, and editing a posted gig. */
import React from "react";
import { Alert } from "react-native";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import DraftsScreen from "../app/jobs/drafts";
import EditGigScreen from "../app/jobs/edit/[id]";
import PostGigScreen from "../app/jobs/new";
import { draftBody, editBody, editErrors, formFromDraft, formFromJob, hasContent } from "../src/lib/drafts";
import { emptyPostJob } from "../src/lib/postJob";

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), dismissTo: jest.fn() };
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({ useFocusEffect: jest.fn(),
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
  Stack: { Screen: ({ options }: { options: { header: () => React.ReactNode } }) => options.header() },
}));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
const mockApi = { post: jest.fn(), put: jest.fn(), patch: jest.fn(), delete: jest.fn() };
jest.mock("../src/api/instance", () => ({
  api: {
    post: (...a: unknown[]) => mockApi.post(...a),
    put: (...a: unknown[]) => mockApi.put(...a),
    patch: (...a: unknown[]) => mockApi.patch(...a),
    delete: (...a: unknown[]) => mockApi.delete(...a),
  },
}));
const mockOk = (data: unknown, more = {}) => ({ isPending: false, isError: false, isFetching: false, data, refetch: jest.fn(), ...more });
let mockDrafts: Record<string, unknown>;
let mockJob: Record<string, unknown>;
jest.mock("../src/api/queries", () => ({
  useMe: () => ({ isLoading: false, refetch: jest.fn(), data: { kyc_status: "verified" } }),
  queryKeys: {
    myJobs: ["me", "jobs"],
    drafts: ["me", "job-drafts"],
    feedAll: ["feed"],
    job: (id: string) => ["job", id],
    applicants: (id: string) => ["job", id, "applicants"],
  },
  useDrafts: () => mockDrafts,
  useFavourites: () => ({ data: undefined }),
  useJob: () => mockJob,
  useMeta: () => mockOk({ addressVisibleFrom: null, categories: [{ code: "event_staff", name: "Event staff" }] }),
}));
let mockLoc: unknown = { status: "ask" };
jest.mock("../src/lib/location", () => ({ useCurrentLocation: () => ({ state: mockLoc, retry: jest.fn() }), preciseFix: jest.fn() }));
const mockAddressAt = jest.fn();
jest.mock("../src/lib/addresses", () => ({ MIN_SEARCH: 3, addressAt: (at: unknown) => mockAddressAt(at), searchAddresses: jest.fn() }));
jest.mock("../src/lib/mapSupport", () => ({ MAP_AVAILABLE: false }));
jest.mock("react-native-maps", () => ({ __esModule: true, default: () => null, Marker: () => null }));

const NOW = new Date("2026-12-23T06:00:00Z"); // 11:30 in India
const FORM = {
  category_code: "event_staff",
  title: "Stage crew for a fest",
  description: "Set up the stage and carry sound gear.",
  pay: "1200",
  pay_unit: "day" as const,
  pay_note: "",
  slots: 3,
  day: "2026-12-24",
  start_time: "15:30",
  hours: "5",
  lat: 12.97,
  lng: 77.64,
  area_label: "Indiranagar",
  address: "Gate 2",
  map_address: "12th Main, Indiranagar",
};
const DRAFT = { draft_id: "d1", step: 2, form: FORM, updated_at: "2026-12-21T06:00:00Z" };
const JOB = {
  job_id: "j1",
  category: "event_staff",
  title: "Stage crew for a fest",
  description: "Set up the stage and carry sound gear.",
  pay_paise: 120_000,
  slots: 3,
  filled_slots: 0,
  interested: 3,
  starts_at: "2099-01-15T10:00:00Z",
  ends_at: "2099-01-15T15:00:00Z",
  can_edit: true,
} as never as Parameters<typeof formFromJob>[0];

const page = (ui: React.ReactElement) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } })}>
      {ui}
    </QueryClientProvider>,
  );

beforeEach(() => {
  jest.clearAllMocks();
  Object.values(mockApi).forEach((f) => f.mockResolvedValue({}));
  mockAddressAt.mockResolvedValue({ area: "Elsewhere", address: "Elsewhere Road" });
  mockParams = {};
  mockLoc = { status: "ask" };
  mockDrafts = mockOk([DRAFT]);
  mockJob = mockOk(JOB);
});

describe("the rules", () => {
  it("saves the day as a date, so tomorrow's draft is today's the next day", () => {
    const form = formFromDraft(FORM, NOW);
    expect(form).toMatchObject({ dayOffset: 1, startTime: "15:30", slots: "3", pay: "1200" });
    expect(draftBody(2, form, { lat: 12.97, lng: 77.64 }, NOW)).toEqual({ step: 2, form: FORM });
    expect(formFromDraft(FORM, new Date("2026-12-24T06:00:00Z")).dayOffset).toBe(0);
  });

  it("asks for the time again when the day is over", () => {
    expect(formFromDraft(FORM, new Date("2026-12-26T06:00:00Z"))).toMatchObject({ dayOffset: 0, startTime: "" });
  });

  it("an untouched form is not worth saving", () => {
    expect(hasContent(emptyPostJob)).toBe(false);
    expect(hasContent({ ...emptyPostJob, title: "Desk" })).toBe(true);
  });

  it("an edit sends only what changed, and a new start keeps the length", () => {
    const at = new Date("2099-01-14T06:00:00Z");
    const form = formFromJob(JOB, at);
    expect(form).toMatchObject({ dayOffset: 1, startTime: "15:30", hours: "5", pay: "1200" });
    expect(editBody(form, JOB, at)).toBeNull();
    expect(editBody({ ...form, pay: "1500" }, JOB, at)).toEqual({ pay_amount_paise: 150_000 });
    expect(editBody({ ...form, startTime: "16:30" }, JOB, at)).toEqual({
      starts_at: "2099-01-15T16:30:00+05:30",
      ends_at: "2099-01-15T16:00:00.000Z",
    });
    expect(Object.keys(editErrors({ ...form, title: "x", dayOffset: 0, startTime: "09:00" }, at)).sort()).toEqual(["startTime", "title"]);
  });
});

describe("Drafts page", () => {
  it("shows how far each one is, and opens it", async () => {
    await page(<DraftsScreen />);
    expect(screen.getByText("Stage crew for a fest")).toBeOnTheScreen();
    expect(screen.getByText(/^Saved .+ · step 2 of 3$/)).toBeOnTheScreen();
    expect(screen.getByText("66% done")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Continue: Stage crew for a fest" }));
    expect(mockRouter.push).toHaveBeenCalledWith("/jobs/new?draft=d1");
  });

  it("asks before deleting", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await page(<DraftsScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Delete: Stage crew for a fest" }));
    expect(mockApi.delete).not.toHaveBeenCalled();
    await act(async () => alert.mock.calls[0][2]!.find((b) => b.text === "Delete")!.onPress!());
    expect(mockApi.delete).toHaveBeenCalledWith("/v1/me/job-drafts/{draft_id}", { path: { draft_id: "d1" } });
  });

  it("says when there are none", async () => {
    mockDrafts = mockOk([]);
    await page(<DraftsScreen />);
    expect(screen.getByText("No drafts")).toBeOnTheScreen();
  });
});

describe("Post a gig with drafts", () => {
  it("offers to save only once something is typed, then saves and opens the list", async () => {
    mockLoc = { status: "ready", coords: { lat: 12.9, lng: 77.6 } };
    await page(<PostGigScreen />);
    expect(screen.queryByRole("button", { name: "Save as draft" })).toBeNull();
    await fireEvent.changeText(screen.getByLabelText("Gig title"), "Desk"); // too short to post, fine for a draft
    await fireEvent.press(screen.getByRole("button", { name: "Save as draft" }));
    await waitFor(() => expect(mockRouter.dismissTo).toHaveBeenCalledWith("/jobs/drafts"));
    expect(mockApi.put.mock.calls[0][1].body).toMatchObject({ step: 1, form: { title: "Desk", category_code: null } });
  });

  it("opens a draft on its step with its own pin and area, without asking for the location", async () => {
    mockParams = { draft: "d1" };
    await page(<PostGigScreen />);
    expect(screen.getByText("Step 2 of 3")).toBeOnTheScreen();
    expect(screen.getByLabelText("Area (shown publicly)")).toHaveProp("value", "Indiranagar");
    expect(mockAddressAt).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "Save as draft" }));
    await waitFor(() => expect(mockApi.put).toHaveBeenCalled());
    expect(mockApi.put.mock.calls[0][1].path).toEqual({ draft_id: "d1" }); // the same draft
  });

  it("a draft's text is in the normal boxes, and goes back as it was", async () => {
    mockParams = { draft: "d1" };
    mockDrafts = mockOk([{ ...(DRAFT as object), step: 1 }]);
    await page(<PostGigScreen />);
    expect(screen.getByLabelText("Gig title")).toHaveProp("value", FORM.title);
    expect(screen.getByLabelText("What needs doing")).toHaveProp("value", FORM.description);
    expect(screen.queryByText("Add details (optional)")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Save as draft" }));
    await waitFor(() => expect(mockApi.put).toHaveBeenCalled());
    expect(mockApi.put.mock.calls[0][1].body).toMatchObject({ step: 1, form: { title: FORM.title, description: FORM.description } });
  });

  it("waits for the newest list, and says when the draft is gone", async () => {
    mockParams = { draft: "d1" };
    mockDrafts = mockOk([DRAFT], { isFetching: true });
    await page(<PostGigScreen />);
    expect(screen.queryByText("Step 2 of 3")).toBeNull();
    await screen.unmount();
    mockDrafts = mockOk([]);
    await page(<PostGigScreen />);
    expect(screen.getByText("This draft is gone")).toBeOnTheScreen();
  });
});

describe("Edit gig", () => {
  beforeEach(() => {
    mockParams = { id: "j1" };
    // Tomorrow, so the day chips can show it.
    const start = new Date(Date.now() + 86_400_000);
    start.setUTCHours(10, 0, 0, 0);
    mockJob = mockOk({ ...(JOB as object), starts_at: start.toISOString(), ends_at: new Date(start.getTime() + 5 * 3_600_000).toISOString() });
  });

  it("says who is told, saves only the change and goes back", async () => {
    await page(<EditGigScreen />);
    expect(screen.getByText(/^3 people applied\. Those still waiting are told/)).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText("Pay per person"), "1500");
    await fireEvent.press(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalledTimes(1));
    expect(mockApi.patch).toHaveBeenCalledWith("/v1/jobs/{job_id}", { path: { job_id: "j1" }, body: { pay_amount_paise: 150_000 } });
  });

  it("nothing changed: goes back without a request; a wrong field stays on the page", async () => {
    await page(<EditGigScreen />);
    await fireEvent.changeText(screen.getByLabelText("Gig title"), "x");
    await fireEvent.press(screen.getByRole("button", { name: "Save changes" }));
    expect(screen.getAllByRole("alert").length).toBeGreaterThan(0);
    expect(mockRouter.back).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByLabelText("Gig title"), "Stage crew for a fest");
    await fireEvent.press(screen.getByRole("button", { name: "Save changes" }));
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    expect(mockApi.patch).not.toHaveBeenCalled();
  });

  it("closed for changes once someone is accepted", async () => {
    mockJob = mockOk({ ...(JOB as object), can_edit: false });
    await page(<EditGigScreen />);
    expect(screen.getByText("This gig can't be changed")).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });

  it("cancels from here too", async () => {
    await page(<EditGigScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Cancel this gig" }));
    await fireEvent.press(screen.getAllByRole("radio")[0]);
    await fireEvent.press(screen.getAllByRole("button", { name: /cancel/i }).at(-1)!);
    await waitFor(() => expect(mockApi.post).toHaveBeenCalledWith("/v1/jobs/{job_id}/cancel", expect.anything()));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
  });
});
