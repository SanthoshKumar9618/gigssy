import React from "react";
import { Pressable, StyleSheet } from "react-native";
import { useT } from "../i18n";
import { openLink } from "../lib/links";
import { colors, spacing, touch } from "../theme/tokens";
import { Text } from "../ui";
import { Phone } from "../ui/icons";

/** "In danger right now? Call 112." as a real call button. */
export function DangerBar() {
  const { t } = useT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("report.call112")}
      onPress={() => openLink("tel:112")}
      style={({ pressed }) => [styles.bar, pressed && styles.pressed]}
    >
      <Phone color={colors.coralInk} size={18} />
      <Text variant="bodyStrong" color="coralInk" style={styles.text}>
        {t("report.danger")}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm + 2,
    minHeight: touch.minHeight,
    paddingHorizontal: 14,
    paddingVertical: spacing.sm,
    borderRadius: 16,
    backgroundColor: colors.coralSoft,
  },
  pressed: { opacity: 0.8 },
  text: { flex: 1 },
});
