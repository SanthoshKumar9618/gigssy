import React from "react";
import { Pressable, StyleSheet, Switch, View } from "react-native";
import { colors, fonts, shadows, spacing, touch } from "../theme/tokens";
import { Text } from "../ui";

/** A white row that turns one thing on or off. */
export function SwitchRow({ title, sub, value, onChange }: { title: string; sub: string; value: boolean; onChange: (on: boolean) => void }) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={title}
      accessibilityHint={sub}
      accessibilityState={{ checked: value }}
      onPress={() => onChange(!value)}
      style={styles.row}
    >
      <View style={styles.text}>
        <Text variant="bodyStrong" style={styles.strong}>
          {title}
        </Text>
        <Text variant="caption" color="inkMuted">
          {sub}
        </Text>
      </View>
      {/* The whole row is the button; this only shows the state. */}
      <View pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <Switch
          value={value}
          trackColor={{ false: colors.borderStrong, true: colors.teal }}
          thumbColor={colors.surface}
          ios_backgroundColor={colors.borderStrong}
        />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: touch.minHeight + 12,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm + 4,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    borderRadius: 20,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  text: { flex: 1 },
  strong: { fontFamily: fonts.sansBold },
});
