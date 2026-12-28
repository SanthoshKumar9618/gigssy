import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { colors, radii, shadows, spacing, touch } from "../theme/tokens";
import { Text } from "./Text";

export interface SegmentedProps<T extends string> {
  options: { code: T; label: string }[];
  value: T;
  onChange: (code: T) => void;
  /** The chosen one in the action colour: for the one switch that changes the whole app. */
  accent?: boolean;
  /** What is being chosen, for screen readers. */
  label?: string;
}

/** Visual system v3: two or three equal choices in one pill (Active / Past). */
export function Segmented<T extends string>({ options, value, onChange, accent = false, label }: SegmentedProps<T>) {
  return (
    <View role="group" aria-label={label} style={[styles.group, accent && styles.groupAccent]}>
      {options.map((o) => {
        const selected = o.code === value;
        return (
          <Pressable
            key={o.code}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => onChange(o.code)}
            style={[styles.option, selected && styles.selected, selected && accent && styles.selectedAccent]}
          >
            <Text variant="bodyStrong" color={selected ? (accent ? "onPrimary" : "ink") : accent ? "ink" : "inkMuted"} style={styles.label}>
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
    backgroundColor: colors.track,
    borderRadius: radii.xl,
  },
  option: {
    flex: 1,
    minHeight: touch.minHeight,
    paddingHorizontal: spacing.xs,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.xl - spacing.xs,
  },
  selected: { backgroundColor: colors.surface, ...shadows.card },
  groupAccent: { backgroundColor: colors.surface },
  selectedAccent: { backgroundColor: colors.amber },
  label: { textAlign: "center" },
});
