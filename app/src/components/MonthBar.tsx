import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useT } from "../i18n";
import { monthLabel, shiftMonth } from "../lib/money";
import { colors, radii, shadows, spacing, touch } from "../theme/tokens";
import { Text } from "../ui";
import { ArrowLeft, ArrowRight } from "../ui/icons";

/** "‹ January 2027 ›" over the Money page and the calendar. `first` and `last` are where it stops. */
export function MonthBar({ month, first, last, onChange }: { month: string; first: string; last: string; onChange: (month: string) => void }) {
  const { t } = useT();
  return (
    <View style={styles.bar}>
      <Arrow Icon={ArrowLeft} label={t("money.prev")} disabled={month <= first} onPress={() => onChange(shiftMonth(month, -1))} />
      <Text variant="heading" accessibilityLiveRegion="polite" style={styles.name}>
        {monthLabel(month)}
      </Text>
      <Arrow Icon={ArrowRight} label={t("money.next")} disabled={month >= last} onPress={() => onChange(shiftMonth(month, 1))} />
    </View>
  );
}

function Arrow({ Icon, label, disabled, onPress }: { Icon: typeof ArrowLeft; label: string; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.arrow, disabled && styles.off, pressed && styles.pressed]}
    >
      <Icon color={disabled ? colors.inkFaint : colors.ink} size={20} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  name: { flex: 1, textAlign: "center" },
  arrow: {
    width: touch.minHeight,
    height: touch.minHeight,
    borderRadius: radii.button,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
    ...shadows.card,
  },
  off: { backgroundColor: colors.track, elevation: 0, shadowOpacity: 0 },
  pressed: { backgroundColor: colors.surfaceMuted },
});
