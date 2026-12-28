import React from "react";
import { Linking } from "react-native";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import TermsScreen from "../app/terms";
import { ApiError } from "../src/api/errors";

const mockReplace = jest.fn();
const mockPost = jest.fn();
const mockSetQueryData = jest.fn();
const mockRefetchMeta = jest.fn();
const mockSignOut = jest.fn();
let mockLegal: Record<string, string> | null;

jest.mock("expo-router", () => ({
  Redirect: () => null,
  useRouter: () => ({ replace: mockReplace }),
}));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("@tanstack/react-query", () => {
  const actual = jest.requireActual("@tanstack/react-query");
  return { ...actual, useQueryClient: () => ({ setQueryData: mockSetQueryData }) };
});
jest.mock("../src/api/instance", () => ({ api: { post: (...a: unknown[]) => mockPost(...a) } }));
jest.mock("../src/auth/SessionContext", () => ({
  useSession: () => ({ status: "signedIn", signOut: mockSignOut }),
}));
jest.mock("../src/api/queries", () => ({
  queryKeys: { me: ["me"] },
  useMeta: () => ({ isPending: false, data: { legal: mockLegal }, refetch: mockRefetchMeta }),
}));

function withClient(ui: React.ReactElement) {
  const { QueryClient, QueryClientProvider } = jest.requireActual("@tanstack/react-query");
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: Infinity } } });
  return <QueryClientProvider client={client}>{ui}</QueryClientProvider>;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockLegal = {
    version: "2026-12",
    terms_url: "https://gigssy.com/terms",
    privacy_url: "https://gigssy.com/privacy",
    delete_account_url: "https://gigssy.com/delete-account",
  };
});

describe("Terms screen (Google Play user-content rule)", () => {
  it("needs the 18+ / agree box ticked before it records anything", async () => {
    await render(withClient(<TermsScreen />));
    const agree = screen.getByRole("button", { name: "Agree and continue" });
    expect(agree).toBeDisabled();
    await fireEvent.press(agree);
    expect(mockPost).not.toHaveBeenCalled();
  });

  it("records the version the person saw, then opens the app", async () => {
    mockPost.mockResolvedValue({ terms_accepted: true });
    await render(withClient(<TermsScreen />));
    await fireEvent.press(
      screen.getByRole("checkbox", { name: "I am 18 or older and I agree to the Terms of use and the Privacy policy" })
    );
    await fireEvent.press(screen.getByRole("button", { name: "Agree and continue" }));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/"));
    expect(mockPost).toHaveBeenCalledWith("/v1/me/legal", { body: { version: "2026-12" } });
    expect(mockSetQueryData).toHaveBeenCalledWith(["me"], { terms_accepted: true });
  });

  it("opens both documents and shows the version", async () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    await render(withClient(<TermsScreen />));
    await fireEvent.press(screen.getByRole("button", { name: "Read the Terms of use" }));
    await fireEvent.press(screen.getByRole("button", { name: "Read the Privacy policy" }));
    expect(open.mock.calls.map((c) => c[0])).toEqual(["https://gigssy.com/terms", "https://gigssy.com/privacy"]);
    expect(screen.getByText("Version 2026-12")).toBeOnTheScreen();
  });

  it("shows the three promises, and a dated version as a date", async () => {
    mockLegal!.version = "2026-12-22";
    await render(withClient(<TermsScreen />));
    for (const title of ["You're 18 or older", "Keep gigs and chats safe", "Your data stays yours"]) {
      expect(screen.getByText(title)).toBeOnTheScreen();
    }
    expect(screen.getByText("Updated 22 Dec 2026")).toBeOnTheScreen();
  });

  it("starts unticked: agreeing must be the person's own act", async () => {
    await render(withClient(<TermsScreen />));
    expect(screen.getByRole("checkbox")).not.toBeChecked();
  });

  it("says 'Saving…' while the server records it, and can't be sent twice", async () => {
    mockPost.mockReturnValue(new Promise(() => undefined));
    await render(withClient(<TermsScreen />));
    await fireEvent.press(screen.getByRole("checkbox"));
    await fireEvent.press(screen.getByRole("button", { name: "Agree and continue" }));
    expect(await screen.findByText("Saving…")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Agree and continue" }));
    expect(mockPost).toHaveBeenCalledTimes(1);
  });

  it("offers sign out", async () => {
    await render(withClient(<TermsScreen />));
    await fireEvent.press(screen.getByRole("button", { name: "Sign out" }));
    expect(mockSignOut).toHaveBeenCalled();
  });

  it("explains a changed version and reloads it", async () => {
    mockPost.mockRejectedValue(new ApiError(409, "TERMS_OUTDATED", "the terms changed"));
    await render(withClient(<TermsScreen />));
    await fireEvent.press(screen.getByRole("checkbox"));
    await fireEvent.press(screen.getByRole("button", { name: "Agree and continue" }));
    expect(await screen.findByText(/Our terms just changed/)).toBeOnTheScreen();
    expect(mockRefetchMeta).toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("is an honest error, not a blank page, when the terms can't load", async () => {
    mockLegal = null;
    await render(withClient(<TermsScreen />));
    expect(screen.getByText(/Can't load the terms right now/)).toBeOnTheScreen();
  });
});
