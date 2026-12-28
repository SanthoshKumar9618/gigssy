import React, { useState } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { type Href, useRouter } from "expo-router";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../src/api/client";
import { useHiringStats, useMe, useWorkStats } from "../src/api/queries";
import { failedToLoad } from "../src/api/queryState";
import { MenuCard, MenuRow } from "../src/components/MenuRow";
import { RefreshNote } from "../src/components/RefreshNote";
import { StatTile } from "../src/components/StatTile";
import { WeekBars } from "../src/components/WeekBars";
import { useT } from "../src/i18n";
import { formatRupeesFromPaise } from "../src/lib/format";
import { againstBefore, goalView, type HiringStats, monthName, shortDuration, type WorkStats } from "../src/lib/stats";
import { usePullRefresh } from "../src/lib/usePullRefresh";
import { useRoleMode } from "../src/state/RoleContext";
import { chartColors, colors, radii, spacing } from "../src/theme/tokens";
import { Badge, Button, Card, ErrorState, LoadingState, Segmented, Text, TextLink } from "../src/ui";
import { Shield, Star } from "../src/ui/icons";

type Side = "work" | "hiring";

/** Profile → Your performance (redesign 6.9). Only the person themself can see these numbers. */
export default function PerformanceScreen() {
  const { t } = useT();
  const { mode } = useRoleMode();
  const [side, setSide] = useState<Side>(mode === "client" ? "hiring" : "work");
  const work = useWorkStats(side === "work");
  const hiring = useHiringStats(side === "hiring");
  const shown: UseQueryResult<unknown> = side === "work" ? work : hiring;
  const pull = usePullRefresh(shown.refetch, shown.isRefetching);

  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content} refreshControl={<RefreshControl {...pull} colors={[colors.teal]} />}>
      <Segmented<Side>
        label={t("perf.show")}
        options={[
          { code: "work", label: t("perf.work") },
          { code: "hiring", label: t("perf.hiring") },
        ]}
        value={side}
        onChange={setSide}
      />
      {shown.isPending ? (
        <LoadingState label={t("common.loading")} />
      ) : failedToLoad(shown) ? (
        <ErrorState message={friendlyMessage(shown.error)} onRetry={() => void shown.refetch()} retrying={shown.isFetching} />
      ) : (
        <>
          <RefreshNote query={shown} />
          {side === "work" && work.data ? <Work s={work.data} /> : null}
          {side === "hiring" && hiring.data ? <Hiring s={hiring.data} /> : null}
        </>
      )}
    </ScrollView>
  );
}

function Work({ s }: { s: WorkStats }) {
  const { t } = useT();
  const router = useRouter();
  const police = useMe().data?.police_status;
  const change = againstBefore(s);
  const goal = goalView(s);
  return (
    <>
      <Card>
        <View style={styles.top}>
          <Text variant="caption" color="inkMuted">
            {t("perf.earnedIn", { month: monthName(s.month) })}
          </Text>
          {change ? <Badge label={change.text} tone={change.up ? "teal" : "neutral"} /> : null}
        </View>
        <Text variant="money" style={styles.big}>
          {formatRupeesFromPaise(s.earned_paise)}
        </Text>
        {goal && s.goal_paise ? (
          <>
            <View style={styles.top}>
              <Text variant="caption">{t("perf.goal", { amount: formatRupeesFromPaise(s.goal_paise) })}</Text>
              <Text variant="caption">{`${goal.percent}%`}</Text>
            </View>
            <View style={styles.track}>
              <View style={[styles.fill, { width: `${goal.percent}%` }]} />
            </View>
            {goal.reached || goal.toGo ? <Text variant="caption">{goal.reached ? t("goal.reached") : goal.toGo}</Text> : null}
          </>
        ) : null}
        <TextLink title={t(goal ? "perf.seeGoals" : "goal.set")} color="amberInk" onPress={() => router.push("/goals" as Href)} />
      </Card>

      {s.gigs_done > 0 ? (
        <WeekBars
          title={t("perf.earnedPerWeek")}
          weeks={s.weeks.map((w) => ({ starts_on: w.starts_on, values: [w.earned_paise] }))}
          series={[{ name: t("perf.earnedPerWeek"), color: colors.amber }]}
          format={formatRupeesFromPaise}
        />
      ) : (
        <Card>
          <Text variant="body" color="inkMuted">
            {t("perf.noGigs")}
          </Text>
        </Card>
      )}

      <View style={styles.tiles}>
        <StatTile value={String(s.gigs_done)} label={t("perf.gigsDone", { n: s.gigs_this_month })} />
        <StatTile value={s.rating_avg != null ? s.rating_avg.toFixed(1) : "–"} label={t("perf.fromClients", { n: s.rating_count })} color="amberInk" />
      </View>
      <View style={styles.tiles}>
        <StatTile
          value={s.decided > 0 ? `${Math.round((s.hired / s.decided) * 100)}%` : "–"}
          label={t("perf.hired", { x: s.hired, y: s.decided })}
        />
        <StatTile value={String(s.no_shows)} label={t("perf.noShows")} color={s.no_shows > 0 ? "coralInk" : "ink"} />
      </View>
      <Text variant="caption" color="inkMuted">
        {t("perf.onlyYou")}
      </Text>

      {police === "none" ? (
        <MenuCard>
          <MenuRow Icon={Shield} tint="amber" title={t("perf.unlock")} sub={t("perf.unlockBody")} onPress={() => router.push("/police-check")} />
        </MenuCard>
      ) : null}
    </>
  );
}

const count = (n: number) => String(n);

function Hiring({ s }: { s: HiringStats }) {
  const { t } = useT();
  const router = useRouter();
  const time = (minutes: number | null) => (minutes == null ? "–" : shortDuration(minutes));
  return (
    <>
      {s.posted > 0 ? (
        <>
          <Card>
            <View style={styles.top}>
              <Text variant="caption" color="inkMuted">
                {t("perf.lastWeeks", { n: s.weeks.length })}
              </Text>
              {s.still_open > 0 ? <Badge label={t("perf.stillOpen", { n: s.still_open })} tone="amber" /> : null}
            </View>
            <Text variant="money" style={styles.big}>
              {t("perf.filledOf", { x: s.filled, y: s.posted })}
            </Text>
            <Text variant="caption" color="inkMuted">
              {t("perf.filledMeans")}
            </Text>
          </Card>
          <WeekBars
            title={t("perf.postedPerWeek")}
            weeks={s.weeks.map((w) => ({ starts_on: w.starts_on, values: [w.posted, w.filled] }))}
            series={[
              { name: t("perf.posted"), color: chartColors.first },
              { name: t("perf.filled"), color: chartColors.second },
            ]}
            format={count}
          />
        </>
      ) : (
        <Card>
          <Text variant="body" color="inkMuted">
            {t("perf.noPosts", { n: s.weeks.length })}
          </Text>
          <Button title={t("hdr.newJob")} block onPress={() => router.push("/jobs/new" as Href)} />
        </Card>
      )}
      <View style={styles.tiles}>
        <StatTile value={time(s.first_applicant_minutes)} label={t("perf.firstApplicant")} />
        <StatTile value={time(s.fill_minutes)} label={t("perf.toFill")} />
      </View>
      <View style={styles.tiles}>
        <StatTile value={String(s.rehired)} label={t("perf.rehired")} />
        <StatTile value={s.rating_avg != null ? s.rating_avg.toFixed(1) : "–"} label={t("perf.fromWorkers", { n: s.rating_count })} color="amberInk" />
      </View>
      <Text variant="caption" color="inkMuted">
        {t("perf.typical")} {t("perf.onlyYou")}
      </Text>
      <MenuCard>
        <MenuRow Icon={Star} tint="amber" title={t("perf.rehire")} sub={t("perf.rehireBody")} onPress={() => router.push("/favourites" as Href)} />
      </MenuCard>
    </>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.sm + 4 },
  top: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  big: { fontSize: 32, lineHeight: 40 },
  track: { height: 8, borderRadius: radii.pill, backgroundColor: colors.track, overflow: "hidden" },
  fill: { height: 8, borderRadius: radii.pill, backgroundColor: colors.amber },
  tiles: { flexDirection: "row", gap: spacing.sm },
});
