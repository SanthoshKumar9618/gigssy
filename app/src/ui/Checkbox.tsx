import React from "react";
import { Pressable, StyleSheet } from "react-native";
import { colors, radii, spacing, touch } from "../theme/tokens";
import { Square, SquareCheck } from "./icons";
import { Text } from "./Text";

export interface CheckboxProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** On a soft teal panel, when ticking it is the main thing to do on the page. */
  tinted?: boolean;
}

/** A labelled checkbox: the whole row is the tap target (at least 48 dp tall). */
export function Checkbox({ label, checked, onChange, tinted = false }: CheckboxProps) {
  const Icon = checked ? SquareCheck : Square;
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={label}
      onPress={() => onChange(!checked)}
      style={[styles.row, tinted && styles.tinted]}
    >
      <Icon color={checked ? colors.tealInk : colors.inkMuted} size={24} />
      <Text variant="body" style={styles.label}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: touch.minHeight, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  tinted: {
    minHeight: touch.minHeight + 8,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    borderRadius: radii.button,
    backgroundColor: colors.tealSoft,
  },
  label: { flex: 1 },
});
