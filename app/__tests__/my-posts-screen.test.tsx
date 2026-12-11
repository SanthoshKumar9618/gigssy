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

const job = (job_id: string, title: string, status: string) => ({
  job_id,
  title,
  status,
  urgency: "normal",
  slots: 2,
  filled_slots: 1,
  interested: 3,
  starts_at: "2026-12-06T03:30:00Z",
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
  expect(screen.getByText("1 of 2 filled • 3 applied")).toBeTruthy();

  await fireEvent.press(screen.getByText("Past"));
  expect(screen.getByText("Old move")).toBeTruthy();
  expect(screen.getByText("Completed")).toBeTruthy();
  expect(screen.queryByText("Desk staff")).toBeNull();
});

it("opens a post and the post form", async () => {
  mockJobs = loaded([job("a", "Desk staff", "open")]);
  await render(<MyGigsScreen />);
  await fireEvent.press(screen.getByText("Desk staff"));
  expect(mockPush).toHaveBeenCalledWith("/jobs/a");
  await fireEvent.press(screen.getByText("Post a new gig"));
  expect(mockPush).toHaveBeenCalledWith("/jobs/new");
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
