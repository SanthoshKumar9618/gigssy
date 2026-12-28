import React from "react";
import { Alert } from "react-native";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import BlockedScreen from "../app/blocked";
import ReportScreen from "../app/report/[userId]";
import { refreshAfterBlock, reportHref, reportProblem } from "../src/lib/safety";

const mockPost = jest.fn();
const mockDelete = jest.fn();
const mockReplace = jest.fn();
const mockInvalidate = jest.fn();
let mockBlocks: unknown[];

const mockSetOptions = jest.fn();
const mockNavigation = { setOptions: mockSetOptions };
jest.mock("expo-router", () => ({
  useNavigation: () => mockNavigation,
  useLocalSearchParams: () => ({ userId: "u2", name: "Rohan S", jobId: "j1" }),
  useRouter: () => ({ replace: mockReplace, push: jest.fn() }),
}));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("@tanstack/react-query", () => {
  const actual = jest.requireActual("@tanstack/react-query");
  return { ...actual, useQueryClient: () => ({ invalidateQueries: mockInvalidate }) };
});
jest.mock("../src/api/instance", () => ({
  api: { post: (...a: unknown[]) => mockPost(...a), delete: (...a: unknown[]) => mockDelete(...a) },
}));
jest.mock("../src/api/client", () => ({
  friendlyMessage: (e: Error) => e.message,
  makeIdempotencyKey: () => "report-key-1",
}));
jest.mock("../src/api/queries", () => ({
  useBlocks: () => ({ isPending: false, isError: false, data: mockBlocks }),
  usePublicProfile: () => ({ data: undefined }),
}));

function withClient(ui: React.ReactElement) {
  const { QueryClient, QueryClientProvider } = jest.requireActual("@tanstack/react-query");
  // gcTime Infinity: no clean-up timer left running, so Jest can exit.
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: Infinity } } });
  return <QueryClientProvider client={client}>{ui}</QueryClientProvider>;
}

/** Presses the button with this text in the last Alert shown. */
function pressAlert(text: string) {
  const buttons = (Alert.alert as jest.Mock).mock.calls.at(-1)[2] as { text: string; onPress?: () => void }[];
  buttons.find((b) => b.text === text)?.onPress?.();
}

beforeEach(() => {
  [mockPost, mockDelete, mockReplace, mockInvalidate].forEach((m) => m.mockReset());
  jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  mockBlocks = [];
});

describe("report and block rules", () => {
  it("needs a reason, and details for 'something else'", () => {
    expect(reportProblem(null, "")).toMatch(/Choose/);
    expect(reportProblem("other", "  ")).toMatch(/briefly/);
    expect(reportProblem("harassment", "")).toBeNull();
    expect(reportProblem("fraud", "x".repeat(1001))).toMatch(/1000/);
  });

  it("refreshes every list that could show the person, and builds the link", () => {
    const qc = { invalidateQueries: jest.fn() };
    refreshAfterBlock(qc);
    const keys = qc.invalidateQueries.mock.calls.map(([o]) => (o as { queryKey: string[] }).queryKey.join("/"));
    expect(keys).toEqual(expect.arrayContaining(["feed", "conversations", "job", "blocks"]));
    expect(reportHref("u2", "Rohan S", "j1")).toBe("/report/u2?name=Rohan+S&jobId=j1");
  });
});

describe("Report screen", () => {
  it("won't send without a reason; then reports with the gig and blocks too", async () => {
    mockPost.mockResolvedValue(undefined);
    await render(withClient(<ReportScreen />));
    await fireEvent.press(screen.getByText("Send report"));
    expect(screen.getByText("Choose what happened.")).toBeTruthy();
    expect(mockPost).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByText("Asked to pay outside Gigssy"));
    await fireEvent.press(screen.getByText("Send report"));
    await waitFor(() => expect(screen.getByText("Reported and blocked")).toBeTruthy());
    expect(mockPost).toHaveBeenNthCalledWith(1, "/v1/reports", {
      body: { reported_user_id: "u2", job_id: "j1", reason: "fee_bypass", details: null },
      idempotencyKey: "report-key-1",
    });
    expect(mockPost).toHaveBeenNthCalledWith(2, "/v1/blocks", { body: { blocked_user_id: "u2" } });
    expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ["feed"] });
  });

  it("can report without blocking", async () => {
    mockPost.mockResolvedValue(undefined);
    await render(withClient(<ReportScreen />));
    await fireEvent.press(screen.getByText("Harassment or abuse"));
    await fireEvent.press(screen.getByLabelText("Also block Rohan S"));
    await fireEvent.press(screen.getByText("Send report"));
    await waitFor(() => expect(screen.getByText("Thanks for reporting")).toBeTruthy());
    expect(mockPost).toHaveBeenCalledTimes(1);
  });

  it("blocks only after the confirm", async () => {
    mockPost.mockResolvedValue(undefined);
    await render(withClient(<ReportScreen />));
    await fireEvent.press(screen.getByText("Block Rohan S"));
    expect(mockPost).not.toHaveBeenCalled();
    pressAlert("Block");
    await waitFor(() => expect(screen.getByText("Rohan S is blocked")).toBeTruthy());
    expect(mockPost).toHaveBeenCalledWith("/v1/blocks", { body: { blocked_user_id: "u2" } });
  });
});

describe("Report screen (U6)", () => {
  it("puts a real 112 call first, and the reasons as one-choice radios", async () => {
    const { Linking } = jest.requireActual("react-native");
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
    await render(withClient(<ReportScreen />));
    await fireEvent.press(screen.getByRole("button", { name: "Call 112, the emergency number" }));
    expect(open).toHaveBeenCalledWith("tel:112");
    expect(mockSetOptions).toHaveBeenCalledWith({ title: "Report Rohan S" });
    await fireEvent.press(screen.getByRole("radio", { name: "Scam or fraud" }));
    expect(screen.getByRole("radio", { name: "Scam or fraud" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Harassment or abuse" })).not.toBeChecked();
    open.mockRestore();
  });
});

describe("Blocked people", () => {
  it("shows an empty state", async () => {
    await render(withClient(<BlockedScreen />));
    expect(screen.getByText("Nobody blocked")).toBeTruthy();
  });

  it("unblocks after the confirm", async () => {
    mockBlocks = [{ user_id: "u2", display_name: "Rohan S", created_at: "2026-12-06T05:00:00Z" }];
    mockDelete.mockResolvedValue(undefined);
    await render(withClient(<BlockedScreen />));
    await fireEvent.press(screen.getByText("Unblock"));
    pressAlert("Unblock");
    await waitFor(() =>
      expect(mockDelete).toHaveBeenCalledWith("/v1/blocks/{blocked_user_id}", { path: { blocked_user_id: "u2" } }),
    );
  });
});
