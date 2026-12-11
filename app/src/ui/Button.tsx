import React from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  View,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { colors, fonts, radii, shadows, spacing, touch, type ColorName } from "../theme/tokens";
import { Text } from "./Text";

export type ButtonVariant = "primary" | "accent" | "secondary" | "ghost" | "danger";

export interface ButtonProps extends Omit<PressableProps, "children" | "style"> {
  title: string;
  variant?: ButtonVariant;
  /** Shows a spinner and ignores taps: use while the request is in flight (no double submit). */
  loading?: boolean;
  /** Stretch to the parent's width. */
  block?: boolean;
  icon?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

/**
 * Visual system v2: `accent` is the amber button, the ONE action per screen that moves a gig
 * forward (post, accept, unlock, send rating). `primary` is the dark navy button.
 */
const look: Record<ButtonVariant, { bg: string; border: string; text: ColorName }> = {
  primary: { bg: colors.ink, border: colors.ink, text: "onDark" },
  accent: { bg: colors.amber, border: colors.amber, text: "navy" },
  secondary: { bg: colors.surface, border: colors.borderStrong, text: "ink" },
  ghost: { bg: "transparent", border: "transparent", text: "tealInk" },
  danger: { bg: colors.surface, border: colors.coralBorder, text: "coralInk" },
};

export function Button({
  title,
  variant = "primary",
  loading = false,
  disabled = false,
  block = false,
  icon,
  style,
  ...rest
}: ButtonProps) {
  const v = look[variant];
  const inactive = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: inactive, busy: loading }}
      disabled={inactive}
      style={({ pressed }) => [
        styles.base,
        { backgroundColor: v.bg, borderColor: v.border },
        variant === "accent" && !inactive && styles.accent,
        block && styles.block,
        pressed && styles.pressed,
        disabled && !loading && styles.disabled,
        style,
      ]}
      {...rest}
    >
      {loading ? (
        <ActivityIndicator color={colors[v.text]} testID="button-spinner" />
      ) : (
        <View style={styles.row}>
          {icon}
          <Text variant="bodyStrong" color={v.text} style={[styles.title, variant === "accent" && styles.accentTitle]}>
            {title}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: touch.minHeight + 4,
    maxWidth: "100%",
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.button,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "flex-start",
  },
  title: { flexShrink: 1, textAlign: "center" }, // wraps at large font sizes
  block: { alignSelf: "stretch" },
  accent: { minHeight: touch.minHeight + 6, ...shadows.accent },
  accentTitle: { fontFamily: fonts.sansBold, fontSize: 16 },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  pressed: { opacity: 0.85 },
  disabled: { opacity: 0.45 },
});
