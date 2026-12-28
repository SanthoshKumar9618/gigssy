/** Redesign 6.5: the saved gigs page, the heart, and what the filters send. */
import React from "react";
import { Alert } from "react-native";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import SavedGigsScreen from "../app/saved";
import { SaveButton } from "../src/components/SaveButton";
import { filterCount, filterQuery } from "../src/lib/gigFilters";
import { inboxTarget } from "../src/lib/notifications";

const mockRouter = { push: jest.fn(), navigate: jest.fn() };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter }));
const mockApi = { put: jest.fn(), delete: jest.fn() };
jest.mock("../src/api/instance", () => ({
  api: { put: (...a: unknown[]) => mockApi.put(...a), delete: (...a: unknown[]) => mockApi.delete(...a) },
}));
let mockSaved: Record<string, unknown>;
jest.mock("../src/api/queries", () => ({
  queryKeys: { saved: ["me", "saved-jobs"], job: (id: string) => ["job", id] },
  useSavedGigs: () => mockSaved,
}));

const GIG = {
  job_id: "j1",
  title: "Maths tuition for class 8",
  category: "tuition",
  pay_paise: 50_000,
  pay_unit: "hour",
  area_label: "Jayanagar",
  status: "open",
  starts_at: "2099-01-15T10:00:00Z",
  saved_at: "2026-12-23T06:00:00Z",
};
const ok = (data: unknown) => ({ isPending: false, isError: false, isFetching: false, isRefetching: false, data, refetch: jest.fn() });

let invalidated: unknown[];
async function page(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  invalidated = [];
  jest.spyOn(client, "invalidateQueries").mockImplementation(async (f) => void invalidated.push(f?.queryKey));
  await render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockApi.put.mockResolvedValue(undefined);
  mockApi.delete.mockResolvedValue(undefined);
  mockSaved = ok([GIG]);
});

describe("Saved gigs", () => {
  it("opens a gig, and takes one out with its heart", async () => {
    await page(<SavedGigsScreen />);
    expect(screen.getByText(/2 hours before a saved gig starts/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: /^Maths tuition for class 8, ₹500/ }));
    expect(mockRouter.push).toHaveBeenCalledWith("/jobs/j1");
    await fireEvent.press(screen.getByRole("button", { name: "Remove from saved: Maths tuition for class 8" }));
    await waitFor(() => expect(invalidated).toEqual([["me", "saved-jobs"], ["job", "j1"]]));
    expect(mockApi.delete).toHaveBeenCalledWith("/v1/me/saved-jobs/{job_id}", { path: { job_id: "j1" } });
  });

  it("says what became of a closed gig and that it will leave the list", async () => {
    mockSaved = ok([{ ...GIG, status: "cancelled" }]);
    await page(<SavedGigsScreen />);
    expect(screen.getByText(/^Cancelled · leaves this list a day after it closed$/i)).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: /Remove from saved/ })).toBeNull();
  });

  it("has an empty and an error state", async () => {
    mockSaved = ok([]);
    await page(<SavedGigsScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Find gigs" }));
    expect(mockRouter.navigate).toHaveBeenCalledWith("/(tabs)/feed");
    const refetch = jest.fn();
    mockSaved = { ...ok(undefined), isError: true, error: new Error("No internet"), refetch };
    await page(<SavedGigsScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalled();
  });
});

describe("The heart on the gig page", () => {
  it("turns at once, and turns back with the reason when saving fails", async () => {
    let fail: (e: Error) => void = () => undefined;
    mockApi.put.mockReturnValue(new Promise((_ok, no) => (fail = no)));
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    await page(<SaveButton jobId="j1" saved={false} />);
    await fireEvent.press(screen.getByRole("button", { name: "Save this gig" }));
    expect(mockApi.put).toHaveBeenCalledWith("/v1/me/saved-jobs/{job_id}", { path: { job_id: "j1" } });
    expect(await screen.findByRole("button", { name: "Remove from saved" })).toBeDisabled();
    await act(async () => fail(new Error("offline")));
    expect(await screen.findByRole("button", { name: "Save this gig" })).toBeEnabled();
    expect(alert).toHaveBeenCalledWith("Couldn't save the gig", expect.any(String));
  });
});

it("sends only the filters that are on, and counts them", () => {
  const none = { categories: [], radiusKm: 10, starts: null, minPay: null };
  expect(filterQuery(none)).toEqual({});
  expect(filterCount(none, 10)).toBe(0);
  const all = { categories: ["tuition", "delivery"], radiusKm: 5, starts: "week" as const, minPay: 500 };
  expect(filterQuery(all)).toEqual({ category: "delivery,tuition", starts: "week", min_pay_paise: 50_000 });
  expect(filterCount(all, 10)).toBe(4);
});

it("opens the gig from its reminder", () => {
  expect(inboxTarget({ type: "saved_gig_soon", data: { job_id: "j1" } })).toBe("/jobs/j1");
});
