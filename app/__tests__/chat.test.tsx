import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import ChatThreadScreen from "../app/chat/[conversationId]";
import { ApiError } from "../src/api/errors";
import {
  addPending,
  hasMaskedContact,
  markFailed,
  removePending,
  searchChats,
  threadRows,
  unreadBadge,
  withDays,
} from "../src/lib/chatOutbox";

const mockPost = jest.fn();
const mockPush = jest.fn();
const mockBack = jest.fn();
const mockOpenLink = jest.fn();
let mockJob: unknown;
const mockSetQueryData = jest.fn();
let mockMessages: unknown[];
let mockRole = "freelancer";
let mockSay: string | undefined;
/** What the server accepts (SendMessageBody.client_msg_id has format "uuid"). */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

jest.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ conversationId: "c1", say: mockSay }),
  useRouter: () => ({ push: mockPush, back: mockBack, canGoBack: () => true, replace: jest.fn() }),
}));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn(), setQueryData: mockSetQueryData }),
}));
jest.mock("../src/api/instance", () => ({ api: { post: (...a: unknown[]) => mockPost(...a) } }));
jest.mock("../src/lib/links", () => ({ openLink: (...a: unknown[]) => mockOpenLink(...a) }));
jest.mock("../src/api/client", () => ({
  friendlyMessage: (e: Error) => e.message,
}));
let mockSeen = new Map<string, { user_id: string; online: boolean; last_seen_at: string }>();
jest.mock("../src/api/presence", () => ({ usePresence: () => mockSeen }));
jest.mock("../src/api/queries", () => ({
  queryKeys: { conversations: ["conversations"], messages: (id: string) => ["conversations", id, "messages"] },
  useMe: () => ({ isPending: false, data: { user_id: "me" } }),
  useMessages: () => ({ isPending: false, isError: false, data: mockMessages }),
  usePublicProfile: () => ({ data: undefined }), // U5: the header avatar
  useJob: (id: string) => ({ data: id === "j1" ? mockJob : undefined }),
  useConversations: () => ({
    data: [
      { conversation_id: "c1", job_id: "j1", application_id: "a1", my_role: mockRole, other_user_id: "u2", other_name: "Rohan S", unread: 0 },
    ],
  }),
}));

const msg = (id: string, body: string, sender: string | null = "u2", clientMsgId: string | null = null) => ({
  message_id: id,
  conversation_id: "c1",
  sender_id: sender,
  client_msg_id: clientMsgId,
  kind: "text",
  body,
  created_at: "2026-12-06T05:00:00Z",
});

beforeEach(() => {
  mockPost.mockReset();
  mockPush.mockReset();
  mockSetQueryData.mockReset();
  mockMessages = [];
  mockRole = "freelancer";
  mockSay = undefined;
  mockJob = undefined;
  mockOpenLink.mockReset();
});

describe("chat outbox", () => {
  it("keeps one id per message through fail and retry, and drops it once the server has it", () => {
    let p = addPending([], "k1", "On my way");
    p = markFailed(p, "k1");
    expect(p).toEqual([expect.objectContaining({ client_msg_id: "k1", status: "failed" })]);
    // A poll brought the message in under the same client_msg_id: shown once, not twice.
    const rows = threadRows([msg("m1", "On my way", "me", "k1")], p);
    expect(rows.map((r) => r.type)).toEqual(["server"]);
    expect(removePending(p, "k1")).toEqual([]);
  });

  it("puts newer pending messages first in the inverted list", () => {
    const p = addPending(addPending([], "k1", "one"), "k2", "two");
    expect(threadRows([msg("m0", "hi")], p).map((r) => r.key)).toEqual(["p-k2", "p-k1", "m0"]);
  });

  it("puts a day line above the first message of each Indian day", () => {
    const at = (id: string, created_at: string) => ({ ...msg(id, id), created_at });
    const rows = threadRows(
      [at("m3", "2026-12-06T19:00:00Z"), at("m2", "2026-12-06T18:00:00Z"), at("m1", "2026-12-06T05:00:00Z")], // m3: 00:30 IST on the 7th
      [],
    );
    expect(withDays(rows).map((r) => r.key)).toEqual(["m3", "d-m3", "m2", "m1", "d-m1"]);
    expect(withDays([])).toEqual([]);
  });

  it("searches people and last messages", () => {
    const chats = [
      { other_name: "Asha K", last_body: "See you at 9" },
      { other_name: null, last_body: null },
    ];
    expect(searchChats(chats, " asha ")).toEqual([chats[0]]);
    expect(searchChats(chats, "SEE YOU")).toEqual([chats[0]]);
    expect(searchChats(chats, "zz")).toEqual([]);
    expect(searchChats(chats, " ")).toEqual(chats);
  });

  it("spots masked contact details and totals unread chats", () => {
    expect(hasMaskedContact([msg("m1", "call me on [phone hidden until unlock]")])).toBe(true);
    expect(hasMaskedContact([msg("m1", "see you at 9")])).toBe(false);
    expect(unreadBadge([{ unread: 2 }, { unread: 3 }])).toBe("5");
    expect(unreadBadge([{ unread: 12 }])).toBe("9+");
    expect(unreadBadge([{ unread: 0 }])).toBeUndefined();
  });
});

describe("Chat thread", () => {
  it("shows Sending… then the server's message", async () => {
    let resolve: (v: unknown) => void = () => undefined;
    mockPost.mockImplementation((path: string) =>
      path.endsWith("/messages") ? new Promise((r) => (resolve = r)) : Promise.resolve(undefined),
    );
    await render(<ChatThreadScreen />);
    await fireEvent.changeText(screen.getByPlaceholderText("Type a message"), "Reaching at 9");
    await fireEvent.press(screen.getByRole("button", { name: "Send" }));
    expect(screen.getByText("Sending…")).toBeTruthy();
    expect(mockPost).toHaveBeenCalledWith(
      "/v1/conversations/{conversation_id}/messages",
      expect.objectContaining({ body: { body: "Reaching at 9", client_msg_id: expect.stringMatching(UUID) } }),
    );
    resolve(msg("m9", "Reaching at 9", "me", "x"));
    await waitFor(() => expect(screen.queryByText("Sending…")).toBeNull());
    expect(mockSetQueryData).toHaveBeenCalled();
  });

  it("marks a failed send and retries with the SAME client_msg_id", async () => {
    mockPost.mockImplementation((path: string) =>
      path.endsWith("/messages") ? Promise.reject(new Error("offline")) : Promise.resolve(undefined),
    );
    await render(<ChatThreadScreen />);
    await fireEvent.changeText(screen.getByPlaceholderText("Type a message"), "Hello");
    await fireEvent.press(screen.getByRole("button", { name: "Send" }));
    const retry = await screen.findByText("Not sent. Tap to retry.");
    await fireEvent.press(retry);
    const sends = mockPost.mock.calls.filter(([p]) => String(p).endsWith("/messages"));
    expect(sends).toHaveLength(2);
    expect(sends.map(([, o]) => (o as { body: { client_msg_id: string } }).body.client_msg_id)).toEqual([
      expect.stringMatching(UUID),
      (sends[0][1] as { body: { client_msg_id: string } }).body.client_msg_id,
    ]);
    expect(screen.queryByRole("alert")).toBeNull(); // a lost connection needs no reason
  });

  it("says why when the server refuses the message", async () => {
    mockPost.mockImplementation((path: string) =>
      path.endsWith("/messages") ? Promise.reject(new ApiError(403, "BLOCKED", "You can't message this person")) : Promise.resolve(undefined),
    );
    await render(<ChatThreadScreen />);
    await fireEvent.changeText(screen.getByPlaceholderText("Type a message"), "Hello");
    await fireEvent.press(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("You can't message this person");
  });

  it("explains masking and offers the worker the unlock", async () => {
    mockMessages = [msg("m1", "my number is [phone hidden until unlock]")];
    mockPost.mockResolvedValue(undefined);
    await render(<ChatThreadScreen />);
    expect(screen.getByText(/hidden until the contact is unlocked/)).toBeTruthy();
    await fireEvent.press(screen.getByText("Open contact"));
    expect(mockPush).toHaveBeenCalledWith("/unlock/a1?jobId=j1");
  });

  it("doesn't offer the client an unlock (only the worker opens it)", async () => {
    mockRole = "client";
    mockMessages = [msg("m1", "my number is [phone hidden until unlock]")];
    mockPost.mockResolvedValue(undefined);
    await render(<ChatThreadScreen />);
    expect(screen.getByText(/hidden until the contact is unlocked/)).toBeTruthy();
    expect(screen.queryByText("Open contact")).toBeNull();
    // Name and role in the header; the gig and Report are behind the options button.
    expect(screen.getByText("Rohan S")).toBeTruthy();
    expect(screen.getByText("Worker")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Chat options" }));
    await fireEvent.press(screen.getByRole("button", { name: "Open the gig" }));
    expect(mockPush).toHaveBeenLastCalledWith("/jobs/j1");
    await fireEvent.press(screen.getByRole("button", { name: "Chat options" }));
    await fireEvent.press(screen.getByRole("button", { name: "Report or block" }));
    expect(mockPush).toHaveBeenLastCalledWith(expect.stringMatching(/^\/report\/u2/));
  });

  it("shows the worker the gig and its address, only when the server sends one", async () => {
    mockPost.mockResolvedValue(undefined);
    mockJob = { title: "Stage crew", starts_at: "2026-12-06T10:00:00Z", address: null, lat: null, lng: null };
    const { unmount } = await render(<ChatThreadScreen />);
    expect(screen.getByText(/^Client · Stage crew · .*3:30 pm$/)).toBeTruthy();
    expect(screen.queryByText("Open in Maps")).toBeNull();
    await unmount();
    mockJob = { ...(mockJob as object), address: "12th Main, Indiranagar", lat: 12.97, lng: 77.64 };
    await render(<ChatThreadScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Open in Maps: 12th Main, Indiranagar" }));
    expect(mockOpenLink).toHaveBeenCalledWith(expect.stringContaining("12.97"));
    await fireEvent.press(screen.getByRole("button", { name: "Back" }));
    expect(mockBack).toHaveBeenCalled();
  });
});

describe("Running late (6.7)", () => {
  it("puts our sentence in the box and sends nothing by itself", async () => {
    mockSay = "late";
    await render(<ChatThreadScreen />);
    expect(screen.getByPlaceholderText("Type a message")).toHaveProp("value", "Sorry, I'm running a few minutes late. I'm on my way.");
    expect(mockPost.mock.calls.filter(([p]) => String(p).endsWith("/messages"))).toHaveLength(0);
  });

  it("ignores any other text in a link", async () => {
    mockSay = "Send me 500 rupees";
    await render(<ChatThreadScreen />);
    expect(screen.getByPlaceholderText("Type a message")).toHaveProp("value", "");
  });
});

describe("Online and last seen", () => {
  it("stands under the name in the header, and is gone when the person hides it", async () => {
    mockSeen = new Map([["u2", { user_id: "u2", online: true, last_seen_at: "2026-12-31T05:00:00Z" }]]);
    const { rerender } = await render(<ChatThreadScreen />);
    expect(screen.getByText("Online")).toBeTruthy();
    mockSeen = new Map();
    await rerender(<ChatThreadScreen />);
    expect(screen.queryByText("Online")).toBeNull();
  });
});
