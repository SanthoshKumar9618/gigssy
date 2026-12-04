import React from "react";
import { Pressable, StyleSheet } from "react-native";
import { colors, spacing, touch } from "../theme/tokens";
import { Square, SquareCheck } from "./icons";
import { Text } from "./Text";

export interface CheckboxProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

/** A labelled checkbox: the whole row is the tap target (at least 48 dp tall). */
export function Checkbox({ label, checked, onChange }: CheckboxProps) {
  const Icon = checked ? SquareCheck : Square;
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={label}
      onPress={() => onChange(!checked)}
      style={styles.row}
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
  label: { flex: 1 },
});
