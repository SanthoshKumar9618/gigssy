import React from "react";
import { Pressable, StyleSheet } from "react-native";
import { colors, radii, spacing } from "../theme/tokens";
import { Text } from "./Text";

export interface ChipProps {
  label: string;
  selected?: boolean;
  onPress: () => void;
}

/** A filter toggle. 40 dp tall plus a 4 dp hit slop = 48 dp tap target. */
export function Chip({ label, selected = false, onPress }: ChipProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      hitSlop={4}
      onPress={onPress}
      style={[styles.chip, selected && styles.selected]}
    >
      <Text variant="caption" color={selected ? "paper" : "ink"} style={styles.text}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: 40,
    justifyContent: "center",
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  selected: { backgroundColor: colors.ink, borderColor: colors.ink },
  text: { textTransform: "capitalize" },
});
