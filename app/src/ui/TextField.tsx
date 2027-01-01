import React, { useState } from "react";
import { StyleSheet, TextInput, View, type TextInputProps } from "react-native";
import { colors, radii, spacing, touch, type } from "../theme/tokens";
import type { Lock } from "./icons";
import { Text } from "./Text";

export interface TextFieldProps extends TextInputProps {
  label: string;
  /** Shown in red under the field and announced by screen readers. */
  error?: string | null;
  hint?: string;
  /** Small control inside the right edge of the box (e.g. show/hide password). */
  right?: React.ReactNode;
  /** Fixed text inside the left edge, e.g. "+91" before a mobile number (U4). */
  prefix?: string;
  /** Icon inside the left edge. Gives the taller, soft-filled box of the sign-in pages. */
  Icon?: typeof Lock;
}

export function TextField({
  label,
  error,
  hint,
  right,
  prefix,
  Icon,
  style,
  onFocus,
  onBlur,
  ...rest
}: TextFieldProps) {
  const [focused, setFocused] = useState(false);
  // Visual system v2: soft grey outline at rest, 2 px teal when typing, coral on error.
  const borderColor = error ? colors.coralInk : focused ? colors.teal : colors.borderStrong;
  return (
    <View style={styles.wrap}>
      <Text variant={Icon ? "bodyStrong" : "label"} color={Icon ? "ink" : "inkMuted"}>
        {label}
      </Text>
      <View>
      <TextInput
        accessibilityLabel={label}
        maxFontSizeMultiplier={2}
        accessibilityHint={hint}
        placeholderTextColor={colors.inkFaint}
        style={[
          styles.input,
          Icon ? styles.soft : null,
          { borderColor },
          focused || error ? styles.inputStrong : null,
          right ? styles.withRight : null,
          Icon ? styles.withIcon : null,
          prefix ? (Icon ? styles.withIconAndPrefix : styles.withPrefix) : null,
          style,
        ]}
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
        {...rest}
      />
      {Icon ? (
        <View style={styles.icon} pointerEvents="none">
          <Icon size={20} color={error ? colors.coralInk : focused ? colors.teal : colors.inkMuted} />
        </View>
      ) : null}
      {prefix ? (
        <View style={[styles.prefix, Icon ? styles.prefixAfterIcon : null]} pointerEvents="none" importantForAccessibility="no-hide-descendants">
          <Text variant="bodyStrong" color="inkMuted">
            {prefix}
          </Text>
        </View>
      ) : null}
      {right ? <View style={styles.right}>{right}</View> : null}
      </View>
      {error ? (
        <Text variant="caption" color="coralInk" accessibilityLiveRegion="polite" role="alert">
          {error}
        </Text>
      ) : hint ? (
        <Text variant="caption" color="inkMuted">
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

const ICON_SPACE = spacing.md + 2 + 20 + spacing.sm + 2; // edge, icon, gap

const styles = StyleSheet.create({
  wrap: { gap: spacing.xs },
  input: {
    ...type.body,
    color: colors.ink,
    minHeight: touch.minHeight + 4,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderRadius: radii.md + 2,
    paddingHorizontal: spacing.md,
  },
  // Thicker edge while focused or wrong; padding shrinks by the same 0.5 px so text doesn't jump.
  inputStrong: { borderWidth: 2, paddingHorizontal: spacing.md - 0.5 },
  withRight: { paddingRight: touch.minHeight + spacing.xs },
  soft: { minHeight: touch.minHeight + 8, borderRadius: radii.button, backgroundColor: colors.paper },
  withIcon: { paddingLeft: ICON_SPACE },
  withIconAndPrefix: { paddingLeft: ICON_SPACE + 46 },
  icon: { position: "absolute", left: spacing.md + 2, top: 0, bottom: 0, justifyContent: "center" },
  prefixAfterIcon: { left: ICON_SPACE },
  withPrefix: { paddingLeft: spacing.md + 44 },
  prefix: {
    position: "absolute",
    left: spacing.md,
    top: 0,
    bottom: 0,
    width: 36,
    justifyContent: "center",
    borderRightWidth: 1,
    borderRightColor: colors.border,
  },
  right: {
    position: "absolute",
    right: 0,
    top: 0,
    bottom: 0,
    width: touch.minHeight + 4,
    alignItems: "center",
    justifyContent: "center",
  },
});
