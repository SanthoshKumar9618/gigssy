import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import * as SecureStore from "expo-secure-store";
import { useFocusEffect } from "expo-router";
import { useMe } from "../api/queries";
import { useSession } from "../auth/SessionContext";

export type ActiveMode = "freelancer" | "client";

interface RoleContextValue {
  mode: ActiveMode;
  setMode: (mode: ActiveMode) => void;
}

const RoleContext = createContext<RoleContextValue | null>(null);
const KEY = "gigssy.active_mode";

/**
 * "Find Work" (freelancer) or "Need Help" (client). One account can do both; this is just
 * which side the app shows first. The last side is saved on the phone; on a phone that has none
 * (new, or after signing out) an account with only one role opens on that role's side.
 */
export function RoleProvider({ children }: { children: React.ReactNode }) {
  const { status } = useSession();
  const roles = useMe().data?.roles;
  const [picked, setPicked] = useState<ActiveMode | null>(null);
  const [looked, setLooked] = useState(false); // the phone was asked for a saved side

  const chosen = useRef(false);

  useEffect(() => {
    if (status === "loading") return;
    if (status === "signedOut") {
      // The next person on this phone must not open on the last person's side.
      chosen.current = false;
      setPicked(null);
      setLooked(false);
      void SecureStore.deleteItemAsync(KEY).catch(() => undefined);
      return;
    }
    let stale = false;
    SecureStore.getItemAsync(KEY)
      .then((saved) => {
        // An alert can open the other side before the saved one is read: that choice wins.
        if (stale || chosen.current) return;
        if (saved === "client" || saved === "freelancer") setPicked(saved);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!stale) setLooked(true);
      });
    return () => {
      stale = true;
    };
  }, [status]);

  const onlyClient = !!roles?.includes("client") && !roles.includes("freelancer");
  const mode: ActiveMode = picked ?? (looked && onlyClient ? "client" : "freelancer");

  const setMode = useCallback((next: ActiveMode) => {
    chosen.current = true;
    setPicked(next);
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
