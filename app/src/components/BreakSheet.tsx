import React, { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useT } from "../i18n";
import { formatDay } from "../lib/format";
import { monthLabel, shiftMonth } from "../lib/money";
import { type Break, breakText, DAYS, lastBreakDay, monthDays, pickBreak, shortDay } from "../lib/stats";
import { istDateKey } from "../lib/time";
import { colors, radii, touch } from "../theme/tokens";
import { Button, Sheet, Text } from "../ui";
import { ArrowLeft, ArrowRight } from "../ui/icons";

/** First and last day without new-gig alerts, on a calendar. Mounted only while it is open. */
export function BreakSheet({ value, onClose, onDone }: { value: Break | null; onClose: () => void; onDone: (b: Break) => void }) {
  const { t } = useT();
  const today = istDateKey();
  const last = lastBreakDay();
  const [range, setRange] = useState<{ from: string | null; to: string | null }>(value ?? { from: null, to: null });
  const [month, setMonth] = useState((value && value.from > today ? value.from : today).slice(0, 7));
  const chosen = range.from ? { from: range.from, to: range.to ?? range.from } : null;
  const hint = !range.from ? t("avail.pickFirst") : range.to ? breakText(chosen!) : t("avail.pickLast", { day: shortDay(range.from) });

  return (
    <Sheet
      visible
      onClose={onClose}
      footer={<Button title={t("when.done")} variant="accent" block disabled={!chosen} onPress={() => chosen && onDone(chosen)} />}
    >
      <Text variant="title" accessibilityRole="header">
        {t("avail.breakTitle")}
      </Text>
      <Text variant="body" color="inkMuted" accessibilityLiveRegion="polite">
        {hint}
      </Text>
      <View style={styles.head}>
        <Arrow Icon={ArrowLeft} label={t("money.prev")} off={month <= today.slice(0, 7)} onPress={() => setMonth(shiftMonth(month, -1))} />
        <Text variant="heading">{monthLabel(month)}</Text>
        <Arrow Icon={ArrowRight} label={t("money.next")} off={month >= last.slice(0, 7)} onPress={() => setMonth(shiftMonth(month, 1))} />
      </View>
      <View style={styles.grid}>
        {DAYS.map((d) => (
          <Text key={d} variant="caption" color="inkMuted" style={[styles.cell, styles.center]}>
            {t(`avail.${d}`)}
          </Text>
        ))}
        {monthDays(month).map((day, i) => {
          if (!day) return <View key={`before-${i}`} style={styles.cell} />;
          const off = day < today || day > last;
          const on = chosen != null && day >= chosen.from && day <= chosen.to;
          return (
            <Pressable
              key={day}
              accessibilityRole="button"
              accessibilityLabel={formatDay(day) ?? day}
              accessibilityState={{ selected: on, disabled: off }}
              disabled={off}
              onPress={() => setRange(pickBreak(range, day))}
              style={[styles.cell, styles.day, on && styles.dayOn]}
            >
              <Text variant="bodyStrong" color={on ? "onPrimary" : off ? "inkFaint" : "ink"} maxFontSizeMultiplier={1.4}>
                {Number(day.slice(8))}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </Sheet>
  );
}

function Arrow({ Icon, label, off, onPress }: { Icon: typeof ArrowLeft; label: string; off: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: off }} disabled={off} onPress={onPress} style={styles.arrow}>
      <Icon color={off ? colors.borderStrong : colors.ink} size={20} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  arrow: { width: touch.minHeight, height: touch.minHeight, alignItems: "center", justifyContent: "center" },
  grid: { flexDirection: "row", flexWrap: "wrap" },
  cell: { width: `${100 / 7}%` },
  center: { textAlign: "center" },
  day: { minHeight: touch.minHeight, alignItems: "center", justifyContent: "center", borderRadius: radii.sm },
  dayOn: { backgroundColor: colors.amber },
});
