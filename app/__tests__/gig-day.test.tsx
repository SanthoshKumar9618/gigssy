/** Redesign 6.7: the worker's page for the day of the gig, and "I've arrived". */
import React from "react";
import { Alert } from "react-native";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import GigDayScreen from "../app/gig-day/[jobId]";
import { ApplicantCard } from "../src/components/ApplicantCard";
import { ApiError } from "../src/api/errors";
import { arrival, gigDaySteps, hasGigDay, startsLabel } from "../src/lib/gigDay";
import { inboxKind, inboxTarget } from "../src/lib/notifications";

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => false };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter, useLocalSearchParams: () => ({ jobId: "j1" }) }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
const mockApi = { put: jest.fn(), get: jest.fn() };
jest.mock("../src/api/instance", () => ({
  api: { put: (...a: unknown[]) => mockApi.put(...a), get: (...a: unknown[]) => mockApi.get(...a) },
}));
let mockJob: unknown;
let mockToRate: string[] | undefined;
const mockRoute = jest.fn();
jest.mock("../src/api/queries", () => ({
  queryKeys: { job: (id: string) => ["job", id] },
  useJob: () => mockJob,
  usePendingRatings: () => ({ data: mockToRate && { ratee_ids: mockToRate } }),
  useRoute: (...a: unknown[]) => mockRoute(...a),
}));
let mockAt: { lat: number; lng: number } | null;
jest.mock("../src/lib/location", () => ({ positionIfAllowed: () => Promise.resolve(mockAt) }));
const mockOpenLink = jest.fn();
jest.mock("../src/lib/links", () => ({ openLink: (u: string) => mockOpenLink(u) }));
jest.mock("../src/ui/OfflineBanner", () => ({ OfflineBanner: () => null }));
jest.mock("../src/components/PosterAvatar", () => ({ PosterAvatar: () => null }));

const MIN = 60_000;
const iso = (minutes: number) => new Date(Date.now() + minutes * MIN).toISOString();
const base = () => ({
  job_id: "j1",
  title: "Stage crew",
  category: "event_staff",
  pay_paise: 120_000,
  pay_unit: "fixed",
  status: "filled",
  starts_at: iso(40),
  ends_at: iso(160),
  area_label: "Indiranagar",
  client_id: "c1",
  client_name: "Priya",
  my_application_id: "a1",
  my_application_status: "unlocked",
  my_accepted_at: iso(-90),
  my_unlocked_at: iso(-80),
  my_arrived_at: null as string | null,
  address: "12th Main, Gate 2",
  address_revealed: true,
  has_pano: false,
  lat: 12.97,
  lng: 77.64,
});
type J = Parameters<typeof arrival>[0];
const job = (over: object = {}) => ({ ...base(), ...over }) as unknown as J;
const ok = (data: unknown) => ({ isPending: false, isError: false, isFetching: false, isRefetching: false, data, refetch: jest.fn() });

let invalidated: unknown[];
async function page(over: object = {}) {
  mockJob = ok({ ...base(), ...over });
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: Infinity } } });
  invalidated = [];
  jest.spyOn(client, "invalidateQueries").mockImplementation(async (f) => void invalidated.push(f?.queryKey));
  await render(
    <QueryClientProvider client={client}>
      <GigDayScreen />
    </QueryClientProvider>,
  );
  await act(async () => undefined); // the position answer
}
const alerts = () => (Alert.alert as jest.Mock).mock.calls;

beforeEach(() => {
  jest.restoreAllMocks();
  jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  mockRouter.push.mockReset();
  mockRouter.replace.mockReset();
  mockOpenLink.mockReset();
  mockApi.put.mockReset().mockResolvedValue(undefined);
  mockApi.get.mockReset().mockResolvedValue({ conversation_id: "v1" });
  mockRoute.mockReset().mockReturnValue({ data: undefined });
  mockAt = null;
  mockToRate = undefined;
});

describe("what the day looks like", () => {
  const now = new Date("2026-12-24T10:00:00Z");
  const at = (min: number) => new Date(now.getTime() + min * MIN).toISOString();

  it("opens the button 2 hours before the start and closes it at the end", () => {
    const kind = (start: number, end: number, over = {}) => arrival(job({ starts_at: at(start), ends_at: at(end), ...over }), now).kind;
    expect(kind(121, 200)).toBe("early");
    expect(kind(120, 200)).toBe("open");
    expect(kind(-60, 0)).toBe("open");
    expect(kind(-61, -1)).toBe("none");
    expect(kind(40, 160, { my_arrived_at: at(-5) })).toBe("told");
    expect(kind(40, 160, { my_application_status: "accepted" })).toBe("none");
    expect(kind(40, 160, { status: "cancelled" })).toBe("none");
  });

  it("says how long until the start", () => {
    const label = (start: number, end = start + 120, status = "filled") => startsLabel({ status, starts_at: at(start), ends_at: at(end) }, now);
    expect(label(40)).toBe("Starts in 40 min");
    expect(label(80)).toBe("Starts in 1 h 20 min");
    expect(label(0)).toBe("Under way");
    expect(label(-200)).toBe("Time is over");
    expect(label(-200, -80, "completed")).toBe("Completed");
    expect(label(24 * 60)).toContain("Tomorrow");
  });

  it("moves one step at a time", () => {
    const states = (over: object, toRate?: number) =>
      gigDaySteps(job({ starts_at: at(40), ends_at: at(160), ...over }), toRate, now).map((s) => s.state);
    expect(states({ my_application_status: "accepted", my_unlocked_at: null })).toEqual(["done", "now", "next", "next", "next"]);
    expect(states({})).toEqual(["done", "done", "now", "next", "next"]);
    expect(states({ my_arrived_at: at(-1) })).toEqual(["done", "done", "done", "now", "next"]);
    const over = { my_application_status: "completed", status: "completed" };
    expect(states(over, 1)).toEqual(["done", "done", "done", "done", "now"]);
    expect(states(over, 0)).toEqual(["done", "done", "done", "done"]); // rated, or too late
  });

  it("never claims an arrival nobody reported", () => {
    const steps = gigDaySteps(job({ my_application_status: "completed", status: "completed" }), 1, now);
    expect(steps.map((s) => s.title)).not.toContain("Arrived");
  });

  it("is only for an unlocked gig that isn't over", () => {
    expect(hasGigDay({ status: "filled", my_application_status: "unlocked" })).toBe(true);
    expect(hasGigDay({ status: "filled", my_application_status: "accepted" })).toBe(false);
    expect(hasGigDay({ status: "completed", my_application_status: "completed" })).toBe(false);
  });
});

describe("the page", () => {
  it("asks first, then tells the client", async () => {
    await page();
    await fireEvent.press(screen.getByText("I've arrived"));
    expect(mockApi.put).not.toHaveBeenCalled();
    const [title, body, buttons] = alerts()[0];
    expect(title).toBe("Are you at the gig?");
    expect(body).toContain("Priya");
    await act(async () => buttons[1].onPress());
    expect(mockApi.put).toHaveBeenCalledWith("/v1/applications/{application_id}/arrived", { path: { application_id: "a1" } });
    await waitFor(() => expect(invalidated).toContainEqual(["job", "j1"]));
  });

  it("says why when the server refuses", async () => {
    mockApi.put.mockRejectedValue(new ApiError(409, "ARRIVAL_CLOSED"));
    await page();
    await fireEvent.press(screen.getByText("I've arrived"));
    await act(async () => alerts()[0][2][1].onPress());
    await waitFor(() => expect(alerts()).toHaveLength(2));
    expect(alerts()[1].slice(0, 2)).toEqual([
      "Couldn't tell the client",
      "You can say this from 2 hours before the start until the gig ends.",
    ]);
  });

  it("shows no button too early, and none once it is said", async () => {
    await page({ starts_at: iso(300), ends_at: iso(400) });
    expect(screen.queryByText("I've arrived")).toBeNull();
    expect(screen.getByText(/You can tap/)).toBeTruthy();
    await screen.unmount();
    await page({ my_arrived_at: iso(-2) });
    expect(screen.queryByText("I've arrived")).toBeNull();
    expect(screen.getByText("We told Priya that you arrived.")).toBeTruthy();
    expect(screen.queryByText("Running late")).toBeNull();
  });

  it("opens the maps app, and shows the way only when location is already allowed", async () => {
    await page();
    expect(mockRoute).toHaveBeenLastCalledWith("j1", null);
    await fireEvent.press(screen.getByText("Directions"));
    expect(mockOpenLink.mock.calls[0][0]).toContain("12.97,77.64");
    await screen.unmount();
    mockAt = { lat: 12.9, lng: 77.6 };
    mockRoute.mockReturnValue({ data: { distance_m: 1200, duration_s: 480 } });
    await page();
    expect(screen.getByText("1.2 km, about 8 min by car")).toBeTruthy();
  });

  it("opens the chat, with a message ready when running late", async () => {
    await page();
    await fireEvent.press(screen.getByText("Message"));
    await waitFor(() => expect(mockRouter.push).toHaveBeenLastCalledWith("/chat/v1"));
    await fireEvent.press(screen.getByText("Running late"));
    await waitFor(() => expect(mockRouter.push).toHaveBeenLastCalledWith("/chat/v1?say=late"));
  });

  it("leads to help, to the unlock and to the rating", async () => {
    await page();
    await fireEvent.press(screen.getByText("Feel unsafe? Get help or call 112"));
    expect(mockRouter.push.mock.calls[0][0]).toContain("/report/c1");
    await screen.unmount();
    await page({ my_application_status: "accepted", my_unlocked_at: null, address_revealed: false });
    await fireEvent.press(screen.getByText("Open contact"));
    expect(mockRouter.push).toHaveBeenLastCalledWith("/unlock/a1?jobId=j1");
    await screen.unmount();
    mockToRate = ["c1"];
    await page({ my_application_status: "completed", status: "completed" });
    await fireEvent.press(screen.getByText("Rate your gig"));
    expect(mockRouter.push).toHaveBeenLastCalledWith("/rate/j1");
  });

  it("has no day for a no-show or for somebody not on the gig", async () => {
    await page({ my_application_status: "no_show" });
    expect(screen.getByText("The client marked you as not arriving.")).toBeTruthy();
    expect(screen.queryByText("Your progress")).toBeNull();
    await screen.unmount();
    await page({ my_application_status: null, my_application_id: null });
    expect(screen.getByText("You aren't on this gig.")).toBeTruthy();
  });

  it("offers a retry when the gig didn't load", async () => {
    await page();
    await screen.unmount();
    const refetch = jest.fn();
    mockJob = { ...ok(undefined), isError: true, error: new Error("No internet"), refetch };
    const client = new QueryClient({ defaultOptions: { mutations: { gcTime: Infinity } } });
    await render(
      <QueryClientProvider client={client}>
        <GigDayScreen />
      </QueryClientProvider>,
    );
    await fireEvent.press(screen.getByText("Try again"));
    expect(refetch).toHaveBeenCalled();
  });
});

describe("the client's side", () => {
  it("sees who arrived in the list, and the notification opens it", async () => {
    const applicant = {
      application_id: "a1",
      freelancer_id: "w1",
      status: "unlocked",
      note: null,
      applied_at: iso(-200),
      display_name: "Ravi",
      id_verified: true,
      police_cleared: false,
      rating_avg: null,
      jobs_done: 0,
      arrived_at: iso(-1),
    };
    const none = () => undefined;
    await render(
      <ApplicantCard applicant={applicant} acceptAllowed busy={null} disabled={false} onAccept={none} onDecline={none} onChat={none} onOpen={none} />,
    );
    expect(screen.getByText(/^Says they arrived: /)).toBeTruthy();
    expect(inboxTarget({ type: "worker_arrived", data: { job_id: "j1", application_id: "a1" } })).toBe("/applicants/j1");
    expect(inboxKind("worker_arrived")).toBe("good");
  });

  it("warns about a cancelled gig and a worker who withdrew, and opens the right page", () => {
    const data = { job_id: "j1", application_id: "a1" };
    expect(inboxTarget({ type: "job_cancelled", data: { job_id: "j1" } })).toBe("/jobs/j1");
    expect(inboxTarget({ type: "worker_withdrew", data })).toBe("/applicants/j1"); // to accept somebody else
    expect(inboxKind("job_cancelled")).toBe("warning");
    expect(inboxKind("worker_withdrew")).toBe("warning");
  });
});
