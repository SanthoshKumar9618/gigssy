import React, { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type Href, useRouter } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../src/api/client";
import { api } from "../src/api/instance";
import { queryKeys, useAvailability, useMe, useNotificationPrefs } from "../src/api/queries";
import { failedToLoad } from "../src/api/queryState";
import { BreakSheet } from "../src/components/BreakSheet";
import { MenuCard, MenuRow } from "../src/components/MenuRow";
import { SwitchRow } from "../src/components/SwitchRow";
import { useT } from "../src/i18n";
import { alertsSummary } from "../src/lib/notifications";
import { type Availability, type Break, breakText, DAYS, PARTS, slot, toggleDay, toggleSlot } from "../src/lib/stats";
import { colors, fonts, radii, spacing, touch } from "../src/theme/tokens";
import { BottomBar, Button, Card, ErrorState, LoadingState, Screen, Text, TextLink } from "../src/ui";
import { Bell, Check } from "../src/ui/icons";

/** When can you work? (redesign 6.9): today, the usual week, and a break from alerts. */
export default function AvailabilityScreen() {
  const { t } = useT();
  const saved = useAvailability();
  // The form starts from the server's answer: an old one could still say "today" about yesterday.
  if (saved.isPending || (saved.isFetching && !saved.isFetchedAfterMount)) return <LoadingState label={t("common.loading")} />;
  if (failedToLoad(saved)) {
    return <ErrorState message={friendlyMessage(saved.error)} onRetry={() => void saved.refetch()} retrying={saved.isFetching} />;
  }
  return <Form initial={saved.data} />;
}

function Form({ initial }: { initial: Availability }) {
  const { t } = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  const me = useMe().data;
  const prefs = useNotificationPrefs().data;
  const [today, setToday] = useState(initial.available_today);
  const [week, setWeek] = useState(initial.week);
  const [away, setAway] = useState<Break | null>(
    initial.paused_from && initial.paused_to ? { from: initial.paused_from, to: initial.paused_to } : null,
  );
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => setSaved(false), [today, week, away]);

  const save = useMutation({
    mutationFn: (body: Availability) => api.put("/v1/me/availability", { body }),
    onSuccess: (data) => {
      queryClient.setQueryData(queryKeys.availability, data);
      if (me) void queryClient.invalidateQueries({ queryKey: queryKeys.publicProfile(me.user_id) });
      setSaved(true);
    },
    onError: (err) => setError(friendlyMessage(err)),
  });

  function onSave() {
    setError(null);
    save.mutate({ available_today: today, week, paused_from: away?.from ?? null, paused_to: away?.to ?? null });
  }

  return (
    <View style={styles.page}>
      <Screen scroll edges={[]}>
        <SwitchRow title={t("avail.today")} sub={t("avail.todayBody")} value={today} onChange={setToday} />

        <Text variant="label" color="inkMuted" accessibilityRole="header">
          {t("avail.week")}
        </Text>
        <Card>
          <View style={styles.row}>
            <View style={styles.day} />
            {PARTS.map((p) => (
              <Text key={p} variant="caption" color="inkMuted" style={styles.head} maxFontSizeMultiplier={1.3}>
                {t(`avail.${p}`)}
              </Text>
            ))}
          </View>
          {DAYS.map((d) => (
            <View key={d} style={styles.row}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("avail.wholeDay", { day: t(`avail.${d}`) })}
                onPress={() => setWeek(toggleDay(week, d))}
                style={styles.day}
              >
                <Text variant="bodyStrong" maxFontSizeMultiplier={1.3}>
                  {t(`avail.${d}`)}
                </Text>
              </Pressable>
              {PARTS.map((p) => {
                const on = week.includes(slot(d, p));
                return (
                  <Pressable
                    key={p}
                    accessibilityRole="checkbox"
                    accessibilityLabel={`${t(`avail.${d}`)}, ${t(`avail.${p}`)}`}
                    accessibilityState={{ checked: on }}
                    onPress={() => setWeek(toggleSlot(week, slot(d, p)))}
                    style={[styles.cell, on && styles.cellOn]}
                  >
                    {on ? <Check color={colors.onPrimary} size={18} /> : null}
                  </Pressable>
                );
              })}
            </View>
          ))}
          <Text variant="caption" color="inkMuted">
            {t("avail.hours")}
          </Text>
          <Text variant="caption" accessibilityLiveRegion="polite">
            {t(week.length > 0 ? "avail.onlyThese" : "avail.anyTime")}
          </Text>
        </Card>

        <Text variant="label" color="inkMuted" accessibilityRole="header">
          {t("avail.break")}
        </Text>
        <Card>
          <Text variant="bodyStrong" style={styles.strong}>
            {away ? t("avail.breakOn", { days: breakText(away) }) : t("avail.pause")}
          </Text>
          <Text variant="caption" color="inkMuted">
            {t("avail.pauseBody")}
          </Text>
          <Button title={t(away ? "avail.changeDates" : "avail.setDates")} variant="secondary" block onPress={() => setChoosing(true)} />
          {away ? <TextLink title={t("avail.endBreak")} color="inkMuted" onPress={() => setAway(null)} /> : null}
        </Card>

        {/* The week only narrows the alerts; how far and on or off is decided there. */}
        <MenuCard>
          <MenuRow
            Icon={Bell}
            tint="blue"
            title={t("profile.notificationSettings")}
            sub={prefs ? alertsSummary(prefs) : undefined}
            onPress={() => router.push("/notification-settings" as Href)}
          />
        </MenuCard>
      </Screen>
      <BottomBar>
        {error ? (
          <Text variant="caption" color="coralInk" role="alert">
            {error}
          </Text>
        ) : null}
        {saved ? (
          <Text variant="caption" color="tealInk" role="status">
            {t("nset.saved")}
          </Text>
        ) : null}
        <Button title={t("avail.save")} variant="accent" block loading={save.isPending} onPress={onSave} />
      </BottomBar>
      {choosing ? (
        <BreakSheet
          value={away}
          onClose={() => setChoosing(false)}
          onDone={(b) => {
            setAway(b);
            setChoosing(false);
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  strong: { fontFamily: fonts.sansBold },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  day: { width: 48, minHeight: touch.minHeight, justifyContent: "center" },
  head: { flex: 1, textAlign: "center" },
  cell: {
    flex: 1,
    minHeight: touch.minHeight,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
  },
  cellOn: { backgroundColor: colors.teal, borderColor: colors.teal },
});
