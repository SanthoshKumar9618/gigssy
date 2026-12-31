import React from "react";
import { Alert } from "react-native";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useMyPresence, usePresence } from "../src/api/presence";
import { PresenceLine } from "../src/components/PresenceLine";
import { presenceText } from "../src/lib/presence";
import { colors } from "../src/theme/tokens";

const mockGet = jest.fn();
const mockPut = jest.fn();
jest.mock("../src/api/instance", () => ({ api: { get: (...a: unknown[]) => mockGet(...a), put: (...a: unknown[]) => mockPut(...a) } }));
jest.mock("../src/api/client", () => ({ friendlyMessage: (e: Error) => e.message }));
jest.mock("../src/auth/SessionContext", () => ({ useSession: () => ({ status: "signedIn" }) }));

const at = (iso: string, online = false) => ({ user_id: "u1", online, last_seen_at: iso });

let client: QueryClient;
const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
beforeEach(() => {
  jest.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
});
afterEach(() => client.clear());

describe("the words", () => {
  const now = new Date("2026-12-31T10:00:00Z"); // 3:30 pm in India
  it.each([
    [at("2026-12-31T09:59:40Z", true), "Online"],
    [at("2026-12-31T09:30:00Z"), "Last seen 3:00 pm"],
    [at("2026-12-30T09:30:00Z"), "Last seen Yesterday, 3:00 pm"],
    [at("2026-12-03T09:30:00Z"), "Last seen 3 Dec"],
  ])("%j -> %s", (p, words) => expect(presenceText(p, now)).toBe(words));
});

describe("the dot", () => {
  const dot = () => JSON.stringify(screen.toJSON());
  it("is green for online, red for offline, and not there when the person hides it", async () => {
    const { rerender } = await render(<PresenceLine presence={at("2026-12-31T09:30:00Z", true)} />);
    expect(dot()).toContain(colors.online);
    await rerender(<PresenceLine presence={at("2026-12-03T09:30:00Z")} />);
    expect(dot()).toContain(colors.coral);
    expect(screen.getByText(/^Last seen/)).toBeTruthy();
    await rerender(<PresenceLine presence={undefined} />);
    expect(screen.toJSON()).toBeNull();
  });
});

describe("asking the server", () => {
  it("asks once for the whole page, each person once", async () => {
    mockGet.mockResolvedValue([at("2026-12-31T09:30:00Z", true)]);
    const { result } = await renderHook(() => usePresence(["u2", "u1", "u2"]), { wrapper });
    await waitFor(() => expect(result.current.get("u1")?.online).toBe(true));
    expect(result.current.get("u2")).toBeUndefined();
    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(mockGet.mock.calls[0][1].query).toEqual({ user_ids: ["u1", "u2"] });
  });

  it("asks nothing for an empty page", async () => {
    await renderHook(() => usePresence(undefined), { wrapper });
    expect(mockGet).not.toHaveBeenCalled();
  });

  it("does not leave Online standing when a refresh fails", async () => {
    mockGet.mockResolvedValueOnce([at("2026-12-31T09:30:00Z", true)]).mockRejectedValue(new Error("down"));
    const { result } = await renderHook(() => usePresence(["u1"]), { wrapper });
    await waitFor(() => expect(result.current.size).toBe(1));
    await act(async () => void (await client.refetchQueries()));
    await waitFor(() => expect(result.current.size).toBe(0));
  });
});

describe("my switch", () => {
  it("saves, and goes back when saving fails", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    mockGet.mockResolvedValue({ visible: true });
    mockPut.mockResolvedValueOnce({ visible: false }).mockRejectedValueOnce(new Error("No connection"));
    const { result } = await renderHook(() => useMyPresence(), { wrapper });
    await waitFor(() => expect(result.current.visible).toBe(true));
    await act(async () => result.current.save(false));
    expect(mockPut).toHaveBeenCalledWith("/v1/me/presence", { body: { visible: false } });
    await waitFor(() => expect(result.current.visible).toBe(false));
    await act(async () => result.current.save(true));
    await waitFor(() => expect(alert).toHaveBeenCalledWith("Your choice wasn't saved", "No connection"));
    expect(result.current.visible).toBe(false);
  });
});
