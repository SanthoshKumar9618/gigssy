import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import ChangeContactScreen from "../app/change-contact";
import { ApiError } from "../src/api/errors";

const mockPush = jest.fn();
const mockRequestOtp = jest.fn();
const mockRequestEmail = jest.fn();
const mockPhone = jest.fn();
const mockEmail = jest.fn();
let mockWhat = "phone";
let mockChannel = "sms";
let mockHasPassword = true;

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn(), canGoBack: () => true }),
  useLocalSearchParams: () => ({ what: mockWhat }),
}));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("../src/auth/SessionContext", () => ({
  useSession: () => ({
    requestOtp: mockRequestOtp, requestEmailCode: mockRequestEmail, changePhone: mockPhone, changeEmail: mockEmail,
  }),
}));
jest.mock("../src/api/queries", () => ({
  useCodeChannel: () => mockChannel,
  useSignUpCodesToBoth: () => false,
  useContact: () => ({ isPending: false, isError: false, data: { has_password: mockHasPassword } }),
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockWhat = "phone";
  mockChannel = "sms";
  mockHasPassword = true;
  mockRequestOtp.mockResolvedValue({});
  mockRequestEmail.mockResolvedValue({});
  mockPhone.mockResolvedValue(undefined);
  mockEmail.mockResolvedValue(undefined);
});

async function toCode(label: string, value: string) {
  await render(<ChangeContactScreen />);
  await fireEvent.changeText(screen.getByLabelText(label), value);
  await fireEvent.press(screen.getByRole("button", { name: "Send code" }));
  await fireEvent.changeText(await screen.findByLabelText("OTP"), "482917");
}
const save = () => fireEvent.press(screen.getByRole("button", { name: "Save the change" }));

describe("Change phone or email (A4)", () => {
  it("texts the new number, then saves with the code and the password", async () => {
    await toCode("New mobile number", "98765 43210");
    expect(mockRequestOtp).toHaveBeenCalledWith("+919876543210");
    await save();
    expect(screen.getByText("Enter your password.")).toBeOnTheScreen();
    expect(mockPhone).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByLabelText("Password"), "Monsoon@Kite42");
    await save();
    expect(mockPhone).toHaveBeenCalledWith("+919876543210", "482917", "Monsoon@Kite42");
    expect(await screen.findByText("Your mobile number is changed.")).toBeOnTheScreen();
  });

  it("sends an email code to the new address", async () => {
    mockWhat = "email";
    await toCode("New email address", " Asha@Example.com ");
    expect(mockRequestEmail).toHaveBeenCalledWith("asha@example.com");
    await fireEvent.changeText(screen.getByLabelText("Password"), "Monsoon@Kite42");
    await save();
    expect(mockEmail).toHaveBeenCalledWith("asha@example.com", "482917", "Monsoon@Kite42");
  });

  it("keeps the code after a wrong password", async () => {
    mockPhone.mockRejectedValueOnce(new ApiError(422, "WRONG_PASSWORD", ""));
    await toCode("New mobile number", "9876543210");
    await fireEvent.changeText(screen.getByLabelText("Password"), "wrong");
    await save();
    expect(await screen.findByText(/That password is wrong/)).toBeOnTheScreen();
    await save();
    expect(mockPhone).toHaveBeenLastCalledWith("+919876543210", "482917", "wrong");
  });

  it("a number of another account leads to us", async () => {
    mockPhone.mockRejectedValueOnce(new ApiError(409, "PHONE_TAKEN", ""));
    await toCode("New mobile number", "9876543210");
    await fireEvent.changeText(screen.getByLabelText("Password"), "Monsoon@Kite42");
    await save();
    await fireEvent.press(await screen.findByText("Is this your number? Ask us"));
    expect(mockPush).toHaveBeenCalledWith("/help/account?kind=account");
  });

  it("says why it can't be changed: no text messages, or no password", async () => {
    mockChannel = "email";
    const { rerender } = await render(<ChangeContactScreen />);
    expect(screen.getByText("Can't change it right now")).toBeOnTheScreen();
    mockHasPassword = false;
    await rerender(<ChangeContactScreen />);
    expect(screen.getByText("Set a password first")).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Send code" })).toBeNull();
  });
});
