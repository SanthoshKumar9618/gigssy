import React from "react";
import { Alert, Share } from "react-native";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import DeleteAccountScreen from "../app/delete-account";
import PrivacyScreen from "../app/privacy";
import { ApiError } from "../src/api/errors";
import { consentRows, deleteConfirmed, deletionErrorMessage, exportSummary } from "../src/lib/privacy";

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockDelete = jest.fn();
const mockInvalidate = jest.fn();
let mockMe: Record<string, unknown>;
let mockConsents: unknown[];

const mockPush = jest.fn();
const mockBack = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, back: mockBack, replace: jest.fn(), canGoBack: () => true }),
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
  api: {
    get: (...a: unknown[]) => mockGet(...a),
    post: (...a: unknown[]) => mockPost(...a),
    delete: (...a: unknown[]) => mockDelete(...a),
  },
}));
const mockSignOutEverywhere = jest.fn();
jest.mock("../src/auth/SessionContext", () => ({
  useSession: () => ({ signOutEverywhere: mockSignOutEverywhere }),
}));
jest.mock("../src/api/queries", () => ({
  queryKeys: { consents: ["me", "consents"], me: ["me"] },
  useMe: () => ({ isPending: false, isError: false, data: mockMe }),
  useConsents: () => ({ isPending: false, isError: false, data: mockConsents }),
  useMeta: () => ({
    data: {
      legal: {
        version: "2026-12",
        terms_url: "https://gigssy.com/terms",
        privacy_url: "https://gigssy.com/privacy",
        delete_account_url: "https://gigssy.com/delete-account",
      },
    },
  }),
}));

function withClient(ui: React.ReactElement) {
  const { QueryClient, QueryClientProvider } = jest.requireActual("@tanstack/react-query");
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: Infinity } } });
  return <QueryClientProvider client={client}>{ui}</QueryClientProvider>;
}

const c = (purpose: string, granted_at: string, withdrawn_at: string | null = null) => ({
  purpose,
  version: "v1",
  granted_at,
  withdrawn_at,
});

beforeEach(() => {
  [mockPush, mockBack, mockGet, mockPost, mockDelete, mockInvalidate, mockSignOutEverywhere].forEach((m) => m.mockReset());
  mockMe = { status: "active" };
  mockConsents = [c("location", "2026-11-01T05:00:00Z"), c("terms", "2026-11-01T04:00:00Z")];
});

describe("privacy rules", () => {
  it("keeps the newest record per purpose, required first, and terms can't be withdrawn", () => {
    const rows = consentRows([
      c("marketing", "2026-11-01T00:00:00Z"),
      c("marketing", "2026-11-02T00:00:00Z", "2026-11-03T00:00:00Z"),
      c("terms", "2026-11-01T00:00:00Z"),
    ]);
    expect(rows.map((r) => r.purpose)).toEqual(["terms", "marketing"]);
    expect(rows[0].canWithdraw).toBe(false);
    expect(rows[1]).toMatchObject({ active: false, canWithdraw: false, since: "2026-11-03T00:00:00Z" });
  });

  it("needs DELETE typed, summarises the export, and explains a 409 on undo", () => {
    expect(deleteConfirmed(" delete ")).toBe(true);
    expect(deleteConfirmed("del")).toBe(false);
    expect(exportSummary({ identity: {}, jobs: [] }).sections).toEqual(["identity", "jobs"]);
    expect(deletionErrorMessage(new ApiError(409, "CONFLICT", "x"), () => "other")).toMatch(/no deletion/);
    expect(deletionErrorMessage(new Error("x"), () => "other")).toBe("other");
  });
});

describe("privacy screen", () => {
  it("withdraws an optional consent after confirming, but not the terms", async () => {
    jest.spyOn(Alert, "alert").mockImplementation((_t, _m, buttons) => buttons?.[1]?.onPress?.());
    mockDelete.mockResolvedValue(undefined);
    await render(withClient(<PrivacyScreen />));
    expect(screen.getAllByText("Withdraw")).toHaveLength(1); // location only
    expect(screen.getByText(/delete your account below/)).toBeTruthy();
    await fireEvent.press(screen.getByText("Withdraw"));
    await waitFor(() =>
      expect(mockDelete).toHaveBeenCalledWith("/v1/me/consents/{purpose}", { path: { purpose: "location" } }),
    );
    expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ["me", "consents"] });
  });

  it("U6: download first, then what you agreed to, then deleting the account", async () => {
    await render(withClient(<PrivacyScreen />));
    // Position of each heading in the rendered tree = its order on screen.
    const tree = JSON.stringify(screen.toJSON());
    const order = ["Download my data", "What you agreed to", "Delete my account"].map((title) => tree.indexOf(title));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect(order[0]).toBeLessThan(order[1]);
    expect(order[1]).toBeLessThan(order[2]);
  });

  it("downloads my data into the share sheet", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction", activityType: undefined });
    mockGet.mockResolvedValue({ identity: { name: "A" }, jobs: [] });
    await render(withClient(<PrivacyScreen />));
    await fireEvent.press(screen.getByRole("button", { name: "Prepare my file" }));
    await waitFor(() => expect(share).toHaveBeenCalled());
    expect(mockGet).toHaveBeenCalledWith("/v1/me/data-export");
    expect(screen.getByText(/2 sections/)).toBeTruthy();
  });

  it("deletes only after DELETE is typed, then offers Undo", async () => {
    mockPost.mockResolvedValueOnce({ erase_after: "2026-12-13T05:00:00Z" }).mockResolvedValueOnce(undefined);
    await render(withClient(<DeleteAccountScreen />));
    await fireEvent.press(screen.getByRole("button", { name: "Delete my account" }));
    expect(mockPost).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByLabelText(/Type DELETE/), "delete");
    await fireEvent.press(screen.getByRole("button", { name: "Delete my account" }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith("/v1/me/deletion-request"));
    expect(await screen.findByText(/will be erased after/)).toBeTruthy();
    await fireEvent.press(screen.getByText("Undo: keep my account"));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith("/v1/me/deletion-request/cancel"));
    expect(await screen.findByText(/Deletion cancelled/)).toBeTruthy();
  });

  it("sends to the delete page from Privacy, and Keep my account goes back", async () => {
    const { rerender } = await render(withClient(<PrivacyScreen />));
    await fireEvent.press(screen.getByRole("button", { name: "Delete my account" }));
    expect(mockPush).toHaveBeenCalledWith("/delete-account");
    expect(mockPost).not.toHaveBeenCalled();
    await rerender(withClient(<DeleteAccountScreen />));
    // What stays after deletion is told before the person confirms.
    expect(screen.getByText(/Payment records, safety reports and star ratings stay/)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Keep my account" }));
    expect(mockBack).toHaveBeenCalled();
    expect(mockPost).not.toHaveBeenCalled();
  });

  it("says why when the request fails, and keeps the account", async () => {
    mockPost.mockRejectedValueOnce(new ApiError(0, "NETWORK_ERROR", "offline"));
    await render(withClient(<DeleteAccountScreen />));
    await fireEvent.changeText(screen.getByLabelText(/Type DELETE/), "DELETE");
    await fireEvent.press(screen.getByRole("button", { name: "Delete my account" }));
    expect(await screen.findByText(/No internet connection/)).toBeTruthy();
    expect(screen.queryByText("Undo: keep my account")).toBeNull();
  });

  it("shows the pending state when the account is already waiting to be erased", async () => {
    mockMe = { status: "deletion_pending" };
    await render(withClient(<PrivacyScreen />));
    expect(screen.getByText("Undo: keep my account")).toBeTruthy();
    expect(screen.queryByText("Delete my account")).toBeNull();
  });
});

describe("privacy screen: terms links and signing out everywhere (Google Play)", () => {
  it("opens the Terms and the Privacy policy from inside the app", async () => {
    const { Linking } = jest.requireActual("react-native");
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    await render(withClient(<PrivacyScreen />));
    await fireEvent.press(screen.getByRole("button", { name: "Read the Privacy policy" }));
    await fireEvent.press(screen.getByRole("button", { name: "Read the Terms of use" }));
    expect(open.mock.calls.map((c) => c[0])).toEqual(["https://gigssy.com/privacy", "https://gigssy.com/terms"]);
  });

  it("signs out on all phones, and says so when it fails", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    mockSignOutEverywhere.mockRejectedValueOnce(new ApiError(0, "NETWORK_ERROR", "offline"));
    await render(withClient(<PrivacyScreen />));
    await fireEvent.press(screen.getByRole("button", { name: "Sign out on all phones" }));
    expect(mockSignOutEverywhere).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(alert).toHaveBeenCalledWith("Couldn't sign out everywhere", expect.any(String)));
  });
});
