import React from "react";
import { Image, StyleSheet, View } from "react-native";
// Generated from the designer's "Gigssy logo.pdf" (see DEVELOPER_GUIDE section 29).
import MARK from "../../assets/images/logo-mark.png";
import WORDMARK from "../../assets/images/wordmark.png";
import { fonts, spacing } from "../theme/tokens";
import { Text } from "./Text";

const WORDMARK_RATIO = 648 / 218; // width / height of wordmark.png

export interface LogoProps {
  /** Height of the icon in dp; the wordmark scales with it. */
  size?: number;
  tagline?: boolean;
}

/** Ticket icon + "Gigssy" wordmark (+ tagline), for light backgrounds. */
export function Logo({ size = 56, tagline = true }: LogoProps) {
  const wordHeight = size * 0.62;
  return (
    <View style={styles.row} accessible accessibilityRole="image" accessibilityLabel="Gigssy">
      <Image source={MARK} style={{ width: size, height: size }} />
      <View style={styles.text}>
        <Image
          source={WORDMARK}
          style={{ height: wordHeight, width: wordHeight * WORDMARK_RATIO }}
          resizeMode="contain"
        />
        {tagline ? (
          <Text variant="label" color="inkMuted" style={styles.tagline}>
            Local gigs · Verified people
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  text: { gap: spacing.xs },
  tagline: { fontFamily: fonts.mono, letterSpacing: 1.2 },
});
