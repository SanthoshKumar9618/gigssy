import React from "react";
import { StyleSheet, View } from "react-native";
import { colors, radii, spacing, type ColorName } from "../theme/tokens";
import { Text } from "./Text";

export type BadgeTone = "neutral" | "amber" | "teal" | "coral";

const tones: Record<BadgeTone, { bg: string; text: ColorName }> = {
  neutral: { bg: colors.border, text: "ink" },
  amber: { bg: colors.amberSoft, text: "amberInk" },
  teal: { bg: colors.tealSoft, text: "tealInk" },
  coral: { bg: colors.coralSoft, text: "coralInk" },
};

export function Badge({ label, tone = "neutral" }: { label: string; tone?: BadgeTone }) {
  const t = tones[tone];
  return (
    <View style={[styles.badge, { backgroundColor: t.bg }]}>
      <Text variant="label" color={t.text}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: "flex-start",
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xxs,
    borderRadius: radii.pill,
  },
});
