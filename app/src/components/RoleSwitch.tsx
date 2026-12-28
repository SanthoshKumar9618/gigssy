import React from "react";
import { useRouter } from "expo-router";
import { useT } from "../i18n";
import { useRoleMode, type ActiveMode } from "../state/RoleContext";
import { Segmented } from "../ui";

/**
 * "Find work / Need help" at the top of Jobs and My gigs (redesign step 3, 22 Dec 2026). One
 * account can do both; this picks the side, and the bottom bar changes with it.
 */
export function RoleSwitch() {
  const router = useRouter();
  const { t } = useT();
  const { mode, setMode } = useRoleMode();

  function pick(next: ActiveMode) {
    if (next === mode) return;
    setMode(next);
    router.navigate(next === "client" ? "/(tabs)/post" : "/(tabs)/feed");
  }

  return (
    <Segmented<ActiveMode>
      accent
      label={t("home.iWantTo")}
      options={[
        { code: "freelancer", label: t("onb.findWork") },
        { code: "client", label: t("onb.needHelp") },
      ]}
      value={mode}
      onChange={pick}
    />
  );
}
