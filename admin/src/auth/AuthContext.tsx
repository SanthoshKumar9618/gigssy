import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { gigssyWebApi, onSessionExpired } from "../api/client";
import type { Me } from "../api/types";

export const STAFF_ROLES = ["reviewer", "admin"] as const;

export function isStaff(me: Pick<Me, "roles"> | null | undefined): boolean {
  return !!me && me.roles.some((role) => (STAFF_ROLES as readonly string[]).includes(role));
}

type AuthState =
  | { status: "loading" }
  | { status: "anonymous" }
  | { status: "authenticated"; me: Me };

interface AuthContextValue {
  state: AuthState;
  /** A code to an email (has "@") or a mobile number (E.164); returns where it went. */
  requestOtp(target: string): Promise<string>;
  login(target: string, code: string): Promise<Me>;
  /** Mobile number (E.164) or email + password. */
  loginWithPassword(identifier: string, password: string): Promise<Me>;
  logout(): Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: "loading" });

  // On first load the access token (memory-only) is gone; try the refresh token once.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const restored = await gigssyWebApi.restoreSession();
      if (cancelled) return;
      if (!restored) {
        setState({ status: "anonymous" });
        return;
      }
      try {
        const me = await gigssyWebApi.getMe();
        if (!cancelled) setState({ status: "authenticated", me });
      } catch {
        if (!cancelled) setState({ status: "anonymous" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => onSessionExpired(() => setState({ status: "anonymous" })), []);

  const requestOtp = useCallback(async (target: string) => {
    if (target.includes("@")) return (await gigssyWebApi.requestEmailCode(target)).email_masked;
    return `…${(await gigssyWebApi.requestOtp(target)).phone_last4}`;
  }, []);

  const login = useCallback(async (target: string, code: string) => {
    if (target.includes("@")) await gigssyWebApi.verifyEmailCode(target, code);
    else await gigssyWebApi.verifyOtp(target, code);
    const me = await gigssyWebApi.getMe();
    setState({ status: "authenticated", me });
    return me;
  }, []);

  const loginWithPassword = useCallback(async (identifier: string, password: string) => {
    await gigssyWebApi.passwordLogin(identifier, password);
    const me = await gigssyWebApi.getMe();
    setState({ status: "authenticated", me });
    return me;
  }, []);

  const logout = useCallback(async () => {
    await gigssyWebApi.logout();
    setState({ status: "anonymous" });
  }, []);

  const value = useMemo(
    () => ({ state, requestOtp, login, loginWithPassword, logout }),
    [state, requestOtp, login, loginWithPassword, logout]
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
