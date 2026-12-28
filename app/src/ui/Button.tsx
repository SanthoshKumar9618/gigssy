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

export type ButtonVariant = "accent" | "secondary" | "ghost" | "danger" | "destructive";

export interface ButtonProps extends Omit<PressableProps, "children" | "style"> {
  title: string;
  variant?: ButtonVariant;
  /** Shows a spinner and ignores taps: use while the request is in flight (no double submit). */
  loading?: boolean;
  /** Words next to the spinner ("Saving…"). Without them the title stays, so the button is never
   * only a dot. */
  loadingTitle?: string;
  /** Stretch to the parent's width. */
  block?: boolean;
  /** Side by side with other buttons: share the row equally; a lone one fills it. */
  grow?: boolean;
  icon?: React.ReactNode;
  /** After the title, e.g. an arrow for "continue". */
  iconAfter?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

/**
 * Visual system v3: pill buttons. `accent` is the terracotta one, the ONE action per screen that moves
 * things forward (sign in, post, accept, unlock); the rest are white, text-only or danger.
 */
const look: Record<ButtonVariant, { bg: string; border: string; text: ColorName }> = {
  accent: { bg: colors.amber, border: colors.amber, text: "onPrimary" },
  secondary: { bg: colors.surface, border: colors.borderStrong, text: "ink" },
  ghost: { bg: "transparent", border: "transparent", text: "tealInk" },
  danger: { bg: colors.surface, border: colors.coralBorder, text: "coralInk" },
  // The last tap of something that can't be undone; `danger` only opens the question.
  destructive: { bg: colors.coralInk, border: colors.coralInk, text: "onPrimary" },
};

export function Button({
  title,
  variant = "accent",
  loading = false,
  loadingTitle,
  disabled = false,
  block = false,
  grow = false,
  icon,
  iconAfter,
  style,
  ...rest
}: ButtonProps) {
  const v = look[variant];
  const inactive = disabled || loading;
  const off = disabled && !loading; // can't be pressed yet: plain grey, still readable
  const textColor: ColorName = off ? "inkMuted" : v.text;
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
        grow && styles.grow,
        pressed && styles.pressed,
        off && variant !== "ghost" && styles.disabled,
        style,
      ]}
      {...rest}
    >
      {loading ? (
        <View style={styles.row}>
          <ActivityIndicator color={colors[v.text]} testID="button-spinner" />
          <Text variant="bodyStrong" color={v.text} style={[styles.title, variant === "accent" && styles.accentTitle]}>
            {loadingTitle ?? title}
          </Text>
        </View>
      ) : (
        <View style={styles.row}>
          {icon}
          <Text variant="bodyStrong" color={textColor} style={[styles.title, variant === "accent" && styles.accentTitle]}>
            {title}
          </Text>
          {iconAfter}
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
    borderRadius: radii.pill,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "flex-start",
  },
  title: { flexShrink: 1, textAlign: "center" }, // wraps at large font sizes
  block: { alignSelf: "stretch" },
  grow: { flexGrow: 1, flexShrink: 1, flexBasis: 130, alignSelf: "stretch" },
  accent: { minHeight: touch.minHeight + 6, ...shadows.accent },
  accentTitle: { fontFamily: fonts.sansBold, fontSize: 16 },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  pressed: { opacity: 0.85 },
  disabled: { backgroundColor: colors.track, borderColor: colors.track },
});
