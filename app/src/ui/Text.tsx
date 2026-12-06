import React from "react";
import { Text as RNText, type TextProps as RNTextProps } from "react-native";
import { colors, type ColorName, type, type TypeVariant } from "../theme/tokens";

export interface TextProps extends RNTextProps {
  variant?: TypeVariant;
  color?: ColorName;
}

const HEADERS = new Set<TypeVariant>(["display", "title", "heading"]);

/**
 * All app text goes through this, so every string uses the type scale and brand fonts.
 * Also the accessibility defaults: titles are headings (screen readers jump between them) and
 * role="alert" / "status" text is read out when it appears on Android.
 */
export function Text({ variant = "body", color = "ink", style, ...rest }: TextProps) {
  const header = HEADERS.has(variant);
  const role = rest.role ?? rest.accessibilityRole;
  const live = role === "alert" || role === "status";
  return (
    <RNText
      // Follow the phone's font size up to 200%; titles are big already, so they stop earlier.
      maxFontSizeMultiplier={header || variant === "money" ? 1.6 : 2}
      accessibilityRole={header && !role ? "header" : undefined}
      accessibilityLiveRegion={live ? "polite" : undefined}
      style={[type[variant], { color: colors[color] }, style]}
      {...rest}
    />
  );
}
