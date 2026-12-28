import React from "react";
import { Pressable, StyleSheet, type PressableProps } from "react-native";
import { touch, type ColorName } from "../theme/tokens";
import { Text } from "./Text";

export interface TextLinkProps extends Omit<PressableProps, "children" | "style"> {
  title: string;
  /** Quieter than teal for an action that shouldn't compete (Sign out). */
  color?: ColorName;
}

/** Inline text action ("Forgot password?", "Create an account"). Looks like text, but the
 * tap area is still 48 dp tall, and screen readers hear it as a button. */
export function TextLink({ title, color = "tealInk", disabled, ...rest }: TextLinkProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      style={({ pressed }) => [styles.base, (pressed || disabled) && styles.dim]}
      {...rest}
    >
      <Text variant="bodyStrong" color={color}>
        {title}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { minHeight: touch.minHeight, justifyContent: "center" },
  dim: { opacity: 0.55 },
});
