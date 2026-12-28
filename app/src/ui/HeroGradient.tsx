import React from "react";
import { StyleSheet, View, type ViewProps } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { heroGradient } from "../theme/tokens";

/**
 * Visual system v3: the soft peach-to-lilac panel behind the logo at the top of the home tabs
 * and sign-in. Drawn with react-native-svg (already installed), so no gradient package is needed.
 */
export function HeroGradient({
  style,
  children,
  straight = false,
  ...rest
}: ViewProps & {
  /** Top to bottom only: one colour along the whole top edge, to join a bar above it. */
  straight?: boolean;
}) {
  return (
    <View style={[styles.base, style]} {...rest}>
      <View style={StyleSheet.absoluteFill} pointerEvents="none" importantForAccessibility="no-hide-descendants">
        <Svg width="100%" height="100%">
          <Defs>
            <LinearGradient id="hero" x1="0" y1="0" x2={straight ? "0" : "0.4"} y2="1">
              {heroGradient.map((s) => (
                <Stop key={s.offset} offset={s.offset} stopColor={s.color} />
              ))}
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#hero)" />
        </Svg>
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  // The middle colour also sits behind the drawing, so there is no white flash before it paints.
  base: { overflow: "hidden", backgroundColor: heroGradient[1].color },
});
