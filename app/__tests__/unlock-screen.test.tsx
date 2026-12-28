import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import UnlockScreen from "../app/unlock/[applicationId]";
import { ApiError } from "../src/api/errors";
import { alreadyUnlocked } from "../src/lib/unlock";

const mockPost = jest.fn();
const mockGet = jest.fn();
let mockJob: Record<string, unknown>;
const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockBack = jest.fn();
let mockCanGoBack = true;

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace, back: mockBack, canGoBack: () => mockCanGoBack }),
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
  },
  useJob: () => mockJob,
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
  mockPush.mockReset();
  mockReplace.mockReset();
  mockBack.mockReset();
  mockCanGoBack = true;
});

describe("unlock helpers", () => {
  it("knows when the contact is already open", () => {
    expect(alreadyUnlocked({ my_application_status: "unlocked" })).toBe(true);
    expect(alreadyUnlocked({ my_application_status: "completed" })).toBe(true);
    // M6a: seeing the address is not having paid.
    const sees = { my_application_status: "accepted", address: "12, 100 Feet Road", address_visible: true };
    expect(alreadyUnlocked(sees)).toBe(false);
    expect(alreadyUnlocked(undefined)).toBe(false);
  });
});

describe("Unlock screen", () => {
  it("says the contact is free and what opening it gives", async () => {
    mockJob = job();
    await render(<UnlockScreen />);
    expect(screen.getByText("Rohan S accepted you")).toBeTruthy();
    expect(screen.getByText("Exact address and map pin")).toBeTruthy();
    expect(screen.getByText(/There is no fee for a contact, even if your plan has ended/)).toBeTruthy();
    expect(screen.queryByText(/Pay|₹/)).toBeNull();
  });

  it("doesn't list an address the worker already sees", async () => {
    mockJob = job({ address: "12, 100 Feet Road", address_visible: true });
    await render(<UnlockScreen />);
    expect(screen.queryByText("Exact address and map pin")).toBeNull();
    expect(screen.queryByText(/see where to go/)).toBeNull();
    expect(screen.getByText("Phone numbers in chat")).toBeTruthy();
    expect(screen.getByText("Entrance photo, if the client added one")).toBeTruthy();
  });

  it("opens in one tap; a retry after a lost network uses the same key", async () => {
    mockJob = job();
    mockPost.mockRejectedValueOnce(apiError(0, "NETWORK_ERROR"));
    await render(<UnlockScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Open contact" }));
    expect(await screen.findByText(/No internet connection/)).toBeTruthy();
    mockPost.mockResolvedValueOnce({ order_id: "o5", gateway: "plan", amount_paise: 0, status: "paid", unlocked: true });
    await fireEvent.press(screen.getByRole("button", { name: "Open contact" }));
    expect(await screen.findByText("Unlocked")).toBeTruthy();
    expect(mockPost).toHaveBeenCalledWith("/v1/unlocks", expect.objectContaining({ body: { application_id: "app-1" } }));
    expect(mockPost.mock.calls[0][1].idempotencyKey).toBe(mockPost.mock.calls[1][1].idempotencyKey);
    expect(mockGet).not.toHaveBeenCalled(); // no bank, nothing to wait for
  });

  it("says why when the client hasn't accepted (any more)", async () => {
    mockJob = job();
    mockPost.mockRejectedValue(apiError(409, "NOT_ACCEPTED"));
    await render(<UnlockScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Open contact" }));
    expect(await screen.findByText("You can open the contact only after the client accepts you.")).toBeTruthy();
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
    await fireEvent.press(screen.getByRole("button", { name: "Open contact" }));
    expect(await screen.findByText("Unlocked")).toBeTruthy();
  });
});

describe("redesign step 4.5", () => {
  it("closes to where it came from, or to the gig when there is nothing to go back to", async () => {
    mockJob = job();
    await render(<UnlockScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Close" }));
    expect(mockBack).toHaveBeenCalledTimes(1);
    mockCanGoBack = false;
    await fireEvent.press(screen.getByRole("button", { name: "Close" }));
    expect(mockReplace).toHaveBeenCalledWith("/jobs/job-1");
  });
});

describe("unlock screen without the gig", () => {
  it("shows an error, not a button, when the gig can't be loaded", async () => {
    const refetch = jest.fn();
    mockJob = { isPending: false, isError: true, data: undefined, error: apiError(0, "NETWORK_ERROR"), refetch } as never;
    await render(<UnlockScreen />);
    expect(screen.queryByRole("button", { name: "Open contact" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "Back" }));
    expect(mockBack).toHaveBeenCalled();
  });
});
