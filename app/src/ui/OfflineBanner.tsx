import React from "react";
import { StyleSheet, View } from "react-native";
import { OFFLINE_TITLE, useOnline } from "../api/online";
import { colors, spacing } from "../theme/tokens";
import { CircleAlert } from "./icons";
import { Text } from "./Text";

/** A strip at the top of the screen while Gigssy can't be reached. Goes away by itself. */
export function OfflineBanner() {
  const online = useOnline();
  if (online) return null;
  return (
    <View style={styles.banner} accessible accessibilityLabel={`${OFFLINE_TITLE}. Reconnecting by itself.`}>
      <CircleAlert color={colors.amberInk} size={20} />
      <View style={styles.text}>
        <Text variant="bodyStrong" color="amberInk">
          {OFFLINE_TITLE}
        </Text>
        <Text variant="caption" color="amberInk">
          Check your data or Wi-Fi. We reconnect by ourselves; until then this may be out of date.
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
