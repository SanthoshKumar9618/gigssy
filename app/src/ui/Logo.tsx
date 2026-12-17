import React from "react";
import { Image, StyleSheet, View } from "react-native";
// Generated from the designer's "Gigssy logo.pdf" (see DEVELOPER_GUIDE section 29).
import MARK from "../../assets/images/logo-mark.png";
import WORDMARK from "../../assets/images/wordmark.png";
import { colors, fonts, spacing } from "../theme/tokens";
import { Text } from "./Text";

const WORDMARK_RATIO = 648 / 218; // width / height of wordmark.png

export interface LogoProps {
  /** Height of the icon in dp; the wordmark scales with it. */
  size?: number;
  tagline?: boolean;
  /** On the navy brand colour: wordmark and tagline turn light. */
  onDark?: boolean;
}

/** Ticket icon + "Gigssy" wordmark (+ tagline). */
export function Logo({ size = 56, tagline = true, onDark = false }: LogoProps) {
  const wordHeight = size * 0.62;
  return (
    <View style={[styles.row, { gap: Math.round(size * 0.25) }]} accessible accessibilityRole="image" accessibilityLabel="Gigssy">
      <Image source={MARK} style={{ width: size, height: size }} />
      <View style={styles.text}>
        <Image
          source={WORDMARK}
          style={{
            height: wordHeight,
            width: wordHeight * WORDMARK_RATIO,
            // The wordmark is one solid colour, so it can be re-tinted for dark backgrounds.
            ...(onDark ? { tintColor: colors.onDark } : null),
          }}
          resizeMode="contain"
        />
        {tagline ? (
          <Text variant="label" color={onDark ? "star" : "amberInk"} style={styles.tagline}>
            Local gigs · Verified people
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center" },
  text: { gap: spacing.xs },
  tagline: { fontFamily: fonts.mono, letterSpacing: 1.2 },
});
