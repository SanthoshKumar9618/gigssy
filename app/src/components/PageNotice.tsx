import React from "react";
import { StyleSheet, View } from "react-native";
import { colors, spacing } from "../theme/tokens";
import { Text } from "../ui";
import type { Ban } from "../ui/icons";

const TONES = {
  coral: { bg: colors.coralSoft, fg: colors.coralInk },
  amber: { bg: colors.amberSoft, fg: colors.amberInk },
  teal: { bg: colors.tealSoft, fg: colors.tealInk },
} as const;

interface Props {
  Icon: typeof Ban;
  /** Coral for something serious; the calm colours for a page that only explains. */
  tone?: keyof typeof TONES;
  title: string;
  body: string;
}

/** The top of a page about one thing: a large tile, the heading and one paragraph, all centred. */
export function PageNotice({ Icon, tone = "coral", title, body }: Props) {
  return (
    <View style={styles.wrap}>
      <View style={[styles.tile, { backgroundColor: TONES[tone].bg }]}>
        <Icon color={TONES[tone].fg} size={40} />
      </View>
      <Text variant="title" style={styles.center}>
        {title}
      </Text>
      <Text variant="body" color="inkMuted" style={styles.center}>
        {body}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: "center", gap: spacing.sm + 4, paddingVertical: spacing.sm },
  tile: {
    width: 84,
    height: 84,
    borderRadius: 28,
    alignItems: "center",
    justifyContent: "center",
  },
  center: { textAlign: "center" },
});
