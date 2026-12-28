import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { colors, radii, spacing, touch } from "../theme/tokens";
import { Text } from "./Text";
import { Minus, Plus } from "./icons";

export interface StepperProps {
  label: string;
  value: string;
  onLess: () => void;
  onMore: () => void;
  /** What a screen reader says for − and +, e.g. "Fewer people". */
  lessLabel: string;
  moreLabel: string;
  lessOff?: boolean;
  moreOff?: boolean;
  error?: string;
}

/** A number in a field-shaped box with − and + (redesign step 4.7): people, hours. */
export function Stepper({ label, value, onLess, onMore, lessLabel, moreLabel, lessOff = false, moreOff = false, error }: StepperProps) {
  return (
    <View style={styles.wrap}>
      <Text variant="label" color="inkMuted">
        {label}
      </Text>
      <View style={[styles.box, error ? styles.boxError : null]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={lessLabel}
          disabled={lessOff}
          onPress={onLess}
          style={[styles.button, lessOff && styles.off]}
        >
          <Minus color={colors.ink} size={18} />
        </Pressable>
        <Text variant="money" accessibilityLiveRegion="polite">
          {value}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={moreLabel}
          disabled={moreOff}
          onPress={onMore}
          style={[styles.button, styles.more, moreOff && styles.off]}
        >
          <Plus color={colors.onPrimary} size={18} />
        </Pressable>
      </View>
      {error ? (
        <Text variant="caption" color="coralInk" role="alert">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.xs },
  box: {
    minHeight: touch.minHeight + 4,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    borderRadius: radii.md + 2,
    overflow: "hidden",
  },
  boxError: { borderColor: colors.coralInk },
  button: {
    width: touch.minHeight,
    minHeight: touch.minHeight,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.md,
    backgroundColor: colors.paper,
  },
  more: { backgroundColor: colors.amber },
  off: { opacity: 0.4 },
});
