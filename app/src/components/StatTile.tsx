import React from "react";
import { StyleSheet, View } from "react-native";
import { colors, shadows, spacing, type ColorName } from "../theme/tokens";
import { Text } from "../ui";

/** A number with its name under it; three of them share a row. */
export function StatTile({ value, label, color = "ink" }: { value: string; label: string; color?: ColorName }) {
  return (
    <View accessible accessibilityLabel={`${value} ${label}`} style={styles.tile}>
      <Text variant="money" color={color} style={styles.value}>
        {value}
      </Text>
      <Text variant="caption" color="inkMuted" style={styles.label}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tile: {
    flex: 1,
    alignItems: "center",
    paddingVertical: spacing.sm + 2,
    paddingHorizontal: spacing.xs,
    borderRadius: 16,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  value: { fontSize: 20, lineHeight: 26 },
  label: { textAlign: "center" },
});
