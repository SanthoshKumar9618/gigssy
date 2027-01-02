import React from "react";
import { Pressable, StyleSheet } from "react-native";
import { useT } from "../i18n";
import { colors, radii, shadows, touch } from "../theme/tokens";
import { ArrowLeft, CalendarDays, EllipsisVertical, Search, Share2, SlidersHorizontal, X } from "../ui/icons";

const KINDS = {
  back: { Icon: ArrowLeft, label: "newJob.back" },
  close: { Icon: X, label: "feed.closeDistance" },
  search: { Icon: Search, label: "chats.search" },
  settings: { Icon: SlidersHorizontal, label: "hdr.settings" },
  share: { Icon: Share2, label: "share.button" },
  calendar: { Icon: CalendarDays, label: "cal.title" },
  more: { Icon: EllipsisVertical, label: "chat.options" },
} as const;

/** The white buttons at the top: back or close on the left, search or more on the right. */
export function RoundButton({ kind = "back", onPress }: { kind?: keyof typeof KINDS; onPress: () => void }) {
  const { t } = useT();
  const { Icon, label } = KINDS[kind];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t(label)}
      onPress={onPress}
      style={({ pressed }) => [styles.base, pressed && styles.pressed]}
    >
      <Icon color={colors.ink} size={20} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    width: touch.minHeight,
    height: touch.minHeight,
    borderRadius: radii.button,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
    ...shadows.card,
  },
  pressed: { backgroundColor: colors.surfaceMuted },
});
