import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import SignUpScreen from "../app/(auth)/signup";
import { ApiError } from "../src/api/errors";
import { RESEND_AFTER_S } from "../src/components/CodeBoxes";

const mockReplace = jest.fn();
const mockRequestOtp = jest.fn();
const mockRequestEmailCode = jest.fn();
const mockSignUp = jest.fn();
let mockChannel: "sms" | "email" = "email";
let mockToBoth = false;

jest.mock("expo-router", () => ({
  Redirect: () => null,
  useRouter: () => ({ replace: mockReplace, push: jest.fn() }),
}));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("../src/auth/SessionContext", () => ({
  useSession: () => ({
    status: "signedOut",
    requestOtp: mockRequestOtp,
    requestEmailCode: mockRequestEmailCode,
    signUp: mockSignUp,
  }),
}));
jest.mock("../src/api/queries", () => ({ useCodeChannel: () => mockChannel, useSignUpCodesToBoth: () => mockToBoth }));

const GOOD = "Monsoon@Kite42";

beforeEach(() => {
  jest.clearAllMocks();
  mockChannel = "email";
  mockToBoth = false;
});

async function fillDetails(phone = "98765 43210", confirm = GOOD) {
  await render(<SignUpScreen />);
  await fireEvent.changeText(screen.getByLabelText("Your name"), "Asha Verma");
  await fireEvent.changeText(screen.getByLabelText("Mobile number"), phone);
  await fireEvent.changeText(screen.getByLabelText("Email"), "Asha@Example.com");
  await fireEvent.changeText(screen.getByLabelText("Password"), GOOD);
  await fireEvent.changeText(screen.getByLabelText("Confirm password"), confirm);
}

describe("Sign-up while codes go by email (12 Dec 2026)", () => {
  it("says the code goes to the email and the number isn't checked yet", async () => {
    await render(<SignUpScreen />);
    expect(screen.getByText(/email a code to confirm your email/)).toBeOnTheScreen();
    expect(screen.getByText(/We don't check it by SMS yet/)).toBeOnTheScreen();
  });

  it("emails the code, then creates the account with the code, phone and email", async () => {
    mockRequestEmailCode.mockResolvedValueOnce({ email_masked: "a***@example.com" });
    mockSignUp.mockResolvedValueOnce(undefined);
    await fillDetails();
    await fireEvent.press(screen.getByRole("button", { name: "Send code" }));
    expect(mockRequestEmailCode).toHaveBeenCalledWith("asha@example.com");
    expect(mockRequestOtp).not.toHaveBeenCalled();
    expect(await screen.findByText("Confirm your email")).toBeOnTheScreen();
    expect(screen.getByText(/Sent to a\*\*\*@example\.com/)).toBeOnTheScreen();

    await fireEvent.changeText(screen.getByLabelText("OTP"), "482917");
    await fireEvent.press(screen.getByRole("button", { name: "Create account" }));
    expect(mockSignUp).toHaveBeenCalledWith({
      phoneE164: "+919876543210",
      code: "482917",
      password: GOOD,
      displayName: "Asha Verma",
      email: "asha@example.com",
    });
    expect(mockReplace).toHaveBeenCalledWith("/(tabs)/feed");
  });

  it("a number already on Gigssy goes back to the details with the error on the number", async () => {
    mockRequestEmailCode.mockResolvedValueOnce({ email_masked: "a***@example.com" });
    mockSignUp.mockRejectedValueOnce(new ApiError(409, "PHONE_TAKEN", "taken"));
    await fillDetails();
    await fireEvent.press(screen.getByRole("button", { name: "Send code" }));
    await fireEvent.changeText(await screen.findByLabelText("OTP"), "482917");
    await fireEvent.press(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText(/already used by another account/)).toBeOnTheScreen();
    expect(screen.getByLabelText("Mobile number")).toBeOnTheScreen();
  });

  it("an email that can't be sent shows the error on the email field", async () => {
    mockRequestEmailCode.mockRejectedValueOnce(new ApiError(503, "EMAIL_UNAVAILABLE", ""));
    await fillDetails();
    await fireEvent.press(screen.getByRole("button", { name: "Send code" }));
    expect(await screen.findByText(/couldn't send the email/)).toBeOnTheScreen();
    expect(screen.queryByText("Confirm your email")).toBeNull();
  });
});

describe("Confirm password and resend (17 Dec 2026)", () => {
  it("sends no code while the two passwords differ or the second is empty", async () => {
    await fillDetails(undefined, "");
    await fireEvent.press(screen.getByRole("button", { name: "Send code" }));
    expect(screen.getByText("Type the password again.")).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText("Confirm password"), GOOD + "x");
    await fireEvent.press(screen.getByRole("button", { name: "Send code" }));
    expect(screen.getByText("The two passwords don't match.")).toBeOnTheScreen();
    expect(mockRequestEmailCode).not.toHaveBeenCalled();
  });

  it("offers a new code after the countdown, and shows a resend failure on the code step", async () => {
    jest.useFakeTimers();
    try {
      mockRequestEmailCode.mockResolvedValueOnce({ email_masked: "a***@example.com" });
      await fillDetails();
      await fireEvent.press(screen.getByRole("button", { name: "Send code" }));
      expect(screen.getByRole("button", { name: `Send a new code in 0:${RESEND_AFTER_S}` })).toBeDisabled();
      for (let i = 0; i < RESEND_AFTER_S; i++) await act(async () => jest.advanceTimersByTime(1000));
      mockRequestEmailCode.mockRejectedValueOnce(new ApiError(503, "EMAIL_UNAVAILABLE", ""));
      await fireEvent.press(screen.getByRole("button", { name: "Send a new code" }));
      expect(mockRequestEmailCode).toHaveBeenCalledTimes(2);
      expect(screen.getByText(/couldn't send the email/)).toBeOnTheScreen();
      expect(screen.getByLabelText("OTP")).toBeOnTheScreen();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe("Sign-up with SMS codes (after DLT)", () => {
  it("texts the code to the phone, as before", async () => {
    mockChannel = "sms";
    mockRequestOtp.mockResolvedValueOnce({ phone_last4: "3210" });
    await fillDetails();
    await fireEvent.press(screen.getByRole("button", { name: "Send code" }));
    expect(mockRequestOtp).toHaveBeenCalledWith("+919876543210");
    expect(mockRequestEmailCode).not.toHaveBeenCalled();
    expect(await screen.findByText(/ending 3210/)).toBeOnTheScreen();
  });
});

describe("Sign-up with a code to the phone and to the email (MSG91 widget)", () => {
  beforeEach(() => {
    mockChannel = "sms";
    mockToBoth = true;
  });
  const send = async () => {
    await fillDetails();
    await fireEvent.press(screen.getByRole("button", { name: "Send code" }));
  };

  it("sends both, says they differ, and takes one code", async () => {
    mockRequestOtp.mockResolvedValueOnce({ phone_last4: "3210" });
    mockRequestEmailCode.mockResolvedValueOnce({ email_masked: "a***@example.com" });
    mockSignUp.mockResolvedValueOnce(undefined);
    await send();
    expect(mockRequestOtp).toHaveBeenCalledWith("+919876543210");
    expect(mockRequestEmailCode).toHaveBeenCalledWith("asha@example.com");
    expect(await screen.findByText(/ending 3210 and another to a\*\*\*@example\.com.*The two codes are different/)).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText("OTP"), "482917");
    await fireEvent.press(screen.getByRole("button", { name: "Create account" }));
    expect(mockSignUp).toHaveBeenCalledWith(expect.objectContaining({ code: "482917" }));
  });

  it("goes on with the email code when the SMS can't be sent, and names only the email", async () => {
    mockRequestOtp.mockRejectedValueOnce(new ApiError(503, "SMS_UNAVAILABLE", ""));
    mockRequestEmailCode.mockResolvedValueOnce({ email_masked: "a***@example.com" });
    await send();
    expect(await screen.findByText(/Sent to a\*\*\*@example\.com/)).toBeOnTheScreen();
    expect(screen.queryByText(/number ending/)).toBeNull();
  });

  it("goes on with the SMS when the email can't be sent, and names only the number", async () => {
    mockRequestOtp.mockResolvedValueOnce({ phone_last4: "3210" });
    mockRequestEmailCode.mockRejectedValueOnce(new ApiError(503, "EMAIL_UNAVAILABLE", ""));
    await send();
    expect(await screen.findByText("Sent to the number ending 3210. Valid for 5 minutes.")).toBeOnTheScreen();
  });

  it("stays on the details when neither can be sent", async () => {
    mockRequestOtp.mockRejectedValueOnce(new ApiError(503, "SMS_UNAVAILABLE", ""));
    mockRequestEmailCode.mockRejectedValueOnce(new ApiError(503, "EMAIL_UNAVAILABLE", ""));
    await send();
    expect(screen.getByLabelText("Mobile number")).toBeOnTheScreen();
    expect(screen.queryByLabelText("OTP")).toBeNull();
  });
});
