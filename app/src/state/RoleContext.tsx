import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import * as SecureStore from "expo-secure-store";
import { useFocusEffect } from "expo-router";

export type ActiveMode = "freelancer" | "client";

interface RoleContextValue {
  mode: ActiveMode;
  setMode: (mode: ActiveMode) => void;
}

const RoleContext = createContext<RoleContextValue | null>(null);
const KEY = "gigssy.active_mode";

/**
 * "Find Work" (freelancer) or "Need Help" (client). One account can do both; this is just
 * which side the app shows first. Saved on the phone so it survives restarts.
 */
export function RoleProvider({ children }: { children: React.ReactNode }) {
  const [mode, setModeState] = useState<ActiveMode>("freelancer");

  const chosen = useRef(false);

  useEffect(() => {
    SecureStore.getItemAsync(KEY)
      .then((saved) => {
        // An alert can open the other side before the saved one is read: that choice wins.
        if (chosen.current) return;
        if (saved === "client" || saved === "freelancer") setModeState(saved);
      })
      .catch(() => undefined);
  }, []);

  const setMode = useCallback((next: ActiveMode) => {
    chosen.current = true;
    setModeState(next);
    void SecureStore.setItemAsync(KEY, next).catch(() => undefined);
  }, []);

  const value = useMemo(() => ({ mode, setMode }), [mode, setMode]);
  return <RoleContext.Provider value={value}>{children}</RoleContext.Provider>;
}

/**
 * For a tab that belongs to one side: opening it, also from an alert or after posting a gig,
 * picks that side, so the bottom bar never shows the other one.
 */
export function useSide(side: ActiveMode): void {
  const { setMode } = useRoleMode();
  useFocusEffect(useCallback(() => setMode(side), [setMode, side]));
}

export function useRoleMode(): RoleContextValue {
  const ctx = useContext(RoleContext);
  if (!ctx) {
    throw new Error("useRoleMode must be used inside RoleProvider");
  }
  return ctx;
}
