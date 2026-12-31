import { phoneWidgetFrom } from "../src/config/env";
import { ApiError } from "../src/api/errors";
import { phoneWidget } from "../src/auth/phoneWidget";

/** MSG91's SDK and our API are played by stand-ins: no SMS is sent here. */
const mockSdk = { initializeWidget: jest.fn(), sendOTP: jest.fn(), retryOTP: jest.fn(), verifyOTP: jest.fn() };
const mockPost = jest.fn();
jest.mock("@msg91comm/sendotp-react-native", () => ({ OTPWidget: mockSdk }));
jest.mock("../src/api/instance", () => ({ api: { post: (...a: unknown[]) => mockPost(...a) } }));
jest.mock("../src/config/env", () => ({
  ...jest.requireActual("../src/config/env"),
  PHONE_WIDGET: { widgetId: "w1", tokenAuth: "t1" },
}));

const PHONE = "+919876543210";
const sent = () => mockSdk.sendOTP.mockResolvedValueOnce({ type: "success", message: "req-1" });

beforeEach(() => {
  jest.resetAllMocks();
  phoneWidget.forget();
});

it("sends to the number with its country code and no +", async () => {
  sent();
  await expect(phoneWidget.send(PHONE)).resolves.toMatchObject({ phone_last4: "3210" });
  expect(mockSdk.initializeWidget).toHaveBeenCalledWith("w1", "t1");
  expect(mockSdk.sendOTP).toHaveBeenCalledWith({ identifier: "919876543210" });
});

it("swaps MSG91's token at our server, which gives the code to sign in with", async () => {
  sent();
  await phoneWidget.send(PHONE);
  mockSdk.verifyOTP.mockResolvedValueOnce({ type: "success", message: "token-1" });
  mockPost.mockResolvedValueOnce({ code: "654321" });
  await expect(phoneWidget.swap(PHONE, "482917")).resolves.toBe("654321");
  expect(mockSdk.verifyOTP).toHaveBeenCalledWith({ reqId: "req-1", otp: "482917" });
  expect(mockPost).toHaveBeenCalledWith("/v1/auth/otp/widget", {
    anonymous: true,
    body: { phone_e164: PHONE, access_token: "token-1" },
  });
});

it("after a lost connection, 'try again' uses the same token: MSG91 gives it only once", async () => {
  sent();
  await phoneWidget.send(PHONE);
  mockSdk.verifyOTP.mockResolvedValueOnce({ type: "success", message: "token-1" });
  mockPost.mockRejectedValueOnce(new ApiError(0, "NETWORK_ERROR")).mockResolvedValueOnce({ code: "654321" });
  await expect(phoneWidget.swap(PHONE, "482917")).rejects.toMatchObject({ code: "NETWORK_ERROR" });
  await expect(phoneWidget.swap(PHONE, "482917")).resolves.toBe("654321");
  expect(mockSdk.verifyOTP).toHaveBeenCalledTimes(1);
});

it("a wrong code never reaches our server, and another one can be tried", async () => {
  sent();
  await phoneWidget.send(PHONE);
  mockSdk.verifyOTP
    .mockResolvedValueOnce({ type: "error", message: "otp not match" })
    .mockResolvedValueOnce({ type: "success", message: "token-2" });
  await expect(phoneWidget.swap(PHONE, "111111")).rejects.toMatchObject({ code: "INVALID_OTP" });
  await expect(phoneWidget.swap(PHONE, "111111")).rejects.toMatchObject({ code: "INVALID_OTP" });
  expect(mockSdk.verifyOTP).toHaveBeenCalledTimes(1); // MSG91 isn't asked twice about the same wrong code
  expect(mockPost).not.toHaveBeenCalled();
  mockPost.mockResolvedValueOnce({ code: "654321" });
  await expect(phoneWidget.swap(PHONE, "482917")).resolves.toBe("654321");
});

it("says so when MSG91 refuses to send, is unreachable, or skips the code (Invisible OTP)", async () => {
  mockSdk.sendOTP.mockResolvedValueOnce({ type: "error", message: "AuthenticationFailure" });
  await expect(phoneWidget.send(PHONE)).rejects.toMatchObject({ code: "SMS_UNAVAILABLE" });
  mockSdk.sendOTP.mockResolvedValueOnce({ type: "success", message: "req-1", "access-token": "x" });
  await expect(phoneWidget.send(PHONE)).rejects.toMatchObject({ code: "SMS_UNAVAILABLE" });
  mockSdk.sendOTP.mockRejectedValueOnce(new Error("offline"));
  await expect(phoneWidget.send(PHONE)).rejects.toMatchObject({ code: "NETWORK_ERROR" });
});

it("when MSG91 blocked this address, says 'too many codes' and doesn't ask a second time", async () => {
  mockSdk.sendOTP.mockResolvedValueOnce({ type: "error", message: "IPBlocked" });
  await expect(phoneWidget.send(PHONE)).rejects.toMatchObject({ code: "OTP_RATE_LIMITED" });
  sent();
  await phoneWidget.send(PHONE);
  mockSdk.retryOTP.mockResolvedValueOnce({ type: "error", message: "IPBlocked" });
  await expect(phoneWidget.send(PHONE)).rejects.toMatchObject({ code: "OTP_RATE_LIMITED" });
  expect(mockSdk.sendOTP).toHaveBeenCalledTimes(2); // the blocked resend sent nothing more
});

it("'Send a new code' retries the same request, and the new request id is the one checked", async () => {
  sent();
  await phoneWidget.send(PHONE);
  mockSdk.retryOTP.mockResolvedValueOnce({ type: "success", message: "req-2" });
  await expect(phoneWidget.send(PHONE)).resolves.toMatchObject({ phone_last4: "3210" });
  expect(mockSdk.retryOTP).toHaveBeenCalledWith({ reqId: "req-1" });
  expect(mockSdk.sendOTP).toHaveBeenCalledTimes(1);
  mockSdk.verifyOTP.mockResolvedValueOnce({ type: "success", message: "token-1" });
  mockPost.mockResolvedValueOnce({ code: "654321" });
  await phoneWidget.swap(PHONE, "482917");
  expect(mockSdk.verifyOTP).toHaveBeenCalledWith({ reqId: "req-2", otp: "482917" });
});

it("starts a fresh request when MSG91 refuses the retry, the code is old, or the number changed", async () => {
  const clock = jest.spyOn(Date, "now").mockReturnValue(1_000_000);
  sent();
  await phoneWidget.send(PHONE);
  mockSdk.retryOTP.mockResolvedValueOnce({ type: "error", message: "retry count exceeded" });
  sent();
  await phoneWidget.send(PHONE);
  expect(mockSdk.sendOTP).toHaveBeenCalledTimes(2);
  clock.mockReturnValue(1_300_001);
  sent();
  await phoneWidget.send(PHONE);
  sent();
  await phoneWidget.send("+919000000001");
  expect(mockSdk.sendOTP).toHaveBeenCalledTimes(4);
  expect(mockSdk.retryOTP).toHaveBeenCalledTimes(1);
  clock.mockRestore();
});

it("a resend with no connection says so and sends nothing twice", async () => {
  sent();
  await phoneWidget.send(PHONE);
  mockSdk.retryOTP.mockRejectedValueOnce(new Error("offline"));
  await expect(phoneWidget.send(PHONE)).rejects.toMatchObject({ code: "NETWORK_ERROR" });
  expect(mockSdk.sendOTP).toHaveBeenCalledTimes(1);
});

it("leaves a code alone that didn't come from the widget, or was for another number", async () => {
  await expect(phoneWidget.swap(PHONE, "482917")).resolves.toBeNull();
  sent();
  await phoneWidget.send(PHONE);
  await expect(phoneWidget.swap("+919000000001", "482917")).resolves.toBeNull();
});

it("needs both values from the MSG91 panel", () => {
  expect(phoneWidgetFrom("w", " t ")).toEqual({ widgetId: "w", tokenAuth: "t" });
  expect(phoneWidgetFrom("w", "")).toBeNull();
  expect(phoneWidgetFrom(undefined, "t")).toBeNull();
});
