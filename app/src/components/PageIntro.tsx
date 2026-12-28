import React from "react";
import { StyleSheet, View } from "react-native";
import { colors, spacing } from "../theme/tokens";
import { Text } from "../ui";
import type { Lock } from "../ui/icons";

/** The top of a sign-in page under an empty header: icon tile, large title, one sentence. */
export function PageIntro({ Icon, title, body }: { Icon?: typeof Lock; title: string; body: string }) {
  return (
    <View style={styles.wrap}>
      {Icon ? (
        <View style={styles.tile}>
          <Icon color={colors.amberInk} size={28} />
        </View>
      ) : null}
      <View style={styles.text}>
        <Text variant="display" role="heading">
          {title}
        </Text>
        <Text variant="body" color="inkMuted">
          {body}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.md + 2 },
  text: { gap: spacing.xs + 2 },
  tile: {
    width: 56,
    height: 56,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.amberSoft,
  },
});
