import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { colors, radii, shadows, spacing, touch } from "../theme/tokens";
import { Text } from "./Text";

export interface SegmentedProps<T extends string> {
  options: { code: T; label: string }[];
  value: T;
  onChange: (code: T) => void;
}

/** Visual system v3: two or three equal choices in one pill (Active / Past). */
export function Segmented<T extends string>({ options, value, onChange }: SegmentedProps<T>) {
  return (
    <View style={styles.group}>
      {options.map((o) => {
        const selected = o.code === value;
        return (
          <Pressable
            key={o.code}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => onChange(o.code)}
            style={[styles.option, selected && styles.selected]}
          >
            <Text variant="bodyStrong" color={selected ? "ink" : "inkMuted"} style={styles.label}>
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
  label: { textAlign: "center" },
});
