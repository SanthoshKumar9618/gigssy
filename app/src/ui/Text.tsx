import React from "react";
import { Text as RNText, type TextProps as RNTextProps } from "react-native";
import { colors, type ColorName, type, type TypeVariant } from "../theme/tokens";

export interface TextProps extends RNTextProps {
  variant?: TypeVariant;
  color?: ColorName;
}

/** All app text goes through this, so every string uses the type scale and brand fonts. */
export function Text({ variant = "body", color = "ink", style, ...rest }: TextProps) {
  return (
    <RNText
      // Respect the phone's font-size setting, but cap it so layouts don't break.
      maxFontSizeMultiplier={1.6}
      style={[type[variant], { color: colors[color] }, style]}
      {...rest}
    />
  );
}
