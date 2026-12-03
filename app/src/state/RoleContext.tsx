import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import * as SecureStore from "expo-secure-store";

export type ActiveMode = "freelancer" | "client";

interface RoleContextValue {
  mode: ActiveMode;
  setMode: (mode: ActiveMode) => void;
  toggleMode: () => void;
}

const RoleContext = createContext<RoleContextValue | null>(null);
const KEY = "gigssy.active_mode";

/**
 * "Find Work" (freelancer) or "Need Help" (client). One account can do both; this is just
 * which side the app shows first. Saved on the phone so it survives restarts.
 */
export function RoleProvider({ children }: { children: React.ReactNode }) {
  const [mode, setModeState] = useState<ActiveMode>("freelancer");

  useEffect(() => {
    SecureStore.getItemAsync(KEY)
      .then((saved) => {
        if (saved === "client" || saved === "freelancer") setModeState(saved);
      })
      .catch(() => undefined);
  }, []);

  const setMode = useCallback((next: ActiveMode) => {
    setModeState(next);
    void SecureStore.setItemAsync(KEY, next).catch(() => undefined);
  }, []);

  const toggleMode = useCallback(
    () => setMode(mode === "freelancer" ? "client" : "freelancer"),
    [mode, setMode]
  );

  const value = useMemo(() => ({ mode, setMode, toggleMode }), [mode, setMode, toggleMode]);
  return <RoleContext.Provider value={value}>{children}</RoleContext.Provider>;
}

export function useRoleMode(): RoleContextValue {
  const ctx = useContext(RoleContext);
  if (!ctx) {
    throw new Error("useRoleMode must be used inside RoleProvider");
  }
  return ctx;
}
