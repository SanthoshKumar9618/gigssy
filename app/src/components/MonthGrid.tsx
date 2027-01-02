import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useT } from "../i18n";
import { formatDay } from "../lib/format";
import { DAYS, monthDays } from "../lib/stats";
import { colors, radii, touch } from "../theme/tokens";
import { Text } from "../ui";

/** One month of days to tap. Days outside `first` to `last` are grey. */
export function MonthGrid({
  month,
  first,
  last,
  isOn,
  onPick,
}: {
  month: string;
  first: string;
  last: string;
  isOn: (day: string) => boolean;
  onPick: (day: string) => void;
}) {
  const { t } = useT();
  return (
    <View style={styles.grid}>
      {DAYS.map((d) => (
        <Text key={d} variant="caption" color="inkMuted" style={[styles.cell, styles.center]}>
          {t(`avail.${d}`)}
        </Text>
      ))}
      {monthDays(month).map((day, i) => {
        if (!day) return <View key={`before-${i}`} style={styles.cell} />;
        const off = day < first || day > last;
        const on = isOn(day);
        return (
          <Pressable
            key={day}
            accessibilityRole="button"
            accessibilityLabel={formatDay(day) ?? day}
            accessibilityState={{ selected: on, disabled: off }}
            disabled={off}
            onPress={() => onPick(day)}
            style={[styles.cell, styles.day, on && styles.dayOn]}
          >
            <Text variant="bodyStrong" color={on ? "onPrimary" : off ? "inkFaint" : "ink"} maxFontSizeMultiplier={1.4}>
              {Number(day.slice(8))}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap" },
  cell: { width: `${100 / 7}%` },
  center: { textAlign: "center" },
  day: { minHeight: touch.minHeight, alignItems: "center", justifyContent: "center", borderRadius: radii.sm },
  dayOn: { backgroundColor: colors.amber },
});
