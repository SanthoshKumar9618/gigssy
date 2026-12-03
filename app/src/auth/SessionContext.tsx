import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Schemas } from "../api/types";
import { api, onSessionEnded } from "../api/instance";

export type SessionStatus = "loading" | "signedOut" | "signedIn";

interface SessionValue {
  status: SessionStatus;
  /** Step 1 of login. Returns the masked phone the SMS went to. */
  requestOtp: (phoneE164: string) => Promise<Schemas["OtpRequestResponse"]>;
  /** Step 2: checks the code, creates the account on first login, stores the tokens. */
  verifyOtp: (phoneE164: string, code: string) => Promise<void>;
  signOut: () => Promise<void>;
}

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

  // Refresh token rejected anywhere in the app -> drop cached data, back to login.
  useEffect(
    () =>
      onSessionEnded(() => {
        queryClient.clear();
        setStatus("signedOut");
      }),
    [queryClient]
  );

  const requestOtp = useCallback(
    (phoneE164: string) =>
      api.post("/v1/auth/otp/request", { anonymous: true, body: { phone_e164: phoneE164 } }),
    []
  );

  const verifyOtp = useCallback(
    async (phoneE164: string, code: string) => {
      const pair = await api.post("/v1/auth/otp/verify", {
        anonymous: true,
        body: { phone_e164: phoneE164, code },
      });
      await api.startSession(pair);
      queryClient.clear(); // nothing from a previous user may leak into this one
      setStatus("signedIn");
    },
    [queryClient]
  );

  const signOut = useCallback(async () => {
    await api.signOut();
    queryClient.clear();
    setStatus("signedOut");
  }, [queryClient]);

  const value = useMemo(
    () => ({ status, requestOtp, verifyOtp, signOut }),
    [status, requestOtp, verifyOtp, signOut]
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession must be used inside SessionProvider");
  return ctx;
}
