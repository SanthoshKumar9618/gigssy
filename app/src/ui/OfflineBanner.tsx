import React from "react";
import { StyleSheet, View } from "react-native";
import { useOnline } from "../api/online";
import { useT } from "../i18n";
import { colors, spacing } from "../theme/tokens";
import { CircleAlert } from "./icons";
import { Text } from "./Text";

/** A strip at the top of the screen while Gigssy can't be reached. Goes away by itself. */
export function OfflineBanner() {
  const online = useOnline();
  const { t } = useT();
  if (online) return null;
  return (
    <View style={styles.banner} accessible accessibilityLabel={t("offline.a11y")}>
      <CircleAlert color={colors.amberInk} size={20} />
      <View style={styles.text}>
        <Text variant="bodyStrong" color="amberInk">
          {t("offline.title")}
        </Text>
        <Text variant="caption" color="amberInk">
          {t("offline.body")}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.amberSoft,
  },
  text: { flex: 1 },
});
