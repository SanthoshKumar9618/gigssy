import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import LoginScreen from "../app/(auth)/login";

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockSignIn = jest.fn();
const mockRequestOtp = jest.fn();
const mockRequestEmailCode = jest.fn();
let mockChannel: "sms" | "email" = "sms";

jest.mock("expo-router", () => ({
  Redirect: () => null,
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
}));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("../src/auth/SessionContext", () => ({
  useSession: () => ({
    status: "signedOut",
    signInWithPassword: mockSignIn,
    requestOtp: mockRequestOtp,
    requestEmailCode: mockRequestEmailCode,
  }),
}));
jest.mock("../src/api/queries", () => ({ useCodeChannel: () => mockChannel }));

beforeEach(() => {
  jest.clearAllMocks();
  mockChannel = "sms";
});

/** U4: the screen opens on the mobile-code form; the password form is one tap away. */
async function showPasswordForm() {
  await render(<LoginScreen />);
  await fireEvent.press(screen.getByRole("button", { name: "Use password or email instead" }));
}

describe("Sign-in screen, code first (U4)", () => {
  it("opens on the mobile number with +91 and Send OTP", async () => {
    await render(<LoginScreen />);
    expect(screen.getByText("Welcome back")).toBeOnTheScreen();
    expect(screen.getByLabelText("Mobile number")).toBeOnTheScreen();
    expect(screen.getByText("+91", { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.queryByLabelText("Password")).toBeNull();
    for (const name of ["Send OTP", "Use password or email instead", "Create an account"]) {
      expect(screen.getByRole("button", { name })).toBeOnTheScreen();
    }
  });

  it("checks the number before asking the server for a code", async () => {
    await render(<LoginScreen />);
    await fireEvent.changeText(screen.getByLabelText("Mobile number"), "12345");
    await fireEvent.press(screen.getByRole("button", { name: "Send OTP" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/10-digit Indian mobile number/);
    expect(mockRequestOtp).not.toHaveBeenCalled();
  });

  it("sends the code and opens the code step with the number", async () => {
    mockRequestOtp.mockResolvedValueOnce({ phone_last4: "3210" });
    await render(<LoginScreen />);
    await fireEvent.changeText(screen.getByLabelText("Mobile number"), "98765 43210");
    await fireEvent.press(screen.getByRole("button", { name: "Send OTP" }));
    expect(mockRequestOtp).toHaveBeenCalledWith("+919876543210");
    expect(mockPush).toHaveBeenCalledWith({
      pathname: "/(auth)/otp-login",
      params: { phone: "+919876543210", last4: "3210" },
    });
  });

  it("shows the server's refusal and stays", async () => {
    mockRequestOtp.mockRejectedValueOnce(new Error("Too many codes. Try in 10 minutes."));
    await render(<LoginScreen />);
    await fireEvent.changeText(screen.getByLabelText("Mobile number"), "9876543210");
    await fireEvent.press(screen.getByRole("button", { name: "Send OTP" }));
    expect(await screen.findByRole("alert")).toBeOnTheScreen();
    expect(mockPush).not.toHaveBeenCalled();
  });
});

describe("Sign-in screen", () => {
  it("shows the fields and every way in", async () => {
    await showPasswordForm();
    expect(screen.getByText("Welcome back")).toBeOnTheScreen();
    expect(screen.getByLabelText("Mobile number or email")).toBeOnTheScreen();
    expect(screen.getByLabelText("Password")).toBeOnTheScreen();
    for (const name of [
      "Forgot password?",
      "Sign in",
      "Sign in with OTP", // back to the code form
      "Create an account",
      "Show password",
    ]) {
      expect(screen.getByRole("button", { name })).toBeOnTheScreen();
    }
  });

  it("the back arrow and the phone's back button return to the code form", async () => {
    const { BackHandler } = jest.requireActual("react-native");
    let press: () => boolean = () => false;
    jest.spyOn(BackHandler, "addEventListener").mockImplementation((...a: unknown[]) => {
      press = a[1] as () => boolean;
      return { remove: jest.fn() };
    });
    await showPasswordForm();
    await fireEvent.press(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByLabelText("Mobile number")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Use password or email instead" }));
    await act(async () => expect(press()).toBe(true));
    expect(screen.getByLabelText("Mobile number")).toBeOnTheScreen();
  });

  it("checks the number before calling the server", async () => {
    await showPasswordForm();
    await fireEvent.changeText(screen.getByLabelText("Mobile number or email"), "12345");
    await fireEvent.press(screen.getByRole("button", { name: "Sign in" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/10-digit mobile number/);
    expect(mockSignIn).not.toHaveBeenCalled();
  });

  it("signs in with a cleaned-up number and opens the feed", async () => {
    mockSignIn.mockResolvedValueOnce(undefined);
    await showPasswordForm();
    await fireEvent.changeText(screen.getByLabelText("Mobile number or email"), "98765 43210");
    await fireEvent.changeText(screen.getByLabelText("Password"), "monsoon kite 42");
    await fireEvent.press(screen.getByRole("button", { name: "Sign in" }));
    expect(mockSignIn).toHaveBeenCalledWith("+919876543210", "monsoon kite 42");
    expect(mockReplace).toHaveBeenCalledWith("/(tabs)/feed");
  });

  it("passes the typed email to Forgot password", async () => {
    await showPasswordForm();
    await fireEvent.changeText(screen.getByLabelText("Mobile number or email"), "Asha@Example.com");
    await fireEvent.press(screen.getByRole("button", { name: "Forgot password?" }));
    expect(mockPush).toHaveBeenCalledWith({
      pathname: "/(auth)/forgot-password",
      params: { identifier: "asha@example.com" },
    });
  });
});

describe("Sign-in screen while codes go by email (12 Dec 2026)", () => {
  beforeEach(() => {
    mockChannel = "email";
  });

  it("asks for the email, not the mobile, on the code card", async () => {
    await render(<LoginScreen />);
    expect(screen.getByLabelText("Email")).toBeOnTheScreen();
    expect(screen.queryByLabelText("Mobile number")).toBeNull();
    expect(screen.getByRole("button", { name: "Send code" })).toBeOnTheScreen();
  });

  it("checks the email before asking the server", async () => {
    await render(<LoginScreen />);
    await fireEvent.changeText(screen.getByLabelText("Email"), "asha@");
    await fireEvent.press(screen.getByRole("button", { name: "Send code" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/doesn't look right/);
    expect(mockRequestEmailCode).not.toHaveBeenCalled();
  });

  it("emails the code and opens the code step with the masked address", async () => {
    mockRequestEmailCode.mockResolvedValueOnce({ email_masked: "a***@example.com" });
    await render(<LoginScreen />);
    await fireEvent.changeText(screen.getByLabelText("Email"), " Asha@Example.com ");
    await fireEvent.press(screen.getByRole("button", { name: "Send code" }));
    expect(mockRequestEmailCode).toHaveBeenCalledWith("asha@example.com");
    expect(mockRequestOtp).not.toHaveBeenCalled();
    expect(mockPush).toHaveBeenCalledWith({
      pathname: "/(auth)/otp-login",
      params: { email: "asha@example.com", sentTo: "a***@example.com" },
    });
  });

  it("names the email code on the way back from the password form", async () => {
    await showPasswordForm();
    expect(screen.getByRole("button", { name: "Sign in with an email code" })).toBeOnTheScreen();
  });
});
