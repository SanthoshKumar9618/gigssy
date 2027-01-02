import React, { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useT } from "../i18n";
import { monthLabel, shiftMonth } from "../lib/money";
import { type Break, breakText, lastBreakDay, pickBreak, shortDay } from "../lib/stats";
import { istDateKey } from "../lib/time";
import { colors, touch } from "../theme/tokens";
import { Button, Sheet, Text } from "../ui";
import { ArrowLeft, ArrowRight } from "../ui/icons";
import { MonthGrid } from "./MonthGrid";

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
      <MonthGrid
        month={month}
        first={today}
        last={last}
        isOn={(day) => chosen != null && day >= chosen.from && day <= chosen.to}
        onPick={(day) => setRange(pickBreak(range, day))}
      />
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
});
