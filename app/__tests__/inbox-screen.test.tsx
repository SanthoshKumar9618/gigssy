import React from "react";
import { render, screen } from "@testing-library/react-native";
import InboxScreen from "../app/inbox";

const mockPost = jest.fn(() => Promise.resolve({}));
let mockItems: unknown[];

jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }) }));
jest.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: jest.fn() }) }));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("../src/api/client", () => ({ friendlyMessage: (e: Error) => e.message }));
jest.mock("../src/api/instance", () => ({ api: { post: (...a: unknown[]) => mockPost(...(a as [])) } }));
jest.mock("../src/api/queries", () => ({
  queryKeys: { inbox: ["inbox"] },
  useInbox: () => ({
    isPending: false,
    isError: false,
    isRefetching: false,
    isFetching: false,
    data: { items: mockItems },
    refetch: jest.fn(),
  }),
}));

const item = (id: string, read: boolean) => ({
  id,
  type: "job_posted",
  title: `Alert ${id}`,
  body: "A gig near you",
  data: {},
  read,
  created_at: null,
});

beforeEach(() => mockPost.mockClear());

it("marks new alerts with a dot, and keeps it for this visit after the server has them as read", async () => {
  mockItems = [item("a", false), item("b", true)];
  const { rerender } = await render(<InboxScreen />);
  expect(screen.getAllByLabelText("New")).toHaveLength(1);
  mockItems = [item("a", true), item("b", true)];
  await rerender(<InboxScreen />);
  expect(screen.getAllByLabelText("New")).toHaveLength(1);
});

it("tells the server which alerts were seen", async () => {
  mockItems = [item("a", false), item("b", true), item("c", false)];
  await render(<InboxScreen />);
  expect(mockPost).toHaveBeenCalledWith("/v1/inbox/read", { body: { item_ids: ["a", "c"] } });
});

it("U5: groups alerts into Today and Earlier", async () => {
  const now = new Date().toISOString();
  mockItems = [
    { ...item("a", true), created_at: now },
    { ...item("b", true), created_at: "2026-01-02T04:30:00Z" },
  ];
  await render(<InboxScreen />);
  expect(screen.getByText("Today")).toBeTruthy();
  expect(screen.getByText("Earlier")).toBeTruthy();
});
