import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import JobDetailScreen from "../app/jobs/[id]";
import { ApiError } from "../src/api/errors";

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockPost = jest.fn();
const mockRefetch = jest.fn();
let mockJob: Record<string, unknown>;
let mockMe: Record<string, unknown> | undefined;
let mockAvatars: Record<string, string | null>;
let mockPolice: Record<string, unknown> | undefined;

// U3: the sticky action bar reads the bottom safe-area inset.
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ id: "job-1" }),
  useRouter: () => ({ push: mockPush, replace: mockReplace, back: jest.fn() }),
}));
jest.mock("../src/api/instance", () => ({ api: { post: (...a: unknown[]) => mockPost(...a), get: jest.fn() } }));
jest.mock("../src/api/queries", () => ({
  queryKeys: {
    job: (id: string) => ["job", id],
    myApplications: ["me", "applications"],
    myJobs: ["me", "jobs"],
    applicants: (id: string) => ["job", id, "applicants"],
  },
  useJob: () => ({ isPending: false, isError: false, isRefetching: false, data: mockJob, refetch: mockRefetch }),
  usePendingRatings: () => ({ data: undefined }),
  usePoliceCheck: () => ({ data: mockPolice }),
  useMe: () => ({ data: mockMe, refetch: jest.fn() }),
  useMeta: () => ({
    data: {
      categories: [
        { code: "event_staff", name: "Event staff", requires_police_check: false, unlock_paise: 2900 },
        { code: "tuition", name: "Tuition", requires_police_check: true, unlock_paise: 4900 },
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
    ...over,
  };
}

async function show() {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  await render(
    <QueryClientProvider client={client}>
      <JobDetailScreen />
    </QueryClientProvider>
  );
}

const pressInterested = () => fireEvent.press(screen.getByRole("button", { name: "I'm interested" }));

beforeEach(() => {
  jest.clearAllMocks();
  mockJob = job();
  mockMe = { kyc_status: "verified", police_status: "none" };
  mockPolice = undefined;
  mockAvatars = { "user-rohan": "/v1/dev-storage/avatars/rohan.jpg" };
});

describe("Job detail: what a freelancer sees", () => {
  it("shows pay, time, area without the address, slots left and the poster", async () => {
    await show();
    expect(screen.getByText("Event registration desk")).toBeOnTheScreen();
    expect(screen.getByText("per day")).toBeOnTheScreen();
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

  it("marks categories that need a police check", async () => {
    mockJob = job({ category: "tuition" });
    mockMe = { kyc_status: "verified", police_status: "cleared" };
    await show();
    expect(screen.getByText("Police check needed")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "I'm interested" })).toBeOnTheScreen();
  });
});

describe("Job detail: applying", () => {
  it("sends the optional note and confirms", async () => {
    mockPost.mockResolvedValue({ application_id: "app-1", status: "pending" });
    await show();
    await fireEvent.changeText(screen.getByLabelText("Note to the client (optional)"), "  Can come by 9  ");
    await pressInterested();
    await waitFor(() => expect(screen.getByText(/Application sent/)).toBeOnTheScreen());
    expect(mockPost).toHaveBeenCalledWith(
      "/v1/jobs/{job_id}/applications",
      expect.objectContaining({ path: { job_id: "job-1" }, body: { note: "Can come by 9" } })
    );
  });

  it("sends the same idempotency key when the user retries after a network error", async () => {
    mockPost.mockRejectedValueOnce(new ApiError(0, "NETWORK_ERROR")).mockResolvedValueOnce({});
    await show();
    await pressInterested();
    await waitFor(() => expect(screen.getByText(/No internet connection/)).toBeOnTheScreen());
    await pressInterested();
    await waitFor(() => expect(mockPost).toHaveBeenCalledTimes(2));
    const [first, second] = mockPost.mock.calls.map((c) => c[1].idempotencyKey);
    expect(first).toBe(second);
  });
});

describe("Job detail: every refusal says why and offers the fix", () => {
  it("unverified: no button, 'Verify my ID' opens KYC", async () => {
    mockMe = { kyc_status: "none", police_status: "none" };
    await show();
    expect(screen.queryByRole("button", { name: "I'm interested" })).toBeNull();
    expect(screen.getByText("Verify your ID to apply")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Verify my ID" }));
    expect(mockPush).toHaveBeenCalledWith("/(auth)/kyc");
  });

  it("ID in review: says so and links to the status", async () => {
    mockMe = { kyc_status: "in_review", police_status: "none" };
    await show();
    expect(screen.getByText("Your ID is being checked")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Check status" })).toBeOnTheScreen();
  });

  it("police check needed: explains and opens the police verification screen", async () => {
    mockJob = job({ category: "tuition" });
    await show();
    expect(screen.getByText("This gig needs a police verification")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Get police verified" }));
    expect(mockPush).toHaveBeenCalledWith("/police-check");
  });

  it("police request already sent: says it is being checked, no second upload", async () => {
    mockJob = job({ category: "tuition" });
    mockPolice = { check_id: "p1", status: "requested" }; // badge still "none" until a reviewer decides
    await show();
    expect(screen.getByText("Your police verification is being checked")).toBeOnTheScreen();
  });

  it("expired police verification: asks to renew", async () => {
    mockJob = job({ category: "tuition" });
    mockMe = { kyc_status: "verified", police_status: "expired" };
    await show();
    expect(screen.getByText("Your police verification has expired")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Renew verification" })).toBeOnTheScreen();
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
    await pressInterested();
    await waitFor(() => expect(screen.getByText(title)).toBeOnTheScreen());
    expect(screen.queryByRole("button", { name: "I'm interested" })).toBeNull();
  });

  it("server says KYC is needed (stale badge): offers the KYC screen instead of jumping there", async () => {
    mockPost.mockRejectedValue(new ApiError(403, "KYC_REQUIRED"));
    await show();
    await pressInterested();
    await waitFor(() => expect(screen.getByText("Verify your ID to apply")).toBeOnTheScreen());
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("'Refresh' after ALREADY_APPLIED reloads the gig and asks again", async () => {
    mockPost.mockRejectedValue(new ApiError(409, "ALREADY_APPLIED"));
    await show();
    await pressInterested();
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

describe("Job detail: U3 layout", () => {
  it("explains the four steps with the real unlock price before applying", async () => {
    await show();
    expect(screen.getByText("How this gig works")).toBeOnTheScreen();
    expect(screen.getByText("Unlock the exact address and chat for ₹29. Only after you're accepted.")).toBeOnTheScreen();
  });

  it("keeps 'I'm interested' in the bottom bar with the address promise", async () => {
    await show();
    expect(screen.getByText("The exact address stays hidden until you're accepted and unlock.")).toBeOnTheScreen();
    expect(screen.getAllByRole("button", { name: "I'm interested" })).toHaveLength(1);
  });

  it("turns the bottom bar into the unlock button once accepted", async () => {
    mockJob = job({ my_application_id: "app-1", my_application_status: "accepted" });
    await show();
    await fireEvent.press(screen.getByRole("button", { name: "Unlock contact" }));
    expect(mockPush).toHaveBeenCalledWith("/unlock/app-1?jobId=job-1");
  });
});
