import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { type ActiveMode, useRoleMode } from "../state/RoleContext";
import { colors, radii, spacing, touch } from "../theme/tokens";
import { Text } from "../ui";
import { useT } from "../i18n";

/** Each side of the app has its own home tab; switching sides lands there. */
export const HOME_TAB: Record<ActiveMode, "/(tabs)/feed" | "/(tabs)/post"> = {
  freelancer: "/(tabs)/feed",
  client: "/(tabs)/post",
};

/**
 * "Find work" / "Need help" at the top of both home tabs (UI redesign, Dec 2026). One account,
 * two jobs, one tap: before this the switch was buried in Profile. The Profile card still works.
 */
export function RoleSwitch() {
  const { mode, setMode } = useRoleMode();
  const router = useRouter();
  const { t } = useT();

  const choose = (next: ActiveMode) => {
    if (next === mode) return;
    setMode(next);
    router.replace(HOME_TAB[next]);
  };

  const options: { code: ActiveMode; label: string }[] = [
    { code: "freelancer", label: t("onb.findWork") },
    { code: "client", label: t("onb.needHelp") },
  ];

  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={t("role.group")} style={styles.group}>
      {options.map((o) => {
        const selected = o.code === mode;
        return (
          <Pressable
            key={o.code}
            accessibilityRole="radio"
            accessibilityState={{ selected, checked: selected }}
            onPress={() => choose(o.code)}
            style={[styles.option, selected && styles.selected]}
          >
            <Text variant="bodyStrong" color={selected ? "onDark" : "ink"}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  group: {
    flexDirection: "row",
    gap: spacing.xs,
    padding: spacing.xs,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radii.md + 2,
  },
  option: {
    flex: 1,
    minHeight: touch.minHeight - 4,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.sm + 2,
  },
  selected: { backgroundColor: colors.ink },
});
