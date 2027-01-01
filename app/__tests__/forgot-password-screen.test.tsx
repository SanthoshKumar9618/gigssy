import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import ForgotPasswordScreen from "../app/(auth)/forgot-password";
import { ApiError } from "../src/api/errors";
import { RESEND_AFTER_S } from "../src/components/CodeBoxes";

const mockReplace = jest.fn();
const mockForgot = jest.fn();
const mockReset = jest.fn();
let mockParams: { email?: string };

jest.mock("expo-router", () => ({
  Redirect: () => null,
  useRouter: () => ({ replace: mockReplace, back: jest.fn() }),
  useLocalSearchParams: () => mockParams, // typed on the sign-in screen
}));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("../src/auth/SessionContext", () => ({
  useSession: () => ({ status: "signedOut", forgotPassword: mockForgot, resetPassword: mockReset }),
}));
jest.mock("../src/api/queries", () => ({
  useMeta: () => ({ data: { support: { email: "help@example.com", phone: null } } }),
}));

const NEW = "Brand#New2Phrase";

beforeEach(() => {
  jest.clearAllMocks();
  mockForgot.mockResolvedValue("email");
  mockParams = { email: "asha@example.com" };
});

async function openResetStep() {
  await render(<ForgotPasswordScreen />);
  await fireEvent.press(screen.getByRole("button", { name: "Send code" }));
  await screen.findByText("Set a new password");
}

async function fill(confirm = NEW) {
  await fireEvent.changeText(screen.getByLabelText("OTP"), "482917");
  await fireEvent.changeText(screen.getByLabelText("New password"), NEW);
  await fireEvent.changeText(screen.getByLabelText("Confirm password"), confirm);
  await fireEvent.press(screen.getByRole("button", { name: "Save and sign in" }));
}

describe("Forgot password (17 Dec 2026)", () => {
  it("sends the code to the typed email, saves the new password and opens the app", async () => {
    mockReset.mockResolvedValueOnce(undefined);
    await openResetStep();
    expect(mockForgot).toHaveBeenCalledWith("asha@example.com");
    expect(screen.getByRole("button", { name: `Send a new code in 0:${RESEND_AFTER_S}` })).toBeDisabled();
    await fill();
    expect(mockReset).toHaveBeenCalledWith("asha@example.com", "482917", NEW);
    expect(mockReplace).toHaveBeenCalledWith("/(tabs)/feed");
  });

  it("says where to write for somebody who can't open their email", async () => {
    await render(<ForgotPasswordScreen />);
    expect(screen.getByText(/Can't open your email/)).toBeOnTheScreen();
    expect(screen.getByText("help@example.com")).toBeOnTheScreen();
  });

  it("doesn't save while the two passwords differ", async () => {
    await openResetStep();
    await fill(NEW + "x");
    expect(screen.getByText("The two passwords don't match.")).toBeOnTheScreen();
    expect(mockReset).not.toHaveBeenCalled();
  });

  it("a wrong code says so and stays", async () => {
    mockReset.mockRejectedValueOnce(new ApiError(401, "INVALID_OTP", ""));
    await openResetStep();
    await fill();
    expect(await screen.findByText(/Check the latest code we sent/)).toBeOnTheScreen();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("a mistyped email can be corrected", async () => {
    await openResetStep();
    await fireEvent.press(screen.getByRole("button", { name: "Change email" }));
    expect(screen.getByLabelText("Email")).toHaveProp("value", "asha@example.com");
  });

  it("takes an email only: a mobile number is refused and nothing is sent", async () => {
    mockParams = {};
    await render(<ForgotPasswordScreen />);
    expect(screen.queryByLabelText(/Mobile/)).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Send code" }));
    expect(screen.getByText("Enter your email address.")).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText("Email"), "98765 43210");
    await fireEvent.press(screen.getByRole("button", { name: "Send code" }));
    expect(screen.getByText(/doesn't look right/)).toBeOnTheScreen();
    expect(mockForgot).not.toHaveBeenCalled();
  });
});
