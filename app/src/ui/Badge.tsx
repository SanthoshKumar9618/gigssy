import React from "react";
import { StyleSheet, View } from "react-native";
import { colors, fonts, radii, spacing, type ColorName } from "../theme/tokens";
import { Text } from "./Text";

export type BadgeTone = "neutral" | "amber" | "teal" | "coral";

const tones: Record<BadgeTone, { bg: string; text: ColorName }> = {
  neutral: { bg: colors.neutralSoft, text: "neutralInk" },
  amber: { bg: colors.amberSoft, text: "amberInk" },
  teal: { bg: colors.tealSoft, text: "tealInk" },
  coral: { bg: colors.coralSoft, text: "coralInk" },
};

/** Status pill (Visual system v2): rounded, with a dot in the text colour, so the state is
 * never told by colour alone (the word is always there too). */
export function Badge({ label, tone = "neutral" }: { label: string; tone?: BadgeTone }) {
  const t = tones[tone];
  return (
    <View style={[styles.badge, { backgroundColor: t.bg }]}>
      <View style={[styles.dot, { backgroundColor: colors[t.text] }]} />
      <Text variant="label" color={t.text} style={styles.text}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: spacing.sm + 1,
    paddingVertical: spacing.xs,
    borderRadius: radii.pill,
  },
  dot: { width: 6, height: 6, borderRadius: radii.pill },
  text: { fontFamily: fonts.sansBold, fontSize: 11, letterSpacing: 0.4 },
});
