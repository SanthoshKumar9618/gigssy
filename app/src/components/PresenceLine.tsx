import React from "react";
import { StyleSheet, View } from "react-native";
import type { Presence } from "../api/presence";
import { presenceText } from "../lib/presence";
import { useT } from "../i18n";
import { colors, spacing } from "../theme/tokens";
import { Text } from "../ui";

/** Green dot + "Online", red dot + "Last seen ...". The words say it too, so nobody needs the
 * colour. Nothing at all when the person hides it: the server doesn't send them. */
export function PresenceLine({ presence }: { presence: Presence | undefined }) {
  useT(); // the words follow the chosen language
  if (!presence) return null;
  return (
    <View style={styles.row}>
      <View style={[styles.dot, { backgroundColor: presence.online ? colors.online : colors.coral }]} />
      <Text variant="caption" color={presence.online ? "tealInk" : "inkMuted"} numberOfLines={1} style={styles.text}>
        {presenceText(presence)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: spacing.xs + 2 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  text: { flexShrink: 1 },
});
