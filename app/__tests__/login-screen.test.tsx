import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import LoginScreen from "../app/(auth)/login";

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockSignIn = jest.fn();

jest.mock("expo-router", () => ({
  Redirect: () => null,
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
}));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("../src/auth/SessionContext", () => ({
  useSession: () => ({ status: "signedOut", signInWithPassword: mockSignIn }),
}));

beforeEach(() => jest.clearAllMocks());

describe("Sign-in screen", () => {
  it("shows the fields and every way in", async () => {
    await render(<LoginScreen />);
    expect(screen.getByText("Welcome back")).toBeOnTheScreen();
    expect(screen.getByLabelText("Mobile number or email")).toBeOnTheScreen();
    expect(screen.getByLabelText("Password")).toBeOnTheScreen();
    for (const name of [
      "Forgot password?",
      "Sign in",
      "Sign in with OTP",
      "Create an account",
      "Show password",
    ]) {
      expect(screen.getByRole("button", { name })).toBeOnTheScreen();
    }
  });

  it("checks the number before calling the server", async () => {
    await render(<LoginScreen />);
    await fireEvent.changeText(screen.getByLabelText("Mobile number or email"), "12345");
    await fireEvent.press(screen.getByRole("button", { name: "Sign in" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/10-digit mobile number/);
    expect(mockSignIn).not.toHaveBeenCalled();
  });

  it("signs in with a cleaned-up number and opens the feed", async () => {
    mockSignIn.mockResolvedValueOnce(undefined);
    await render(<LoginScreen />);
    await fireEvent.changeText(screen.getByLabelText("Mobile number or email"), "98765 43210");
    await fireEvent.changeText(screen.getByLabelText("Password"), "monsoon kite 42");
    await fireEvent.press(screen.getByRole("button", { name: "Sign in" }));
    expect(mockSignIn).toHaveBeenCalledWith("+919876543210", "monsoon kite 42");
    expect(mockReplace).toHaveBeenCalledWith("/(tabs)/feed");
  });

  it("passes the typed email to Forgot password", async () => {
    await render(<LoginScreen />);
    await fireEvent.changeText(screen.getByLabelText("Mobile number or email"), "Asha@Example.com");
    await fireEvent.press(screen.getByRole("button", { name: "Forgot password?" }));
    expect(mockPush).toHaveBeenCalledWith({
      pathname: "/(auth)/forgot-password",
      params: { identifier: "asha@example.com" },
    });
  });
});
