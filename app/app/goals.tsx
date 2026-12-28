import React, { useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { friendlyMessage } from "../src/api/client";
import { useMe, useWorkStats } from "../src/api/queries";
import { failedToLoad } from "../src/api/queryState";
import { GoalSheet } from "../src/components/GoalSheet";
import { RefreshNote } from "../src/components/RefreshNote";
import { useT } from "../src/i18n";
import { formatRupeesFromPaise } from "../src/lib/format";
import { badges, type GigBadge, goalView, monthName } from "../src/lib/stats";
import { usePullRefresh } from "../src/lib/usePullRefresh";
import { colors, fonts, radii, shadows, spacing } from "../src/theme/tokens";
import { Button, Card, ErrorState, LoadingState, Text } from "../src/ui";
import { BadgeCheck, Flame, Medal, RotateCcw, ShieldCheck, Star, UserRoundCheck } from "../src/ui/icons";

/** A monthly goal, weeks in a row, and badges (redesign 6.9). Nobody else sees them. */
export default function GoalsScreen() {
  const { t } = useT();
  const stats = useWorkStats();
  const police = useMe().data?.police_status === "cleared";
  const [editing, setEditing] = useState(false);
  const pull = usePullRefresh(stats.refetch, stats.isRefetching);

  if (stats.isPending) return <LoadingState label={t("common.loading")} />;
  if (failedToLoad(stats)) {
    return <ErrorState message={friendlyMessage(stats.error)} onRetry={() => void stats.refetch()} retrying={stats.isFetching} />;
  }
  const s = stats.data;
  const goal = goalView(s);
  const weeks = s.streak_weeks;
  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content} refreshControl={<RefreshControl {...pull} colors={[colors.teal]} />}>
      <RefreshNote query={stats} />
      <Card>
        {goal && s.goal_paise ? (
          <View style={styles.goal}>
            <Ring percent={goal.percent} />
            <View style={styles.flex}>
              <Text variant="caption" color="inkMuted">
                {t("goal.ofMonth", { month: monthName(s.month) })}
              </Text>
              <Text variant="money">{`${formatRupeesFromPaise(s.earned_paise)} / ${formatRupeesFromPaise(s.goal_paise)}`}</Text>
              {goal.reached || goal.toGo ? <Text variant="caption">{goal.reached ? t("goal.reached") : goal.toGo}</Text> : null}
            </View>
          </View>
        ) : (
          <>
            <Text variant="heading">{t("goal.none")}</Text>
            <Text variant="body" color="inkMuted">
              {t("goal.noneBody")}
            </Text>
          </>
        )}
        <Button title={t(goal ? "goal.change" : "goal.set")} variant={goal ? "secondary" : "accent"} block onPress={() => setEditing(true)} />
      </Card>

      <Card>
        <View style={styles.goal}>
          <View style={styles.flame}>
            <Flame color={colors.amberInk} size={22} />
          </View>
          <View style={styles.flex}>
            <Text variant="bodyStrong" style={styles.strong}>
              {weeks === 0 ? t("goal.noStreak") : weeks === 1 ? t("goal.streakOne") : t("goal.streak", { n: weeks })}
            </Text>
            <Text variant="caption" color="inkMuted">
              {t("goal.streakMeans")}
            </Text>
          </View>
        </View>
      </Card>

      <Text variant="label" color="inkMuted" accessibilityRole="header">
        {t("goal.badges")}
      </Text>
      <View style={styles.badges}>
        {badges(s, police).map((b) => (
          <BadgeTile key={b.code} badge={b} />
        ))}
      </View>
      {editing ? <GoalSheet goalPaise={s.goal_paise} onClose={() => setEditing(false)} /> : null}
    </ScrollView>
  );
}

const SIZE = 92;
const STROKE = 10;
const AROUND = Math.PI * (SIZE - STROKE);

function Ring({ percent }: { percent: number }) {
  const circle = { cx: SIZE / 2, cy: SIZE / 2, r: (SIZE - STROKE) / 2, strokeWidth: STROKE, fill: "none" };
  return (
    <View accessible accessibilityLabel={`${percent}%`} style={styles.ring}>
      <Svg width={SIZE} height={SIZE} style={StyleSheet.absoluteFill}>
        <Circle {...circle} stroke={colors.track} />
        {percent > 0 ? (
          <Circle
            {...circle}
            stroke={colors.amber}
            strokeLinecap="round"
            strokeDasharray={`${(percent / 100) * AROUND} ${AROUND}`}
            transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
          />
        ) : null}
      </Svg>
      <Text variant="money" maxFontSizeMultiplier={1.2}>{`${percent}%`}</Text>
    </View>
  );
}

const ICONS: Record<string, typeof Star> = {
  first: BadgeCheck,
  stars: Star,
  there: UserRoundCheck,
  police: ShieldCheck,
  repeat: RotateCcw,
  fifty: Medal,
};

/** Not told by colour alone: an earned one says so, the others say how far. */
function BadgeTile({ badge: b }: { badge: GigBadge }) {
  const { t } = useT();
  const Icon = ICONS[b.code];
  const state = b.earned ? t("goal.earned") : b.progress;
  return (
    <View accessible accessibilityLabel={`${b.name}, ${state}`} style={[styles.badge, !b.earned && styles.badgeOff]}>
      <View style={[styles.badgeIcon, b.earned && styles.badgeIconOn]}>
        <Icon color={b.earned ? colors.amberInk : colors.inkMuted} size={22} />
      </View>
      <Text variant="caption" style={styles.badgeName}>
        {b.name}
      </Text>
      <Text variant="caption" color={b.earned ? "tealInk" : "inkMuted"} style={styles.center}>
        {state}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.sm + 4 },
  goal: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  flex: { flex: 1, gap: spacing.xxs },
  strong: { fontFamily: fonts.sansBold },
  center: { textAlign: "center" },
  ring: { width: SIZE, height: SIZE, alignItems: "center", justifyContent: "center" },
  flame: { width: 44, height: 44, borderRadius: radii.md, alignItems: "center", justifyContent: "center", backgroundColor: colors.amberSoft },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  badge: {
    flexGrow: 1,
    flexBasis: "30%",
    alignItems: "center",
    gap: spacing.xs,
    padding: spacing.sm + 2,
    borderRadius: radii.lg,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  badgeOff: { backgroundColor: colors.surfaceMuted, shadowOpacity: 0, elevation: 0 },
  badgeIcon: { width: 44, height: 44, borderRadius: radii.pill, alignItems: "center", justifyContent: "center", backgroundColor: colors.track },
  badgeIconOn: { backgroundColor: colors.amberSoft },
  badgeName: { textAlign: "center", fontFamily: fonts.sansBold },
});
