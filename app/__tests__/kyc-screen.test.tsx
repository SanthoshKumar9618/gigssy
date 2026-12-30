import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import KycScreen from "../app/(auth)/kyc";

let mockStatus: Record<string, unknown> = { status: "none" };
const mockRefetch = jest.fn();
const mockReplace = jest.fn();
let mockParams: { first?: string } = {};

jest.mock("expo-router", () => ({
  useRouter: () => ({ replace: mockReplace, canGoBack: () => true }),
  useLocalSearchParams: () => mockParams,
}));

jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ setQueryData: jest.fn(), invalidateQueries: jest.fn() }),
  useMutation: () => ({ mutate: jest.fn(), isPending: false }),
}));
jest.mock("../src/api/queries", () => ({
  queryKeys: { kyc: ["kyc"], me: ["me"] },
  useKycStatus: () => ({
    isPending: false,
    isError: false,
    isFetching: false,
    data: mockStatus,
    refetch: mockRefetch,
  }),
}));
jest.mock("../src/api/instance", () => ({ api: { post: jest.fn() } }));
jest.mock("expo-web-browser", () => ({ openAuthSessionAsync: jest.fn() }));
jest.mock("../src/media/upload", () => ({
  pickPhoto: jest.fn(),
  uploadPhoto: jest.fn(),
  UploadFailed: class extends Error {},
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockStatus = { status: "none" };
  mockParams = {};
});

describe("KYC as the last sign-up step (17 Dec 2026)", () => {
  it("can be left for later and opens the app", async () => {
    mockParams = { first: "1" };
    await render(<KycScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Do this later" }));
    expect(mockReplace).toHaveBeenCalledWith("/allow-notifications");
  });

  it("after sending, opens the app while the team checks", async () => {
    mockParams = { first: "1" };
    mockStatus = { status: "in_review", submitted_at: null };
    await render(<KycScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Open Gigssy" }));
    expect(mockReplace).toHaveBeenCalledWith("/allow-notifications");
  });

  it("opened from Profile it has neither button", async () => {
    await render(<KycScreen />);
    expect(screen.queryByRole("button", { name: "Do this later" })).toBeNull();
  });
});

describe("KYC screen", () => {
  it("keeps Submit off until photos, last 4 and consent are given", async () => {
    await render(<KycScreen />);
    // K2: the photo form is the second choice, behind "Use ID photos instead".
    await fireEvent.press(screen.getByRole("button", { name: "Use ID photos instead" }));
    expect(screen.getByRole("button", { name: "Submit for verification" })).toBeDisabled();
    expect(screen.getByText("Add a photo of the front of your ID.")).toBeOnTheScreen();
    expect(screen.getByRole("checkbox")).not.toBeChecked();
  });

  it("ticks the consent box", async () => {
    await render(<KycScreen />);
    await fireEvent.press(screen.getByRole("checkbox"));
    expect(screen.getByRole("checkbox")).toBeChecked();
  });

  it("shows the reason and lets the person submit again after a rejection", async () => {
    mockStatus = { status: "rejected", reject_reason: "expired_id", decided_at: null };
    await render(<KycScreen />);
    expect(screen.getByText("Not accepted")).toBeOnTheScreen();
    expect(screen.getByText(/The ID has expired/)).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Submit again" })).toBeOnTheScreen();
  });

  it("lets the person check again while in review", async () => {
    mockStatus = { status: "in_review", submitted_at: null };
    await render(<KycScreen />);
    expect(screen.getByText("In review")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Check again" }));
    expect(mockRefetch).toHaveBeenCalled();
  });

  it("in review says when it was sent and which ID", async () => {
    mockStatus = { status: "in_review", id_type: "aadhaar", submitted_at: "2026-12-22T03:40:00Z" };
    await render(<KycScreen />);
    expect(screen.getByText(/^Submitted 22 Dec.* · Aadhaar$/)).toBeOnTheScreen();
  });

  it("shows the verified state", async () => {
    mockStatus = { status: "approved", decided_at: null };
    await render(<KycScreen />);
    expect(screen.getByText("Verified")).toBeOnTheScreen();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});
