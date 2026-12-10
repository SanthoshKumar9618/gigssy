import React, { useState } from "react";
import { StyleSheet, TextInput, View, type TextInputProps } from "react-native";
import { colors, radii, spacing, touch, type } from "../theme/tokens";
import { Text } from "./Text";

export interface TextFieldProps extends TextInputProps {
  label: string;
  /** Shown in red under the field and announced by screen readers. */
  error?: string | null;
  hint?: string;
  /** Small control inside the right edge of the box (e.g. show/hide password). */
  right?: React.ReactNode;
}

export function TextField({
  label,
  error,
  hint,
  right,
  style,
  onFocus,
  onBlur,
  ...rest
}: TextFieldProps) {
  const [focused, setFocused] = useState(false);
  const borderColor = error ? colors.coral : focused ? colors.teal : colors.inkFaint;
  return (
    <View style={styles.wrap}>
      <Text variant="label" color="inkMuted">
        {label}
      </Text>
      <View>
      <TextInput
        accessibilityLabel={label}
        maxFontSizeMultiplier={2}
        accessibilityHint={hint}
        placeholderTextColor={colors.inkFaint}
        style={[styles.input, { borderColor }, right ? styles.withRight : null, style]}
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

const styles = StyleSheet.create({
  wrap: { gap: spacing.xs },
  input: {
    ...type.body,
    color: colors.ink,
    minHeight: touch.minHeight,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.md,
  },
  withRight: { paddingRight: touch.minHeight + spacing.xs },
  right: {
    position: "absolute",
    right: 0,
    top: 0,
    bottom: 0,
    width: touch.minHeight,
    alignItems: "center",
    justifyContent: "center",
  },
});
