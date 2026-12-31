import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Schemas } from "../api/types";
import { api, onSessionEnded } from "../api/instance";
import { isApiError } from "../api/errors";
import { queryKeys } from "../api/queryKeys";
import { phoneWidget } from "./phoneWidget";
import { forgetReturn } from "../lib/idReturn";
import { push } from "../lib/push";

export type SessionStatus = "loading" | "signedOut" | "signedIn";

interface SessionValue {
  status: SessionStatus;
  /** Step 1 of login. Returns the masked phone the SMS went to. */
  requestOtp: (phoneE164: string) => Promise<Schemas["OtpRequestResponse"]>;
  /** Step 2: checks the code, creates the account on first login, stores the tokens. */
  verifyOtp: (phoneE164: string, code: string) => Promise<void>;
  /** Emails a 6-digit code (sign-up, code sign-in). Returns the masked address. */
  requestEmailCode: (email: string) => Promise<Schemas["EmailCodeResponse"]>;
  /** Code sign-in by email (existing accounts only). */
  verifyEmailCode: (email: string, code: string) => Promise<void>;
  /** Phone (E.164) or email + password. */
  signInWithPassword: (identifier: string, password: string) => Promise<void>;
  /** New account: the code proves the email (email codes) or the phone (SMS codes). */
  signUp: (input: SignUpInput) => Promise<void>;
  /** Sends a reset code to the account's email or phone. Resolves even if no account
   * exists; says where codes go ("email" | "sms"). */
  forgotPassword: (identifier: string) => Promise<string>;
  /** Code + new password; signs out other devices and signs this one in. */
  resetPassword: (
    identifier: string,
    code: string,
    newPassword: string,
  ) => Promise<void>;
  /** A new phone or email, proved with a code sent to it. Other devices are signed out. */
  changePhone: (phoneE164: string, code: string, password: string) => Promise<void>;
  changeEmail: (email: string, code: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** Lost phone: revoke every session of the account on the server, then sign out here. */
  signOutEverywhere: () => Promise<void>;
}

export interface SignUpInput {
  phoneE164: string;
  code: string;
  password: string;
  displayName: string;
  email: string; // required (owner, 4 Dec 2026)
}

type TokenPair = Schemas["TokenResponse"];

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<SessionStatus>("loading");

  // Launch: a stored refresh token means "signed in"; the first API call refreshes it.
  useEffect(() => {
    let alive = true;
    api
      .hasSession()
      .then((has) => alive && setStatus(has ? "signedIn" : "signedOut"))
      .catch(() => alive && setStatus("signedOut"));
    return () => {
      alive = false;
    };
  }, []);

  // The next person on this phone must not be led to the last person's gig.
  useEffect(() => {
    if (status === "signedOut") void forgetReturn();
  }, [status]);

  // Refresh token rejected anywhere in the app -> drop cached data, back to login.
  useEffect(
    () =>
      onSessionEnded(() => {
        queryClient.clear();
        setStatus("signedOut");
      }),
    [queryClient],
  );

  const requestOtp = useCallback(
    (phoneE164: string) => {
      const meta = queryClient.getQueryData<{ phoneWidget?: boolean }>(queryKeys.meta);
      if (meta?.phoneWidget) return phoneWidget.send(phoneE164);
      phoneWidget.forget();
      return api.post("/v1/auth/otp/request", {
        anonymous: true,
        body: { phone_e164: phoneE164 },
      });
    },
    [queryClient],
  );

  const finish = useCallback(
    async (pair: TokenPair) => {
      await api.startSession(pair);
      queryClient.clear(); // nothing from a previous user may leak into this one
      setStatus("signedIn");
    },
    [queryClient],
  );

  const requestEmailCode = useCallback(
    (email: string) =>
      api.post("/v1/auth/email/code", { anonymous: true, body: { email } }),
    [],
  );

  const verifyEmailCode = useCallback(
    async (email: string, code: string) =>
      finish(
        await api.post("/v1/auth/email/verify", {
          anonymous: true,
          body: { email, code },
        }),
      ),
    [finish],
  );

  const verifyOtp = useCallback(
    async (phoneE164: string, code: string) =>
      finish(
        await api.post("/v1/auth/otp/verify", {
          anonymous: true,
          body: { phone_e164: phoneE164, code: (await phoneWidget.swap(phoneE164, code)) ?? code },
        }),
      ),
    [finish],
  );

  const signInWithPassword = useCallback(
    async (identifier: string, password: string) =>
      finish(
        await api.post("/v1/auth/password/login", {
          anonymous: true,
          body: { identifier, password },
        }),
      ),
    [finish],
  );

  const signUp = useCallback(
    async (input: SignUpInput) => {
      // Sign-up sends two different codes, one texted and one emailed, and either may be typed.
      // Not the texted one? Then our server checks it as the emailed one.
      let swapped: string | null = null;
      let channel: "sms" | "email" | undefined;
      try {
        swapped = await phoneWidget.swap(input.phoneE164, input.code);
        if (swapped) channel = "sms";
      } catch (err) {
        if (!isApiError(err, "INVALID_OTP")) throw err;
        channel = "email";
      }
      await finish(
        await api.post("/v1/auth/signup", {
          anonymous: true,
          body: {
            phone_e164: input.phoneE164,
            code: swapped ?? input.code,
            ...(channel ? { code_channel: channel } : {}),
            password: input.password,
            display_name: input.displayName,
            email: input.email,
          },
        }),
      );
    },
    [finish],
  );

  const forgotPassword = useCallback(async (identifier: string) => {
    const res = await api.post("/v1/auth/password/forgot", {
      anonymous: true,
      body: { identifier },
    });
    return res.channel ?? "sms";
  }, []);

  const resetPassword = useCallback(
    async (identifier: string, code: string, newPassword: string) =>
      finish(
        await api.post("/v1/auth/password/reset", {
          anonymous: true,
          body: { identifier, code, new_password: newPassword },
        }),
      ),
    [finish],
  );

  const changePhone = useCallback(
    async (phoneE164: string, code: string, password: string) =>
      finish(
        await api.post("/v1/me/phone", {
          body: { phone_e164: phoneE164, code: (await phoneWidget.swap(phoneE164, code)) ?? code, password },
        }),
      ),
    [finish],
  );

  const changeEmail = useCallback(
    async (email: string, code: string, password: string) =>
      finish(await api.post("/v1/me/email", { body: { email, code, password } })),
    [finish],
  );

  const signOut = useCallback(async () => {
    await push.forgetOnSignOut(); // while still signed in: this phone stops getting alerts
    await api.signOut();
    queryClient.clear();
    setStatus("signedOut");
  }, [queryClient]);

  const signOutEverywhere = useCallback(async () => {
    await push.forgetOnSignOut();
    await api.post("/v1/auth/logout-all"); // throws if offline: the caller shows the error
    await api.signOut(); // this phone's own token is already revoked; this forgets it here
    queryClient.clear();
    setStatus("signedOut");
  }, [queryClient]);

  const value = useMemo(
    () => ({
      status,
      requestOtp,
      verifyOtp,
      requestEmailCode,
      verifyEmailCode,
      signInWithPassword,
      signUp,
      forgotPassword,
      resetPassword,
      changePhone,
      changeEmail,
      signOut,
      signOutEverywhere,
    }),
    [
      status,
      requestOtp,
      verifyOtp,
      requestEmailCode,
      verifyEmailCode,
      signInWithPassword,
      signUp,
      forgotPassword,
      resetPassword,
      changePhone,
      changeEmail,
      signOut,
      signOutEverywhere,
    ],
  );
  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  );
}

export function useSession(): SessionValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession must be used inside SessionProvider");
  return ctx;
}
