import React from "react";
import { Pressable, StyleSheet } from "react-native";
import { colors, radii, spacing, touch } from "../theme/tokens";
import { Text } from "./Text";

export interface ChipProps {
  label: string;
  selected?: boolean;
  onPress: () => void;
  /** What a screen reader says when the label alone isn't enough (e.g. "ಕನ್ನಡ, Kannada"). */
  accessibilityLabel?: string;
  /** Optional leading picture, e.g. a category tile (Visual system v2). */
  icon?: React.ReactNode;
  /** No capital on every word: a detail is a short sentence, and "iPhone" keeps its small i. */
  asWritten?: boolean;
}

/** A filter toggle. A real 48 dp: Android cuts hitSlop off at the parent's edge. */
export function Chip({ label, selected = false, onPress, accessibilityLabel, icon, asWritten = false }: ChipProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={[styles.chip, icon ? styles.withIcon : null, selected && styles.selected]}
    >
      {icon}
      <Text variant="caption" color={selected ? "onPrimary" : "ink"} style={asWritten ? undefined : styles.text}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: touch.minHeight,
    minWidth: touch.minHeight,
    justifyContent: "center",
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  withIcon: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingLeft: spacing.sm },
  selected: { backgroundColor: colors.amber, borderColor: colors.amber },
  text: { textTransform: "capitalize" },
});
