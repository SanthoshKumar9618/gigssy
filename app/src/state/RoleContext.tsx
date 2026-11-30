import React, { createContext, useContext, useState } from "react";

export type ActiveMode = "freelancer" | "client";

interface RoleContextValue {
  mode: ActiveMode;
  setMode: (mode: ActiveMode) => void;
  toggleMode: () => void;
}

const RoleContext = createContext<RoleContextValue | null>(null);

export function RoleProvider({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = useState<ActiveMode>("freelancer");
  const toggleMode = () =>
    setMode((prev) => (prev === "freelancer" ? "client" : "freelancer"));

  return (
    <RoleContext.Provider value={{ mode, setMode, toggleMode }}>
      {children}
    </RoleContext.Provider>
  );
}

export function useRoleMode(): RoleContextValue {
  const ctx = useContext(RoleContext);
  if (!ctx) {
    throw new Error("useRoleMode must be used inside RoleProvider");
  }
  return ctx;
}
