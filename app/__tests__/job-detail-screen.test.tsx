import React from "react";
import { Alert, Share } from "react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import JobDetailScreen from "../app/jobs/[id]";
import { ApiError } from "../src/api/errors";
import { formatEnd } from "../src/lib/format";

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockBack = jest.fn();
let mockCanGoBack = true;
const mockPost = jest.fn();
const mockRefetch = jest.fn();
let mockJob: Record<string, unknown>;
let mockQuery: Record<string, unknown> | null = null;
let mockMe: Record<string, unknown> | undefined;
let mockAvatars: Record<string, string | null>;
let mockPlan: Record<string, unknown> | undefined;

// U3: the sticky action bar reads the bottom safe-area inset.
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ id: "job-1" }),
  useRouter: () => ({ push: mockPush, replace: mockReplace, back: mockBack, canGoBack: () => mockCanGoBack }),
}));
const mockRoute = jest.fn();
const mockOpen = jest.fn();
jest.mock("../src/components/maps/RoutePreview", () => ({
  RoutePreview: (props: unknown) => {
    mockRoute(props);
    return null;
  },
}));
jest.mock("../src/lib/links", () => ({ ...jest.requireActual("../src/lib/links"), openLink: (url: string) => mockOpen(url) }));
jest.mock("../src/api/instance", () => ({ api: { post: (...a: unknown[]) => mockPost(...a), get: jest.fn() } }));
jest.mock("../src/api/queries", () => ({
  queryKeys: {
    job: (id: string) => ["job", id],
    myApplications: ["me", "applications"],
    myJobs: ["me", "jobs"],
    saved: ["me", "saved-jobs"],
    applicants: (id: string) => ["job", id, "applicants"],
    plan: ["me", "plan"],
  },
  useInbox: () => ({ data: undefined }),
  useJob: () => mockQuery ?? { isPending: false, isError: false, isRefetching: false, data: mockJob, refetch: mockRefetch },
  usePendingRatings: () => ({ data: undefined }),
  usePlan: () => ({ data: mockPlan }),
  useMe: () => ({ data: mockMe, refetch: jest.fn() }),
  useBoostOptions: () => ({ data: undefined }),
  useMeta: () => ({
    data: {
      categories: [
        { code: "event_staff", name: "Event staff", requires_police_check: false },
        { code: "tuition", name: "Tuition", requires_police_check: true },
      ],
    },
  }),
  useApplicants: () => ({ isPending: false, isError: false, data: [] }),
  usePublicProfile: (id: string | null) => ({ data: id ? { avatar_url: mockAvatars[id] ?? null } : undefined }),
}));

function job(over: Record<string, unknown> = {}) {
  return {
    job_id: "job-1",
    client_id: "user-rohan",
    title: "Event registration desk",
    description: "Check guests in at the front desk.",
    category: "event_staff",
    pay_paise: 80_000,
    pay_unit: "day",
    pay_note: "+ lunch",
    area_label: "Indiranagar",
    urgency: "today",
    status: "open",
    starts_at: "2026-12-06T03:30:00Z",
    ends_at: "2026-12-06T08:30:00Z",
    slots: 2,
    filled_slots: 1,
    interested: 3,
    client_name: "Rohan S",
    client_verified: true,
    client_rating: 4.6,
    my_application_id: null,
    my_application_status: null,
    address_revealed: false,
    address: null,
    lat: null,
    lng: null,
    has_pano: false,
    is_mine: false,
    can_edit: false,
    ...over,
  };
}

let invalidated: unknown[] = [];
async function show() {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  invalidated = [];
  jest.spyOn(client, "invalidateQueries").mockImplementation(async (f) => void invalidated.push(f?.queryKey));
  await render(
    <QueryClientProvider client={client}>
      <JobDetailScreen />
    </QueryClientProvider>
  );
}

const pressInterested = () => fireEvent.press(screen.getByRole("button", { name: "I'm interested" }));
const pressSend = () => fireEvent.press(screen.getByRole("button", { name: "Send application" }));
/** Opens the sheet and sends. */
const applyNow = async () => {
  await pressInterested();
  await pressSend();
};

beforeEach(() => {
  jest.clearAllMocks();
  mockJob = job();
  mockMe = { kyc_status: "verified" };
  mockPlan = undefined;
  mockAvatars = { "user-rohan": "/v1/dev-storage/avatars/rohan.jpg" };
});

describe("Job detail: what a freelancer sees", () => {
  it("shows pay, time, area without the address, slots left and the poster", async () => {
    await show();
    expect(screen.getByText("Event registration desk")).toBeOnTheScreen();
    expect(screen.getByText("per day · paid by the client")).toBeOnTheScreen();
    expect(screen.getByText("+ lunch")).toBeOnTheScreen();
    // U3: three fact tiles; the old sentence stays as their screen-reader label.
    expect(screen.getByLabelText("1 of 2 slots left • 3 interested")).toBeOnTheScreen();
    expect(screen.getByText("1 of 2 left")).toBeOnTheScreen();
    expect(screen.getByText("3 applied")).toBeOnTheScreen();
    expect(screen.getByText("Today")).toBeOnTheScreen();
    expect(screen.getAllByText(/Indiranagar/).length).toBeGreaterThan(0); // fact tile + location card
    expect(screen.queryByText(/Open in Maps/i)).toBeNull(); // the exact place opens after unlock
    expect(screen.getByText("Rohan S")).toBeOnTheScreen();
    expect(screen.getByText("ID verified")).toBeOnTheScreen();
    expect(screen.getByTestId("avatar-photo").props.source.uri).toMatch(/rohan\.jpg$/);
  });

  it("has no police check, even for a category the server still marks", async () => {
    mockJob = job({ category: "tuition" });
    await show();
    expect(screen.queryByText(/police/i)).toBeNull();
    expect(screen.getByRole("button", { name: "I'm interested" })).toBeOnTheScreen();
  });
});

describe("Job detail: applying", () => {
  it("sends the optional note and confirms", async () => {
    mockPost.mockResolvedValue({ application_id: "app-1", status: "pending" });
    await show();
    expect(screen.queryByLabelText("Note to the client (optional)")).toBeNull(); // only in the sheet
    await pressInterested();
    expect(mockPost).not.toHaveBeenCalled(); // opening the sheet sends nothing
    await fireEvent.changeText(screen.getByLabelText("Note to the client (optional)"), "  Can come by 9  ");
    await pressSend();
    await waitFor(() => expect(screen.getByText(/Application sent/)).toBeOnTheScreen());
    expect(mockPost).toHaveBeenCalledWith(
      "/v1/jobs/{job_id}/applications",
      expect.objectContaining({ path: { job_id: "job-1" }, body: { note: "Can come by 9" } })
    );
  });

  it("sends the same idempotency key when the user retries after a network error", async () => {
    mockPost.mockRejectedValueOnce(new ApiError(0, "NETWORK_ERROR")).mockResolvedValueOnce({});
    await show();
    await applyNow();
    await waitFor(() => expect(screen.getByText(/No internet connection/)).toBeOnTheScreen());
    await pressSend(); // the sheet stays open
    await waitFor(() => expect(mockPost).toHaveBeenCalledTimes(2));
    const [first, second] = mockPost.mock.calls.map((c) => c[1].idempotencyKey);
    expect(first).toBe(second);
  });
});

describe("Job detail: the apply sheet (redesign step 4.4)", () => {
  it("shows the gig and that nothing is charged before sending", async () => {
    await show();
    await pressInterested();
    expect(screen.getByText("Apply for this gig")).toBeOnTheScreen();
    expect(screen.getByText(/^No fee for this application, and none to open the contact/)).toBeOnTheScreen();
  });

  it("'Not now' sends nothing and keeps the words for next time", async () => {
    await show();
    await pressInterested();
    await fireEvent.changeText(screen.getByLabelText("Note to the client (optional)"), "Done this before");
    await fireEvent.press(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByText("Apply for this gig")).toBeNull();
    expect(mockPost).not.toHaveBeenCalled();
    await pressInterested();
    expect(screen.getByLabelText("Note to the client (optional)").props.value).toBe("Done this before");
  });

  it("can't be closed or sent twice while the application is on its way", async () => {
    let answer: (v: unknown) => void = () => undefined;
    mockPost.mockReturnValue(new Promise((r) => (answer = r)));
    await show();
    await applyNow();
    await waitFor(() => expect(screen.getByText("Sending…")).toBeOnTheScreen());
    await pressSend();
    await fireEvent.press(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByText("Apply for this gig")).toBeOnTheScreen();
    expect(mockPost).toHaveBeenCalledTimes(1);
    await act(async () => answer({}));
    await waitFor(() => expect(screen.queryByText("Apply for this gig")).toBeNull());
    expect(screen.getByText(/Application sent/)).toBeOnTheScreen();
  });

  it("an old error is gone when the sheet opens again", async () => {
    mockPost.mockRejectedValue(new ApiError(0, "NETWORK_ERROR"));
    await show();
    await applyNow();
    await waitFor(() => expect(screen.getByText(/No internet connection/)).toBeOnTheScreen());
    await fireEvent.press(screen.getByRole("button", { name: "Not now" }));
    await pressInterested();
    expect(screen.queryByText(/No internet connection/)).toBeNull();
  });

  it("a refusal takes the form's place, and stays on the page after closing", async () => {
    mockPost.mockRejectedValue(new ApiError(403, "APPLY_BANNED"));
    await show();
    await applyNow();
    await waitFor(() => expect(screen.getByText("Applying is paused for now")).toBeOnTheScreen());
    expect(screen.queryByRole("button", { name: "Send application" })).toBeNull();
    await fireEvent.press(screen.getAllByRole("button", { name: "Close" }).at(-1)!);
    expect(screen.getByText("Applying is paused for now")).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "I'm interested" })).toBeNull();
  });
});

describe("Job detail: every refusal says why and offers the fix", () => {
  it("unverified: no button, 'Verify my ID' opens KYC", async () => {
    mockMe = { kyc_status: "none" };
    await show();
    expect(screen.queryByRole("button", { name: "I'm interested" })).toBeNull();
    expect(screen.getByText("Verify your ID to apply")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Verify my ID" }));
    expect(mockPush).toHaveBeenCalledWith("/(auth)/kyc");
  });

  it("ID in review: says so and links to the status", async () => {
    mockMe = { kyc_status: "in_review" };
    await show();
    expect(screen.getByText("Your ID is being checked")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Check status" })).toBeOnTheScreen();
  });

  it("plan ended: says when, the lowest price, and goes to the plans for this gig", async () => {
    mockPlan = {
      active: false,
      in_free_period: false,
      access_until: "2026-12-20T10:00:00Z",
      options: [{ code: "month", period_days: 30, price_paise: 5900, gst_paise: 900 }],
    };
    await show();
    expect(screen.getByText("Your plan ended on 20 Dec 2026")).toBeOnTheScreen();
    expect(screen.getByText(/Plans start at ₹59 for 30 days/)).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "I'm interested" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Choose a plan to apply" }));
    expect(mockPush).toHaveBeenCalledWith("/plan?jobId=job-1");
  });

  it("an ID check comes before the plan: nobody pays first and is refused after", async () => {
    mockMe = { kyc_status: "none" };
    mockPlan = { active: false, access_until: "2026-12-20T10:00:00Z", options: [] };
    await show();
    expect(screen.getByText("Verify your ID to apply")).toBeOnTheScreen();
  });

  it("the server says the plan ended meanwhile: the same way out, and applying is open again after", async () => {
    mockPost.mockRejectedValue(new ApiError(402, "PLAN_REQUIRED"));
    await show();
    await applyNow();
    await waitFor(() => expect(screen.getByText("Your plan has ended")).toBeOnTheScreen());
    expect(invalidated).toContainEqual(["me", "plan"]);
    await fireEvent.press(screen.getByRole("button", { name: "Choose a plan to apply" }));
    expect(mockPush).toHaveBeenCalledWith("/plan?jobId=job-1");
    expect(screen.getByRole("button", { name: "I'm interested" })).toBeOnTheScreen();
  });

  it("full gig: no button, offers other gigs", async () => {
    mockJob = job({ status: "filled", filled_slots: 2 });
    await show();
    expect(screen.getByText("All slots are taken")).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "I'm interested" })).toBeNull();
  });

  it("closed gig: says it is closed", async () => {
    mockJob = job({ status: "cancelled" });
    await show();
    expect(screen.getByText("This gig is closed")).toBeOnTheScreen();
  });

  it.each([
    ["APPLY_BANNED", 403, "Applying is paused for now"],
    ["ACCOUNT_SUSPENDED", 403, "Your account is suspended"],
    ["BLOCKED", 403, "You can't apply to this gig"],
    ["SLOTS_FULL", 409, "All slots are taken"],
    ["ALREADY_APPLIED", 409, "You already applied"],
    ["OWN_JOB", 422, "This is your own gig"],
  ])("server refuses with %s: the button is replaced by the reason", async (code, status, title) => {
    mockPost.mockRejectedValue(new ApiError(status, code));
    await show();
    await applyNow();
    await waitFor(() => expect(screen.getByText(title)).toBeOnTheScreen());
    expect(screen.queryByRole("button", { name: "I'm interested" })).toBeNull();
  });

  it("server says KYC is needed (stale badge): offers the KYC screen instead of jumping there", async () => {
    mockPost.mockRejectedValue(new ApiError(403, "KYC_REQUIRED"));
    await show();
    await applyNow();
    await waitFor(() => expect(screen.getByText("Verify your ID to apply")).toBeOnTheScreen());
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("'Refresh' after ALREADY_APPLIED reloads the gig and asks again", async () => {
    mockPost.mockRejectedValue(new ApiError(409, "ALREADY_APPLIED"));
    await show();
    await applyNow();
    await waitFor(() => expect(screen.getByRole("button", { name: "Refresh" })).toBeOnTheScreen());
    await fireEvent.press(screen.getByRole("button", { name: "Refresh" }));
    expect(mockRefetch).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "I'm interested" })).toBeOnTheScreen();
  });
});

describe("Job detail: after applying", () => {
  it("shows my application status instead of the button", async () => {
    mockJob = job({ my_application_id: "app-1", my_application_status: "pending" });
    await show();
    expect(screen.getByText("Your application")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Withdraw" })).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "I'm interested" })).toBeNull();
    expect(screen.queryByText("How this gig works")).toBeNull(); // only before applying
  });
});

describe("Job detail: my application and the gig's own state (audit, 22 Dec 2026)", () => {
  afterEach(() => jest.restoreAllMocks());

  it("asks before withdrawing, because it can't be undone", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    mockPost.mockResolvedValue({});
    mockJob = job({ my_application_id: "app-1", my_application_status: "pending" });
    await show();
    await fireEvent.press(screen.getByRole("button", { name: "Withdraw" }));
    expect(mockPost).not.toHaveBeenCalled();
    expect(alert.mock.calls[0][1]).toMatch(/can't apply again/);
    alert.mock.calls[0][2]!.find((b) => b.text === "Withdraw")!.onPress!();
    await waitFor(() =>
      expect(mockPost).toHaveBeenCalledWith("/v1/applications/{application_id}/withdraw", { path: { application_id: "app-1" } }),
    );
  });

  it.each(["cancelled", "expired"])("a gig that is %s offers no contact and no withdraw", async (status) => {
    mockJob = job({ status, my_application_id: "app-1", my_application_status: "accepted" });
    await show();
    expect(screen.queryByRole("button", { name: "Open contact" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Withdraw" })).toBeNull();
  });

  it("pull to refresh also reloads the applicants (under the job key)", async () => {
    await show();
    const [scroll] = screen.container.queryAll((n) => n.props.refreshControl != null);
    await act(async () => scroll.props.refreshControl.props.onRefresh());
    expect(invalidated).toEqual(expect.arrayContaining([["job", "job-1"]]));
  });
});

describe("Job detail: the client's own gig (redesign step 4.6)", () => {
  it("leads to the applicants page, and offers nothing to review before anyone applies", async () => {
    mockJob = job({ is_mine: true, filled_slots: 0 });
    await show();
    await fireEvent.press(screen.getByRole("button", { name: "Review applicants" }));
    expect(mockPush).toHaveBeenCalledWith("/applicants/job-1");
    expect(screen.queryByRole("button", { name: "Mark gig as done" })).toBeNull();
  });

  it("no applicants yet: says so, without a button to an empty page", async () => {
    mockJob = job({ is_mine: true, filled_slots: 0, interested: 0, can_edit: true });
    await show();
    expect(screen.queryByRole("button", { name: "Review applicants" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Edit gig" }));
    expect(mockPush).toHaveBeenCalledWith("/jobs/edit/job-1");
  });

  it("asks who came before marking done", async () => {
    mockJob = job({ is_mine: true });
    await show();
    expect(screen.queryByRole("button", { name: "Edit gig" })).toBeNull(); // someone is accepted
    expect(screen.queryByText("Mark the gig as done?")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Mark gig as done" }));
    expect(screen.getByText("Mark the gig as done?")).toBeOnTheScreen();
    expect(mockPost).not.toHaveBeenCalled();
  });
});

describe("Job detail: redesign step 4.3", () => {
  afterEach(() => {
    mockQuery = null;
    mockCanGoBack = true;
  });

  it("goes back, or to the jobs when there is nothing to go back to", async () => {
    await show();
    await fireEvent.press(screen.getByRole("button", { name: "Back" }));
    expect(mockBack).toHaveBeenCalledTimes(1);
    mockCanGoBack = false;
    await fireEvent.press(screen.getByRole("button", { name: "Back" }));
    expect(mockReplace).toHaveBeenCalledWith("/(tabs)/feed");
  });

  it.each([
    ["loading", { isPending: true }, "Loading gig…"],
    ["failed", { isPending: false, isError: true, data: undefined, error: new Error("x"), refetch: jest.fn() }, "Try again"],
  ])("keeps the way back while the gig is %s", async (_name, query, text) => {
    mockQuery = query;
    await show();
    expect(screen.getAllByText(text).length).toBeGreaterThan(0);
    await fireEvent.press(screen.getByRole("button", { name: "Back" }));
    expect(mockBack).toHaveBeenCalled();
  });

  it("reports from the top of the page", async () => {
    await show();
    expect(screen.getByText("Posted by · ★ 4.6")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Report or block" }));
    expect(mockPush).toHaveBeenCalledWith(expect.stringMatching(/^\/report\/user-rohan/));
  });

  it("the client's own gig has no report link and doesn't say who pays", async () => {
    mockJob = job({ is_mine: true });
    await show();
    expect(screen.queryByRole("button", { name: "Report or block" })).toBeNull();
    expect(screen.getByText("per day")).toBeOnTheScreen();
  });

  it("names the end by its time, and the day only when it is another one", () => {
    const now = new Date("2026-12-22T06:00:00Z");
    expect(formatEnd("2026-12-22T10:00:00Z", "2026-12-22T15:00:00Z", now)).toBe("8:30 pm");
    expect(formatEnd("2026-12-22T17:00:00Z", "2026-12-22T21:00:00Z", now)).toBe("Tomorrow, 2:30 am");
  });
});

describe("Job detail: U3 layout", () => {
  it("explains the four steps and that the contact is free, before applying", async () => {
    await show();
    expect(screen.getByText("How this gig works")).toBeOnTheScreen();
    expect(screen.getByText("Open the contact to see the exact address and chat. It's free, once you're accepted.")).toBeOnTheScreen();
  });

  it("keeps 'I'm interested' in the bottom bar with the address promise", async () => {
    await show();
    expect(screen.getByText("The exact address stays hidden until you're accepted and open the contact.")).toBeOnTheScreen();
    expect(screen.getAllByRole("button", { name: "I'm interested" })).toHaveLength(1);
  });

  it("turns the bottom bar into the contact button once accepted", async () => {
    mockJob = job({ my_application_id: "app-1", my_application_status: "accepted" });
    await show();
    await fireEvent.press(screen.getByRole("button", { name: "Open contact" }));
    expect(mockPush).toHaveBeenCalledWith("/unlock/app-1?jobId=job-1");
  });
});

describe("Job detail: the address before an unlock (M6a)", () => {
  const SEEN = { address: "12, 100 Feet Road", lat: 12.97, lng: 77.64, address_visible: true, address_hidden_because: null };
  const locked = "The exact address stays hidden until you're accepted and open the contact.";

  it("shows it, keeps the entrance photo locked, and doesn't offer it again", async () => {
    mockJob = job({ ...SEEN, has_pano: true });
    await show();
    expect(screen.getByText("12, 100 Feet Road")).toBeOnTheScreen();
    expect(mockRoute).toHaveBeenCalledWith({ jobId: "job-1", to: { lat: 12.97, lng: 77.64 } });
    await fireEvent.press(screen.getByRole("button", { name: "Navigate" }));
    expect(mockOpen).toHaveBeenCalledWith(expect.stringMatching(/(daddr|destination)=12.97,77.64$/));
    expect(screen.queryByRole("button", { name: "360° entrance view" })).toBeNull();
    expect(screen.getByText("The 360° entrance photo appears after you unlock.")).toBeOnTheScreen();
    expect(screen.getByText("Open the contact to share phone numbers in chat. It's free, once you're accepted.")).toBeOnTheScreen();
    expect(screen.queryByText(locked)).toBeNull();
  });

  it.each([
    ["the client's own gig", { ...SEEN, is_mine: true, address_revealed: true }],
    ["a finished gig", { ...SEEN, status: "completed", my_application_status: "completed", address_revealed: true }],
  ])("no route for %s, only Open in Maps", async (_name, over) => {
    mockJob = job(over);
    await show();
    expect(screen.getByRole("button", { name: "Open in Maps" })).toBeOnTheScreen();
    expect(mockRoute).not.toHaveBeenCalled();
  });

  it("no address, no route", async () => {
    await show();
    expect(mockRoute).not.toHaveBeenCalled();
  });

  it("still lets an accepted worker open the contact", async () => {
    mockJob = job({ ...SEEN, my_application_id: "app-1", my_application_status: "accepted" });
    await show();
    expect(screen.getByRole("button", { name: "Open contact" })).toBeOnTheScreen();
  });

  it("says what to do when an ID check is all that's missing", async () => {
    mockJob = job({ address_hidden_because: "verify_id" });
    await show();
    expect(screen.getByText("Verify your ID to see the exact address.")).toBeOnTheScreen();
    expect(screen.queryByText(locked)).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Verify my ID" }));
    expect(mockPush).toHaveBeenCalledWith("/(auth)/kyc");
  });

  it.each([
    ["daily_limit", /opened a lot of addresses today/],
    ["closed", /only while the gig is open/],
    ["suspended", /Your account is suspended/],
    ["unlock", /appear after you unlock/],
    [undefined, /appear after you unlock/], // a server from before M6a
  ])("explains %s", async (why, text) => {
    mockJob = job({ address_hidden_because: why });
    await show();
    expect(screen.getByText(text)).toBeOnTheScreen();
  });
});

describe("Saving a gig (6.5)", () => {
  const heart = () => screen.queryByRole("button", { name: /^(Save this gig|Remove from saved)$/ });

  it("shows the heart on an open gig of someone else, and on a closed one only while it is saved", async () => {
    mockJob = job();
    await show();
    expect(heart()).toHaveProp("accessibilityLabel", "Save this gig");
    await screen.unmount();
    mockJob = job({ status: "filled", filled_slots: 2 });
    await show();
    expect(heart()).toBeNull();
    await screen.unmount();
    mockJob = job({ status: "filled", filled_slots: 2, saved: true });
    await show();
    expect(heart()).toHaveProp("accessibilityLabel", "Remove from saved");
    await screen.unmount();
    mockJob = job({ is_mine: true });
    await show();
    expect(heart()).toBeNull();
  });
});

describe("Gig day (6.7)", () => {
  it("is offered once the contact is unlocked, until the gig is over", async () => {
    const mine = { my_application_id: "app-1", address_revealed: true };
    mockJob = job({ ...mine, status: "filled", my_application_status: "unlocked" });
    await show();
    expect(screen.getByRole("button", { name: "Open gig day" })).toBeOnTheScreen();
    await screen.unmount();
    mockJob = job({ ...mine, status: "completed", my_application_status: "completed" });
    await show();
    expect(screen.queryByRole("button", { name: "Open gig day" })).toBeNull();
  });
});

describe("Invited before everyone else (redesign 6.8)", () => {
  const soon = () => new Date(Date.now() + 20 * 60_000).toISOString();

  it("tells the worker they were picked, until they have applied", async () => {
    mockJob = job({ invited: true, public_from: soon() });
    await show();
    expect(screen.getByText("You're invited")).toBeOnTheScreen();
    expect(screen.getByText(/Only invited people see this gig until/)).toBeOnTheScreen();
  });

  it("drops the half hour from the note once the gig is public", async () => {
    mockJob = job({ invited: true, public_from: null });
    await show();
    expect(screen.getByText(/Everyone nearby can see this gig too/)).toBeOnTheScreen();
  });

  it("shows the client until when it is held, without a boost", async () => {
    mockJob = job({ is_mine: true, public_from: soon() });
    await show();
    expect(screen.getByText(/^Only the people you invited see it until/)).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Boost this gig" })).toBeNull();
    expect(screen.queryByText("You're invited")).toBeNull();
  });
});

it("tells the client, and nobody else, that staff hide the gig (A6)", async () => {
  mockJob = job({ is_mine: true, hidden: true });
  await show();
  expect(screen.getByText(/^Gigssy is checking this gig/)).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Boost this gig" })).toBeNull();
  await cleanup();
  mockJob = job({ is_mine: false, hidden: true });
  await show();
  expect(screen.queryByText(/^Gigssy is checking/)).toBeNull();
});

describe("sharing a gig", () => {
  it("opens the share sheet with what everyone sees, and no address", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction" } as never);
    mockJob = job({ is_mine: true, address: "12, 5th Cross" });
    await show();
    await fireEvent.press(screen.getByRole("button", { name: "Share" }));
    const { message } = share.mock.calls[0][0] as { message: string };
    expect(message).toContain("Event registration desk");
    expect(message).toContain("Where: Indiranagar");
    expect(message).toContain("₹800");
    expect(message).not.toContain("5th Cross");
    share.mockRestore();
  });

  it.each([{ status: "completed" }, { hidden: true, is_mine: true }, { is_mine: true, public_from: "2099-01-01T00:00:00Z" }])(
    "has no share button for a gig others can't find: %j",
    async (over) => {
      mockJob = job(over);
      await show();
      expect(screen.queryByRole("button", { name: "Share" })).toBeNull();
    }
  );
});

it("Post again: on my own gig once it is over, never for the worker", async () => {
  mockJob = job({ is_mine: true, status: "expired" });
  await show();
  await fireEvent.press(screen.getByRole("button", { name: "Post again" }));
  expect(mockPush).toHaveBeenCalledWith("/jobs/new?again=job-1");
  await screen.unmount();
  mockJob = job({ is_mine: true, status: "open" });
  await show();
  expect(screen.queryByRole("button", { name: "Post again" })).toBeNull();
  await screen.unmount();
  mockJob = job({ status: "completed" });
  await show();
  expect(screen.queryByRole("button", { name: "Post again" })).toBeNull();
});
