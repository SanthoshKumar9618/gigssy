import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import ChatThreadScreen from "../app/chat/[conversationId]";
import {
  addPending,
  hasMaskedContact,
  markFailed,
  removePending,
  threadRows,
  unreadBadge,
} from "../src/lib/chatOutbox";

const mockPost = jest.fn();
const mockPush = jest.fn();
const mockSetQueryData = jest.fn();
let mockMessages: unknown[];
let mockRole = "freelancer";
let mockKey = 0;

jest.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ conversationId: "c1" }),
  useRouter: () => ({ push: mockPush }),
}));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn(), setQueryData: mockSetQueryData }),
}));
jest.mock("../src/api/instance", () => ({ api: { post: (...a: unknown[]) => mockPost(...a) } }));
jest.mock("../src/api/client", () => ({
  friendlyMessage: (e: Error) => e.message,
  makeIdempotencyKey: () => `key-${++mockKey}`,
}));
jest.mock("../src/api/queries", () => ({
  queryKeys: { conversations: ["conversations"], messages: (id: string) => ["conversations", id, "messages"] },
  useMe: () => ({ isPending: false, data: { user_id: "me" } }),
  useMessages: () => ({ isPending: false, isError: false, data: mockMessages }),
  usePublicProfile: () => ({ data: undefined }), // U5: the header avatar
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
  mockKey = 0;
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
      expect.objectContaining({ body: { body: "Reaching at 9", client_msg_id: "key-1" } }),
    );
    resolve(msg("m9", "Reaching at 9", "me", "key-1"));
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
    expect(sends.map(([, o]) => (o as { body: { client_msg_id: string } }).body.client_msg_id)).toEqual(["key-1", "key-1"]);
  });

  it("explains masking and offers the worker the unlock", async () => {
    mockMessages = [msg("m1", "my number is [phone hidden until unlock]")];
    mockPost.mockResolvedValue(undefined);
    await render(<ChatThreadScreen />);
    expect(screen.getByText(/hidden until the contact is unlocked/)).toBeTruthy();
    await fireEvent.press(screen.getByText("Unlock contact"));
    expect(mockPush).toHaveBeenCalledWith("/unlock/a1?jobId=j1");
  });

  it("doesn't offer the client an unlock (only the worker pays)", async () => {
    mockRole = "client";
    mockMessages = [msg("m1", "my number is [phone hidden until unlock]")];
    mockPost.mockResolvedValue(undefined);
    await render(<ChatThreadScreen />);
    expect(screen.getByText(/hidden until the contact is unlocked/)).toBeTruthy();
    expect(screen.queryByText("Unlock contact")).toBeNull();
    // U5: name and role on two lines in the header card, with a way to the gig.
    expect(screen.getByText("Rohan S")).toBeTruthy();
    expect(screen.getByText("Worker")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Gig" })).toBeTruthy();
  });
});
