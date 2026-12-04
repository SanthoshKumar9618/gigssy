import React from "react";
import { Pressable, StyleSheet, type PressableProps } from "react-native";
import { touch } from "../theme/tokens";
import { Text } from "./Text";

export interface TextLinkProps extends Omit<PressableProps, "children" | "style"> {
  title: string;
}

/** Inline text action ("Forgot password?", "Create an account"). Looks like text, but the
 * tap area is still 48 dp tall, and screen readers hear it as a button. */
export function TextLink({ title, disabled, ...rest }: TextLinkProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      hitSlop={{ top: 8, bottom: 8 }}
      style={({ pressed }) => [styles.base, (pressed || disabled) && styles.dim]}
      {...rest}
    >
      <Text variant="bodyStrong" color="tealInk">
        {title}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { minHeight: touch.minHeight - 16, justifyContent: "center" },
  dim: { opacity: 0.55 },
});
