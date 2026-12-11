import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import MyGigsScreen from "../app/(tabs)/post";

const mockPush = jest.fn();
let mockJobs: Record<string, unknown>;

jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush, replace: jest.fn() }) }));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("../src/api/client", () => ({ friendlyMessage: (e: Error) => e.message }));
jest.mock("../src/api/queries", () => ({ useMyJobs: () => mockJobs, useInbox: () => ({ data: { items: [] } }) }));
jest.mock("../src/state/RoleContext", () => ({
  useRoleMode: () => ({ mode: "client", setMode: jest.fn(), toggleMode: jest.fn() }),
}));

const job = (job_id: string, title: string, status: string, over: Record<string, unknown> = {}) => ({
  job_id,
  title,
  status,
  urgency: "normal",
  slots: 2,
  filled_slots: 1,
  interested: 3,
  pending: 0,
  unlocked: 1,
  area_label: "Indiranagar",
  starts_at: "2026-12-06T03:30:00Z",
  ...over,
});

function loaded(data: unknown[]) {
  return { isPending: false, isError: false, isRefetching: false, isFetching: false, data, refetch: jest.fn() };
}

beforeEach(() => mockPush.mockReset());

it("has the My gigs header with the role switch on the client side", async () => {
  mockJobs = loaded([]);
  await render(<MyGigsScreen />);
  expect(screen.getByText("My gigs")).toBeTruthy();
  expect(screen.getByRole("radio", { name: "Need help" })).toBeSelected();
  expect(screen.getByRole("button", { name: "Alerts" })).toBeTruthy();
});

it("shows active posts first and past ones behind the Past filter", async () => {
  mockJobs = loaded([job("a", "Desk staff", "open"), job("b", "Old move", "completed")]);
  await render(<MyGigsScreen />);
  expect(screen.getByText("Desk staff")).toBeTruthy();
  expect(screen.queryByText("Old move")).toBeNull();
  // U2: numbers instead of one sentence; the sentence stays for screen readers.
  expect(screen.getByLabelText("1 of 2 filled • 3 applied")).toBeTruthy();
  expect(screen.getByText("1/2")).toBeTruthy();
  expect(screen.getByText(/· Indiranagar$/)).toBeTruthy();

  await fireEvent.press(screen.getByText("Past"));
  expect(screen.getByText("Old move")).toBeTruthy();
  expect(screen.getByText("Completed")).toBeTruthy();
  expect(screen.queryByText("Desk staff")).toBeNull();
});

it("opens a post; posting lives in the dock, and in the empty state for a new client", async () => {
  mockJobs = loaded([job("a", "Desk staff", "open")]);
  const { unmount } = await render(<MyGigsScreen />);
  await fireEvent.press(screen.getByText("Desk staff"));
  expect(mockPush).toHaveBeenCalledWith("/jobs/a");
  expect(screen.queryByText("Post a new gig")).toBeNull();
  await unmount();

  mockJobs = loaded([]);
  await render(<MyGigsScreen />);
  await fireEvent.press(screen.getByRole("button", { name: "Post a new gig" }));
  expect(mockPush).toHaveBeenCalledWith("/jobs/new");
});

describe("U2: needs your decision", () => {
  it("puts the open gig with the most people waiting on top, with an amber review button", async () => {
    mockJobs = loaded([
      job("a", "Desk staff", "open", { pending: 1 }),
      job("b", "Stage crew", "open", { pending: 3 }),
      job("c", "Full gig", "filled", { pending: 5 }), // filled: no decision asked
    ]);
    await render(<MyGigsScreen />);
    expect(screen.getByText("Needs your decision")).toBeTruthy();
    expect(screen.getByText("3 people want “Stage crew”")).toBeTruthy();
    expect(screen.getByText("1 more gig has people waiting")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Review applicants" }));
    expect(mockPush).toHaveBeenCalledWith("/jobs/b");
  });

  it("says '1 person' for one, and shows no card when nobody waits", async () => {
    mockJobs = loaded([job("a", "Desk staff", "open", { pending: 1 })]);
    const { unmount } = await render(<MyGigsScreen />);
    expect(screen.getByText("1 person wants “Desk staff”")).toBeTruthy();
    await unmount();

    mockJobs = loaded([job("a", "Desk staff", "open", { pending: 0 })]);
    await render(<MyGigsScreen />);
    expect(screen.queryByText("Needs your decision")).toBeNull();
  });

  it("offers a boost on an open gig nobody has applied to", async () => {
    mockJobs = loaded([job("a", "Welcome desk", "open", { interested: 0, filled_slots: 0, unlocked: 0 })]);
    await render(<MyGigsScreen />);
    expect(screen.getByText("No applicants yet")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Boost this gig" }));
    expect(mockPush).toHaveBeenCalledWith("/boost/a");
  });

  it("counts the gigs in the chosen filter", async () => {
    mockJobs = loaded([job("a", "Desk staff", "open"), job("b", "Stage crew", "open")]);
    await render(<MyGigsScreen />);
    expect(screen.getByText("2 gigs")).toBeTruthy();
  });
});

it("tells a new client they haven't posted, and a filter that it is empty", async () => {
  mockJobs = loaded([]);
  const { unmount } = await render(<MyGigsScreen />);
  expect(screen.getByText("You haven't posted a gig")).toBeTruthy();
  await unmount();

  mockJobs = loaded([job("b", "Old move", "expired")]);
  await render(<MyGigsScreen />);
  expect(screen.getByText("No active gigs")).toBeTruthy();
});

it("shows the real error with a retry", async () => {
  mockJobs = { isPending: false, isError: true, isFetching: false, error: new Error("Network down"), refetch: jest.fn() };
  await render(<MyGigsScreen />);
  expect(screen.getByText("Network down")).toBeTruthy();
});
