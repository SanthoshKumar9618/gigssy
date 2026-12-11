import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import OtpLoginScreen, { RESEND_AFTER_S } from "../app/(auth)/otp-login";

const mockReplace = jest.fn();
const mockBack = jest.fn();
const mockRequestOtp = jest.fn();
const mockVerifyOtp = jest.fn();
let mockParams: Record<string, string> = {};

jest.mock("expo-router", () => ({
  Redirect: () => null,
  useRouter: () => ({ replace: mockReplace, back: mockBack, push: jest.fn() }),
  useLocalSearchParams: () => mockParams,
}));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("../src/auth/SessionContext", () => ({
  useSession: () => ({ status: "signedOut", requestOtp: mockRequestOtp, verifyOtp: mockVerifyOtp }),
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = { phone: "+919876543210", last4: "3210" };
});
afterEach(() => jest.useRealTimers());

describe("Code step (U4)", () => {
  it("opens at the code from sign-in, with six boxes and the number's last digits", async () => {
    await render(<OtpLoginScreen />);
    expect(screen.getByText("Enter the 6-digit code")).toBeOnTheScreen();
    expect(screen.getByText(/ending 3210/)).toBeOnTheScreen();
    expect(screen.getAllByTestId("code-box", { includeHiddenElements: true })).toHaveLength(6);
    expect(screen.getByRole("button", { name: "Verify & continue" })).toBeDisabled();
  });

  it("verifies by itself once the sixth digit arrives (typed, pasted or from the SMS)", async () => {
    mockVerifyOtp.mockResolvedValueOnce(undefined);
    await render(<OtpLoginScreen />);
    await fireEvent.changeText(screen.getByLabelText("6-digit code"), "48 29-17");
    expect(mockVerifyOtp).toHaveBeenCalledWith("+919876543210", "482917");
    expect(mockReplace).toHaveBeenCalledWith("/(tabs)/feed");
  });

  it("shows a wrong code's error and clears the boxes", async () => {
    mockVerifyOtp.mockRejectedValueOnce(new Error("That code is wrong or has expired."));
    await render(<OtpLoginScreen />);
    await fireEvent.changeText(screen.getByLabelText("6-digit code"), "111111");
    expect(await screen.findByRole("alert")).toBeOnTheScreen(); // friendlyMessage words it
    expect(screen.getByLabelText("6-digit code")).toHaveProp("value", "");
  });

  it("offers a new code only after the wait, then sends one", async () => {
    jest.useFakeTimers();
    mockRequestOtp.mockResolvedValueOnce({ phone_last4: "3210" });
    await render(<OtpLoginScreen />);
    expect(screen.getByRole("button", { name: `Send a new code in 0:${RESEND_AFTER_S}` })).toBeDisabled();
    for (let i = 0; i < RESEND_AFTER_S; i++) {
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
    }
    await fireEvent.press(screen.getByRole("button", { name: "Send a new code" }));
    expect(mockRequestOtp).toHaveBeenCalledWith("+919876543210");
  });

  it("'Change number' goes back to sign-in", async () => {
    await render(<OtpLoginScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Change number" }));
    expect(mockBack).toHaveBeenCalled();
  });

  it("opened directly, it still asks for the number first", async () => {
    mockParams = {};
    await render(<OtpLoginScreen />);
    expect(screen.getByLabelText("Mobile number")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Send OTP" })).toBeOnTheScreen();
  });
});
