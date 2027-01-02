import React, { useCallback, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { type Href, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../src/api/client";
import { queryKeys, useAvailability, useCalendar, useReminders } from "../src/api/queries";
import { failedToLoad } from "../src/api/queryState";
import { CategoryIcon } from "../src/components/CategoryIcon";
import { MonthBar } from "../src/components/MonthBar";
import { RefreshNote } from "../src/components/RefreshNote";
import { type StringKey, useT } from "../src/i18n";
import { byDay, type CalendarGig, earnedOn, firstShown, type GigKind, gigState, KINDS, onBreak } from "../src/lib/calendar";
import { clock, formatDay, formatRupeesFromPaise } from "../src/lib/format";
import { shiftMonth, thisMonth } from "../src/lib/money";
import { isDay, type Reminder, remindersByDay } from "../src/lib/reminders";
import { type Break, breakText, DAYS, monthDays } from "../src/lib/stats";
import { istDateKey } from "../src/lib/time";
import { usePullRefresh } from "../src/lib/usePullRefresh";
import { chartColors, colors, radii, spacing, touch } from "../src/theme/tokens";
import { Badge, Button, Card, ErrorState, LoadingState, Text, TextLink } from "../src/ui";
import { Bell, Plus } from "../src/ui/icons";

const KIND: Record<GigKind, { label: StringKey; dot: string }> = {
  work: { label: "cal.work", dot: colors.teal },
  posted: { label: "cal.posted", dot: chartColors.first },
  saved: { label: "cal.saved", dot: colors.star },
};
const MONTHS_AHEAD = 12;

/** What is coming and what was done, day by day (2 Jan 2027). Both sides of the app in one month. */
export default function CalendarScreen() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const today = istDateKey();
  const now = thisMonth();
  // From a reminder (the alert, or one just saved): open on its day. `n` makes the same day new again.
  const asked = useLocalSearchParams<{ day?: string; n?: string }>();
  const askedDay = isDay(asked.day) ? asked.day : null;
  const [month, setMonth] = useState(askedDay?.slice(0, 7) ?? now);
  const [picked, setPicked] = useState<string | null>(askedDay);
  useEffect(() => {
    if (!askedDay) return;
    setMonth(askedDay.slice(0, 7));
    setPicked(askedDay);
  }, [askedDay, asked.n]);
  const cal = useCalendar(month);
  const avail = useAvailability();
  const rem = useReminders(month);
  const pull = usePullRefresh(() => Promise.all([cal.refetch(), avail.refetch(), rem.refetch()]), cal.isRefetching);

  // Back from a gig: it may just have been cancelled or marked done.
  useFocusEffect(
    useCallback(() => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.calendar }, { cancelRefetch: false });
      void queryClient.invalidateQueries({ queryKey: queryKeys.reminders }, { cancelRefetch: false });
    }, [queryClient]),
  );

  const days = byDay(cal.data?.items ?? []);
  const notes = remindersByDay(rem.data?.items ?? []);
  const a = avail.data;
  const away: Break | null = a?.paused_from && a.paused_to ? { from: a.paused_from, to: a.paused_to } : null;
  const day = picked ?? firstShown(month, today, [...days.keys(), ...notes.keys()]);
  const first = [cal.data?.first_month, rem.data?.first_month, now].filter((m) => m != null).sort()[0];
  const last = Array.from({ length: MONTHS_AHEAD }).reduce<string>((m) => shiftMonth(m, 1), now);

  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content} refreshControl={<RefreshControl {...pull} colors={[colors.teal]} />}>
      <MonthBar
        month={month}
        first={first}
        last={last}
        onChange={(m) => {
          setMonth(m);
          setPicked(null);
        }}
      />
      <Card>
        <View style={styles.grid}>
          {DAYS.map((d) => (
            <Text key={d} variant="caption" color="inkMuted" style={[styles.cell, styles.center]} maxFontSizeMultiplier={1.3}>
              {t(`avail.${d}`)}
            </Text>
          ))}
          {monthDays(month).map((d, i) =>
            d ? (
              <Day key={d} day={d} gigs={days.get(d) ?? []} notes={notes.get(d)?.length ?? 0} today={d === today} on={d === day} away={onBreak(d, away)} onPress={() => setPicked(d)} />
            ) : (
              <View key={`before-${i}`} style={styles.cell} />
            ),
          )}
        </View>
        <View style={styles.legend} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          {KINDS.map((k) => (
            <View key={k} style={styles.legendItem}>
              <View style={[styles.dot, { backgroundColor: KIND[k].dot }]} />
              <Text variant="caption" color="inkMuted">
                {t(KIND[k].label)}
              </Text>
            </View>
          ))}
          <View style={styles.legendItem}>
            <View style={[styles.dot, { backgroundColor: colors.reminder }]} />
            <Text variant="caption" color="inkMuted">
              {t("rem.title")}
            </Text>
          </View>
        </View>
      </Card>

      {cal.isPending ? (
        <LoadingState label={t("common.loading")} />
      ) : failedToLoad(cal) ? (
        <ErrorState message={friendlyMessage(cal.error)} onRetry={() => void cal.refetch()} retrying={cal.isFetching} />
      ) : (
        <>
          <RefreshNote query={cal} />
          <DayList day={day} today={day === today} gigs={days.get(day) ?? []} away={onBreak(day, away) ? away : null} empty={rem.isSuccess && !notes.has(day)} />
        </>
      )}
      {/* On its own, so a gig list that can't load never hides what the person wrote. */}
      {failedToLoad(rem) ? (
        <View style={styles.head}>
          <Text variant="caption" color="coralInk" role="alert" style={styles.flex}>
            {t("rem.loadFailed")}
          </Text>
          <TextLink title={t("common.tryAgain")} onPress={() => void rem.refetch()} />
        </View>
      ) : (
        <Notes day={day} items={notes.get(day) ?? []} canAdd={day >= today} />
      )}
    </ScrollView>
  );
}

function Day({ day, gigs, notes, today, on, away, onPress }: { day: string; gigs: CalendarGig[]; notes: number; today: boolean; on: boolean; away: boolean; onPress: () => void }) {
  const { t } = useT();
  const kinds = KINDS.filter((k) => gigs.some((g) => g.kind === k));
  // Said in words too: the dots alone tell nothing to a screen reader.
  const label = [
    formatDay(day),
    today ? t("job.today") : null,
    ...kinds.map((k) => `${t(KIND[k].label)}: ${gigs.filter((g) => g.kind === k).length}`),
    notes > 0 ? `${t("rem.title")}: ${notes}` : null,
    away ? t("avail.break") : null,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={[styles.cell, styles.day, away && styles.away, today && styles.today, on && styles.on]}
    >
      <Text variant="bodyStrong" color={on ? "onPrimary" : away ? "inkMuted" : "ink"} maxFontSizeMultiplier={1.3}>
        {Number(day.slice(8))}
      </Text>
      <View style={styles.dots}>
        {kinds.map((k) => (
          <View key={k} style={[styles.dot, { backgroundColor: on ? colors.onPrimary : KIND[k].dot }]} />
        ))}
        {notes > 0 ? <View style={[styles.dot, { backgroundColor: on ? colors.onPrimary : colors.reminder }]} /> : null}
      </View>
    </Pressable>
  );
}

function DayList({ day, today, gigs, away, empty }: { day: string; today: boolean; gigs: CalendarGig[]; away: Break | null; empty: boolean }) {
  const { t } = useT();
  const earned = earnedOn(gigs);
  const title = [today ? t("job.today") : null, formatDay(day)].filter(Boolean).join(", ");
  return (
    <>
      <View style={styles.head}>
        <Text variant="heading" role="heading" accessibilityLiveRegion="polite" style={styles.flex}>
          {title}
        </Text>
        {earned > 0 ? (
          <Text variant="bodyStrong" color="tealInk">
            {t("cal.earned", { amount: formatRupeesFromPaise(earned) })}
          </Text>
        ) : null}
      </View>
      {away ? (
        <Text variant="caption" color="inkMuted">
          {t("avail.breakOn", { days: breakText(away) })}
        </Text>
      ) : null}
      {gigs.length === 0 && empty ? (
        <Text variant="body" color="inkMuted">
          {t("cal.nothing")}
        </Text>
      ) : null}
      {KINDS.map((kind) => {
        const mine = gigs.filter((g) => g.kind === kind);
        if (mine.length === 0) return null;
        return (
          <View key={kind} style={styles.group}>
            <Text variant="label" color="inkMuted" accessibilityRole="header">
              {t(KIND[kind].label)}
            </Text>
            <View style={styles.list}>
              {mine.map((g, i) => (
                <GigRow key={g.job_id} gig={g} first={i === 0} />
              ))}
            </View>
            {kind === "saved" ? (
              <Text variant="caption" color="inkMuted">
                {t("saved.reminder")}
              </Text>
            ) : null}
          </View>
        );
      })}
    </>
  );
}

/** What the person wrote for this day. A tap opens it to change or delete. */
function Notes({ day, items, canAdd }: { day: string; items: Reminder[]; canAdd: boolean }) {
  const { t } = useT();
  const router = useRouter();
  if (items.length === 0 && !canAdd) return null;
  return (
    <View style={styles.group}>
      {items.length > 0 ? (
        <>
          <Text variant="label" color="inkMuted" accessibilityRole="header">
            {t("rem.title")}
          </Text>
          <View style={styles.list}>
            {items.map((r, i) => (
              <Pressable
                key={r.reminder_id}
                accessibilityRole="button"
                accessibilityLabel={`${r.text}, ${clock(new Date(r.at))}`}
                onPress={() => router.push(`/reminder?id=${r.reminder_id}&day=${day}` as Href)}
                style={({ pressed }) => [styles.row, i > 0 && styles.line, pressed && styles.pressed]}
              >
                <Bell color={colors.reminder} size={20} />
                <View style={styles.flex}>
                  <Text variant="bodyStrong">{r.text}</Text>
                  <Text variant="caption" color="inkMuted">
                    {clock(new Date(r.at))}
                  </Text>
                </View>
              </Pressable>
            ))}
          </View>
        </>
      ) : null}
      {canAdd ? (
        <Button
          title={t("rem.add")}
          variant="secondary"
          block
          icon={<Plus color={colors.ink} size={18} />}
          onPress={() => router.push(`/reminder?day=${day}` as Href)}
        />
      ) : null}
    </View>
  );
}

function GigRow({ gig, first }: { gig: CalendarGig; first: boolean }) {
  const router = useRouter();
  const state = gigState(gig);
  const pay = formatRupeesFromPaise(gig.pay_paise);
  const under = `${clock(new Date(gig.starts_at))} – ${clock(new Date(gig.ends_at))} · ${gig.area_label}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${gig.title}, ${under}, ${pay}, ${state.label}`}
      onPress={() => router.push(`/jobs/${gig.job_id}`)}
      style={({ pressed }) => [styles.row, !first && styles.line, pressed && styles.pressed]}
    >
      <CategoryIcon code={gig.category} />
      <View style={styles.flex}>
        <Text variant="bodyStrong" numberOfLines={2}>
          {gig.title}
        </Text>
        <Text variant="caption" color="inkMuted">
          {under}
        </Text>
      </View>
      <View style={styles.right}>
        <Text variant="money">{pay}</Text>
        <Badge label={state.label} tone={state.tone} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },
  flex: { flex: 1 },
  center: { textAlign: "center" },
  grid: { flexDirection: "row", flexWrap: "wrap", rowGap: spacing.xs },
  cell: { width: `${100 / 7}%` },
  day: {
    minHeight: touch.minHeight,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderColor: "transparent",
  },
  today: { borderColor: colors.amber },
  away: { backgroundColor: colors.surfaceMuted },
  on: { backgroundColor: colors.amber, borderColor: colors.amber },
  dots: { flexDirection: "row", gap: 3, minHeight: 6 },
  dot: { width: 6, height: 6, borderRadius: radii.pill },
  legend: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", columnGap: spacing.md, rowGap: spacing.xs, paddingTop: spacing.sm },
  legendItem: { flexDirection: "row", alignItems: "center", gap: spacing.xs + 2 },
  head: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  group: { gap: spacing.sm },
  list: { backgroundColor: colors.surface, borderRadius: radii.card, overflow: "hidden" },
  line: { borderTopWidth: 1, borderTopColor: colors.track },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm + 4, padding: spacing.md, minHeight: 64 },
  pressed: { backgroundColor: colors.surfaceMuted },
  right: { alignItems: "flex-end", gap: spacing.xs, maxWidth: "42%" },
});
