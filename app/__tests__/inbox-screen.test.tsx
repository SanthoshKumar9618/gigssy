import React from "react";
import { StyleSheet } from "react-native";
import { render, screen } from "@testing-library/react-native";
import InboxScreen from "../app/inbox";
import { colors } from "../src/theme/tokens";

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

it("marks unread alerts with a New pill and a soft teal fill (cards have no border in v2)", async () => {
  mockItems = [item("a", false), item("b", true)];
  await render(<InboxScreen />);
  expect(screen.getAllByText("New")).toHaveLength(1);
  // The card is the nearest ancestor with a background; walk up from the title.
  const cardBg = (title: string) => {
    let node = screen.getByText(title).parent;
    while (node && !StyleSheet.flatten(node.props.style)?.backgroundColor) node = node.parent;
    return StyleSheet.flatten(node?.props.style).backgroundColor;
  };
  expect(cardBg("Alert a")).toBe(colors.tealSoft);
  expect(cardBg("Alert b")).toBe(colors.surface);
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
