import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { useInbox } from "../api/queries";
import { Bell } from "../ui/icons";
import { colors, radii, touch } from "../theme/tokens";
import { useT } from "../i18n";

/** How many inbox alerts are unread. Undefined data (loading, offline) counts as none. */
export function unreadAlerts(items: { read: boolean }[] | undefined): number {
  return (items ?? []).filter((i) => !i.read).length;
}

/** Bell in the home header: opens the inbox; a dot when something is unread. */
export function AlertsButton() {
  const router = useRouter();
  const { t } = useT();
  const inbox = useInbox();
  const unread = unreadAlerts(inbox.data?.items as { read: boolean }[] | undefined);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={unread > 0 ? t("home.alertsNew", { n: unread }) : t("home.alerts")}
      onPress={() => router.push("/inbox")}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
    >
      <Bell color={colors.ink} size={20} />
      {unread > 0 ? <View testID="alerts-dot" style={styles.dot} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    width: touch.minHeight,
    height: touch.minHeight,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { backgroundColor: colors.paper },
  dot: {
    position: "absolute",
    top: 10,
    right: 11,
    width: 10,
    height: 10,
    borderRadius: radii.pill,
    backgroundColor: colors.coralInk,
    borderWidth: 2,
    borderColor: colors.surface,
  },
});
