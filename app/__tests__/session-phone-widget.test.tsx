import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react-native";
import { ApiError } from "../src/api/errors";
import { queryKeys } from "../src/api/queries";
import { SessionProvider, useSession } from "../src/auth/SessionContext";

/** The real session code; only the server and MSG91 are stand-ins. */
const mockPost = jest.fn();
const mockWidget = { send: jest.fn(), swap: jest.fn(), forget: jest.fn() };
jest.mock("../src/api/instance", () => ({
  api: {
    post: (...a: unknown[]) => mockPost(...a),
    hasSession: () => Promise.resolve(false),
    startSession: () => Promise.resolve(),
  },
  onSessionEnded: () => () => undefined,
}));
jest.mock("../src/auth/phoneWidget", () => ({
  phoneWidget: {
    send: (...a: unknown[]) => mockWidget.send(...a),
    swap: (...a: unknown[]) => mockWidget.swap(...a),
    forget: () => mockWidget.forget(),
  },
}));
jest.mock("../src/lib/push", () => ({ push: {} }));
jest.mock("../src/lib/idReturn", () => ({ forgetReturn: () => Promise.resolve() }));
jest.mock("../src/realtime/ChatSocketProvider", () => ({ useChatSocket: () => null }));

const PHONE = "+919876543210";
const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false }, mutations: { gcTime: Infinity } } });

async function session(phoneWidget: boolean) {
  client.setQueryData(queryKeys.meta, { phoneWidget });
  const { result } = await renderHook(() => useSession(), {
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>
        <SessionProvider>{children}</SessionProvider>
      </QueryClientProvider>
    ),
  });
  return result.current;
}
const signUp = { phoneE164: PHONE, code: "111111", password: "Monsoon@Kite42", displayName: "Asha", email: "a@example.com" };

beforeEach(() => {
  jest.resetAllMocks();
  client.clear();
  mockPost.mockResolvedValue({});
});

it("widget on: MSG91 sends the code, and our server's code is what signs in", async () => {
  mockWidget.swap.mockResolvedValue("654321");
  const s = await session(true);
  await act(async () => void (await s.requestOtp(PHONE)));
  expect(mockWidget.send).toHaveBeenCalledWith(PHONE);
  expect(mockPost).not.toHaveBeenCalled();
  await act(() => s.verifyOtp(PHONE, "111111"));
  expect(mockPost).toHaveBeenCalledWith("/v1/auth/otp/verify", {
    anonymous: true,
    body: { phone_e164: PHONE, code: "654321" },
  });
});

it("widget on: sign-up tells the server that the code proves the phone", async () => {
  mockWidget.swap.mockResolvedValue("654321");
  const s = await session(true);
  await act(() => s.signUp(signUp));
  expect(mockPost).toHaveBeenCalledWith("/v1/auth/signup", {
    anonymous: true,
    body: expect.objectContaining({ code: "654321", code_channel: "sms" }),
  });
});

it("sign-up: a code that isn't the texted one is checked as the emailed one", async () => {
  mockWidget.swap.mockRejectedValueOnce(new ApiError(401, "INVALID_OTP"));
  const s = await session(true);
  await act(() => s.signUp(signUp));
  expect(mockPost).toHaveBeenCalledWith("/v1/auth/signup", {
    anonymous: true,
    body: expect.objectContaining({ code: "111111", code_channel: "email" }),
  });
});

it("sign-up: a lost connection is not mistaken for a wrong code", async () => {
  mockWidget.swap.mockRejectedValueOnce(new ApiError(0, "NETWORK_ERROR"));
  const s = await session(true);
  await act(() => expect(s.signUp(signUp)).rejects.toMatchObject({ code: "NETWORK_ERROR" }));
  expect(mockPost).not.toHaveBeenCalled();
});

it("widget off: everything goes to our server as before", async () => {
  mockWidget.swap.mockResolvedValue(null);
  const s = await session(false);
  await act(async () => void (await s.requestOtp(PHONE)));
  expect(mockWidget.send).not.toHaveBeenCalled();
  expect(mockPost).toHaveBeenLastCalledWith("/v1/auth/otp/request", { anonymous: true, body: { phone_e164: PHONE } });
  await act(() => s.signUp(signUp));
  const body = (mockPost.mock.calls.at(-1) as [string, { body: Record<string, unknown> }])[1].body;
  expect(body.code).toBe("111111");
  expect(body).not.toHaveProperty("code_channel");
});
