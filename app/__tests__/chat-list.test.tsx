import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import ChatListScreen from "../app/(tabs)/chat";

const mockPush = jest.fn();
let mockHeader: { headerRight?: () => React.ReactElement } = {};
const mockNavigation = { setOptions: (o: typeof mockHeader) => (mockHeader = o) };
let mockChats: unknown[];

jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush }), useNavigation: () => mockNavigation }));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("../src/api/client", () => ({ friendlyMessage: (e: Error) => e.message }));
let mockSeen = new Map<string, { user_id: string; online: boolean; last_seen_at: string }>();
jest.mock("../src/api/presence", () => ({ usePresence: () => mockSeen }));
jest.mock("../src/api/queries", () => ({
  useConversations: () => ({ isPending: false, isError: false, isRefetching: false, data: mockChats, refetch: jest.fn() }),
  usePublicProfile: () => ({ data: undefined }),
}));

const chat = (id: string, name: string, body: string, unread = 0) => ({
  conversation_id: id,
  job_id: "j1",
  application_id: null,
  last_message_at: "2026-12-06T05:00:00Z",
  my_role: "client",
  other_user_id: `u-${id}`,
  other_name: name,
  last_body: body,
  unread,
});

/** The tab's header is drawn by the layout, so the button given to it is drawn here. */
const page = () => (
  <>
    {mockHeader.headerRight?.() ?? null}
    <ChatListScreen />
  </>
);

beforeEach(() => {
  mockHeader = {};
});

it("opens a chat, and reads out how many messages are new", async () => {
  mockChats = [chat("c1", "Asha K", "On my way", 2)];
  await render(page());
  await fireEvent.press(screen.getByRole("button", { name: "Asha K, 2 new" }));
  expect(mockPush).toHaveBeenCalledWith("/chat/c1");
});

it("searches from the header, and closing brings every chat back", async () => {
  mockChats = [chat("c1", "Asha K", "On my way"), chat("c2", "Ravi M", "Thanks")];
  const { rerender } = await render(page());
  await rerender(page());
  await fireEvent.press(screen.getByRole("button", { name: "Search chats" }));
  await fireEvent.changeText(screen.getByPlaceholderText("Search chats"), "ravi");
  expect(screen.getByText("Ravi M")).toBeTruthy();
  expect(screen.queryByText("Asha K")).toBeNull();
  await fireEvent.changeText(screen.getByPlaceholderText("Search chats"), "zzz");
  expect(screen.getByText("No chats found")).toBeTruthy();
  await rerender(page());
  await fireEvent.press(screen.getByRole("button", { name: "Close" }));
  expect(screen.getByText("Asha K")).toBeTruthy();
});

it("has no search button while there is nothing to search", async () => {
  mockChats = [];
  await render(page());
  expect(mockHeader.headerRight).toBeUndefined();
  expect(screen.getByText("No chats yet")).toBeTruthy();
});

it("shows who is online and who was last seen when, and nothing for somebody who hides it", async () => {
  mockChats = [chat("c1", "Asha K", "On my way", 2), chat("c2", "Ravi M", "Thanks"), chat("c3", "Meena", "Ok")];
  mockSeen = new Map([
    ["u-c1", { user_id: "u-c1", online: true, last_seen_at: "2026-12-06T05:00:00Z" }],
    ["u-c2", { user_id: "u-c2", online: false, last_seen_at: "2026-12-03T05:00:00Z" }],
  ]);
  await render(page());
  expect(screen.getAllByText("Online")).toHaveLength(1);
  expect(screen.getAllByText(/^Last seen/)).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Asha K, Online, 2 new" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Meena" })).toBeTruthy();
  mockSeen = new Map();
});
