import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import OtpLoginScreen from "../app/(auth)/otp-login";
import { ApiError } from "../src/api/errors";
import { RESEND_AFTER_S } from "../src/components/CodeBoxes";

const mockReplace = jest.fn();
const mockBack = jest.fn();
const mockRequestOtp = jest.fn();
const mockVerifyOtp = jest.fn();
const mockRequestEmailCode = jest.fn();
const mockVerifyEmailCode = jest.fn();
let mockChannel: "sms" | "email" = "sms";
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
  useSession: () => ({
    status: "signedOut",
    requestOtp: mockRequestOtp,
    verifyOtp: mockVerifyOtp,
    requestEmailCode: mockRequestEmailCode,
    verifyEmailCode: mockVerifyEmailCode,
  }),
}));
jest.mock("../src/api/queries", () => ({ useCodeChannel: () => mockChannel }));

beforeEach(() => {
  jest.clearAllMocks();
  mockChannel = "sms";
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

  it("keeps the typed code when only the connection failed", async () => {
    mockVerifyOtp.mockRejectedValueOnce(new ApiError(0, "NETWORK_ERROR"));
    await render(<OtpLoginScreen />);
    await fireEvent.changeText(screen.getByLabelText("6-digit code"), "482917");
    expect(await screen.findByRole("alert")).toHaveTextContent(/No internet connection/);
    expect(screen.getByLabelText("6-digit code")).toHaveProp("value", "482917");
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

describe("Code step by email (12 Dec 2026)", () => {
  beforeEach(() => {
    mockParams = { email: "asha@example.com", sentTo: "a***@example.com" };
  });

  it("says where the email went and verifies the code against the email", async () => {
    mockVerifyEmailCode.mockResolvedValueOnce(undefined);
    await render(<OtpLoginScreen />);
    expect(screen.getByText(/Sent to a\*\*\*@example\.com/)).toBeOnTheScreen();
    expect(screen.getByText(/spam folder/)).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText("6-digit code"), "482917");
    expect(mockVerifyEmailCode).toHaveBeenCalledWith("asha@example.com", "482917");
    expect(mockVerifyOtp).not.toHaveBeenCalled();
    expect(mockReplace).toHaveBeenCalledWith("/(tabs)/feed");
  });

  it("opened directly while codes go by email, it asks for the email first", async () => {
    mockParams = {};
    mockChannel = "email";
    mockRequestEmailCode.mockResolvedValueOnce({ email_masked: "a***@example.com" });
    await render(<OtpLoginScreen />);
    await fireEvent.changeText(screen.getByLabelText("Email"), "asha@example.com");
    await fireEvent.press(screen.getByRole("button", { name: "Send OTP" }));
    expect(mockRequestEmailCode).toHaveBeenCalledWith("asha@example.com");
    expect(await screen.findByText(/Sent to a\*\*\*@example\.com/)).toBeOnTheScreen();
  });
});
