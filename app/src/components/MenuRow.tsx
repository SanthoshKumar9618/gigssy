import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { colors, radii, shadows, spacing, touch } from "../theme/tokens";
import { Text } from "../ui";
import type { Bell } from "../ui/icons";
import { ChevronRight } from "../ui/icons";

/** Icon tiles of the menus, from the design. */
export const menuTints = {
  teal: { bg: colors.tealSoft, fg: colors.tealInk },
  amber: { bg: colors.amberSoft, fg: colors.amberInk },
  violet: { bg: "#EDE9FE", fg: "#5B21B6" },
  blue: { bg: "#DBEAFE", fg: "#1E40AF" },
  grey: { bg: colors.neutralSoft, fg: colors.ink },
  coral: { bg: colors.coralSoft, fg: colors.coralInk },
} as const;

/** One white card with rows and thin lines between them. */
export function MenuCard({ children }: { children: React.ReactNode }) {
  const rows = React.Children.toArray(children);
  return (
    <View style={styles.card}>
      {rows.map((row, i) => (
        <View key={i} style={i > 0 ? styles.line : null}>
          {row}
        </View>
      ))}
    </View>
  );
}

interface MenuRowProps {
  Icon: typeof Bell;
  tint: keyof typeof menuTints;
  title: string;
  sub?: string;
  /** Left out for a row that only tells something. */
  onPress?: () => void;
}

export function MenuRow({ Icon, tint, title, sub, onPress }: MenuRowProps) {
  const c = menuTints[tint];
  const inside = (
    <>
      <View style={[styles.icon, { backgroundColor: c.bg }]}>
        <Icon color={c.fg} size={20} />
      </View>
      <View style={styles.text}>
        <Text variant="bodyStrong">{title}</Text>
        {sub ? (
          <Text variant="caption" color="inkMuted" numberOfLines={2}>
            {sub}
          </Text>
        ) : null}
      </View>
    </>
  );
  if (!onPress) return <View style={styles.row}>{inside}</View>;
  return (
    <Pressable
      accessibilityRole="link"
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      {inside}
      <ChevronRight color={colors.inkMuted} size={18} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: radii.card, paddingVertical: 2, ...shadows.card },
  line: { borderTopWidth: 1, borderTopColor: colors.track },
  row: {
    minHeight: touch.minHeight + 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radii.card,
  },
  icon: { width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  text: { flex: 1, gap: 1 },
  pressed: { backgroundColor: colors.surfaceMuted },
});
