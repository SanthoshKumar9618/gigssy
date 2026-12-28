import React, { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useT } from "../i18n";
import { niceTop, shortDay } from "../lib/stats";
import { chartColors, colors, fonts, spacing } from "../theme/tokens";
import { Card, Text } from "../ui";

export interface WeekBarsProps {
  title: string;
  /** Monday of each week and one number per series; the last week is this one. */
  weeks: { starts_on: string; values: number[] }[];
  /** One series needs no legend: the title names it. */
  series: { name: string; color: string }[];
  format: (n: number) => string;
}

const HEIGHT = 120;

/**
 * Bars per week, drawn with plain Views. The numbers of one week stand above the bars (this week
 * first); a tap on another week shows its numbers, and a screen reader reads each week.
 */
export function WeekBars({ title, weeks, series, format }: WeekBarsProps) {
  const { t } = useT();
  const [picked, setPicked] = useState(weeks.length - 1);
  const top = niceTop(Math.max(...weeks.flatMap((w) => w.values)));
  const one = series.length === 1;
  const say = (values: number[]) => values.map((v, i) => (one ? format(v) : `${format(v)} ${series[i].name}`)).join(", ");
  const weekName = (i: number) => (i === weeks.length - 1 ? t("perf.thisWeek") : t("perf.weekFrom", { day: shortDay(weeks[i].starts_on) }));

  return (
    <Card>
      <Text variant="bodyStrong" style={styles.strong} accessibilityRole="header">
        {title}
      </Text>
      {one ? null : (
        <View style={styles.legend}>
          {series.map((s) => (
            <View key={s.name} style={styles.key}>
              <View style={[styles.swatch, { backgroundColor: s.color }]} />
              <Text variant="caption" color="inkMuted">
                {s.name}
              </Text>
            </View>
          ))}
        </View>
      )}
      <Text variant="caption" accessibilityLiveRegion="polite">
        {weekName(picked)}: <Text variant="bodyStrong">{say(weeks[picked].values)}</Text>
      </Text>
      <View style={styles.plot}>
        {[0, 0.5, 1].map((at) => (
          <View key={at} style={[styles.grid, { bottom: at * HEIGHT }]} />
        ))}
        {weeks.map((w, i) => (
          <Pressable
            key={w.starts_on}
            accessibilityRole="button"
            accessibilityLabel={`${weekName(i)}: ${say(w.values)}`}
            accessibilityState={{ selected: i === picked }}
            onPress={() => setPicked(i)}
            style={[styles.week, !one && i === picked && styles.weekOn]}
          >
            {w.values.map((v, k) => (
              <View
                key={series[k].name}
                testID="bar"
                style={[
                  styles.bar,
                  {
                    height: v > 0 ? Math.max(3, (v / top) * HEIGHT) : 0,
                    maxWidth: one ? 22 : 12,
                    backgroundColor: one && i !== picked ? chartColors.quiet : series[k].color,
                  },
                ]}
              />
            ))}
          </Pressable>
        ))}
      </View>
      <View style={styles.ends}>
        <Text variant="caption" color="inkMuted">
          {shortDay(weeks[0].starts_on)}
        </Text>
        <Text variant="caption" color="inkMuted">
          {t("perf.thisWeek")}
        </Text>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  strong: { fontFamily: fonts.sansBold },
  legend: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md },
  key: { flexDirection: "row", alignItems: "center", gap: 6 },
  swatch: { width: 10, height: 10, borderRadius: 3 },
  plot: { height: HEIGHT, flexDirection: "row", marginTop: spacing.xs },
  grid: { position: "absolute", left: 0, right: 0, height: 1, backgroundColor: colors.track },
  week: { flex: 1, flexDirection: "row", alignItems: "flex-end", justifyContent: "center", gap: 2, borderRadius: 6 },
  weekOn: { backgroundColor: colors.surfaceMuted },
  bar: { flex: 1, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  ends: { flexDirection: "row", justifyContent: "space-between" },
});
