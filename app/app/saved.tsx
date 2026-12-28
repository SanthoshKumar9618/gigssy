import React from "react";
import { useRouter } from "expo-router";
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../src/api/client";
import { useSavedGigs } from "../src/api/queries";
import { failedToLoad } from "../src/api/queryState";
import { CategoryIcon } from "../src/components/CategoryIcon";
import { RefreshNote } from "../src/components/RefreshNote";
import { SaveButton } from "../src/components/SaveButton";
import { useT } from "../src/i18n";
import { formatRupeesFromPaise, formatStart, payUnitLabel } from "../src/lib/format";
import { jobStatusInfo } from "../src/lib/postJob";
import { usePullRefresh } from "../src/lib/usePullRefresh";
import { colors, fonts, radii, spacing } from "../src/theme/tokens";
import { Card, EmptyState, ErrorState, SkeletonList, Text, TicketDivider } from "../src/ui";
import { Bell, Clock } from "../src/ui/icons";

/** Profile → Saved gigs (redesign 6.5). A gig that closed stays a day, so its fate is seen. */
export default function SavedGigsScreen() {
  const router = useRouter();
  const { t } = useT();
  const saved = useSavedGigs();
  const pull = usePullRefresh(saved.refetch, saved.isRefetching);

  if (saved.isPending) return <SkeletonList label={t("common.loading")} />;
  if (failedToLoad(saved)) {
    return <ErrorState message={friendlyMessage(saved.error)} onRetry={() => void saved.refetch()} retrying={saved.isFetching} />;
  }
  if (saved.data.length === 0) {
    return (
      <EmptyState
        title={t("saved.emptyTitle")}
        message={t("saved.emptyBody")}
        actionTitle={t("saved.find")}
        onAction={() => router.navigate("/(tabs)/feed")}
      />
    );
  }

  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content} refreshControl={<RefreshControl {...pull} colors={[colors.teal]} />}>
      <RefreshNote query={saved} />
      <View style={styles.note}>
        <Bell color={colors.amberInk} size={18} />
        <Text variant="caption" color="amberInk" style={styles.flex}>
          {t("saved.reminder")}
        </Text>
      </View>
      {saved.data.map((g) => {
        const open = () => router.push(`/jobs/${g.job_id}`);
        if (g.status !== "open") {
          return (
            <Pressable key={g.job_id} accessibilityRole="button" onPress={open} style={styles.closed}>
              <View style={styles.clock}>
                <Clock color={colors.inkMuted} size={20} />
              </View>
              <View style={styles.flex}>
                <Text variant="bodyStrong">{g.title}</Text>
                <Text variant="caption" color="inkMuted">
                  {t("saved.closed", { status: jobStatusInfo(g.status).label })}
                </Text>
              </View>
            </Pressable>
          );
        }
        const pay = `${formatRupeesFromPaise(g.pay_paise)} ${payUnitLabel(g.pay_unit)}`;
        const where = `${g.area_label} · ${formatStart(g.starts_at)}`;
        return (
          <Card key={g.job_id}>
            <View style={styles.head}>
              {/* Not the whole card: a heart inside another button can't be reached by a screen reader. */}
              <Pressable accessibilityRole="button" accessibilityLabel={`${g.title}, ${pay}, ${where}`} onPress={open} style={styles.words}>
                <CategoryIcon code={g.category} />
                <View style={styles.flex}>
                  <Text variant="bodyStrong">{g.title}</Text>
                  <Text variant="caption" color="inkMuted">
                    {where}
                  </Text>
                </View>
              </Pressable>
              <SaveButton jobId={g.job_id} saved title={g.title} />
            </View>
            <TicketDivider bleed={spacing.md} />
            <Pressable accessible={false} importantForAccessibility="no-hide-descendants" onPress={open} style={styles.foot}>
              <View style={styles.pay}>
                <Text variant="money">{formatRupeesFromPaise(g.pay_paise)}</Text>
                <Text variant="caption" color="inkMuted">
                  {payUnitLabel(g.pay_unit)}
                </Text>
              </View>
              <Text variant="caption" color="amberInk" style={styles.view}>
                {t("saved.view")}
              </Text>
            </Pressable>
          </Card>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },
  flex: { flex: 1 },
  note: {
    flexDirection: "row",
    gap: spacing.sm + 2,
    padding: spacing.md,
    borderRadius: radii.button,
    backgroundColor: colors.amberSoft,
  },
  head: { flexDirection: "row", alignItems: "center", gap: spacing.sm + 4 },
  words: { flex: 1, flexDirection: "row", alignItems: "center", gap: spacing.sm + 4, minHeight: 48 },
  foot: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm, minHeight: 32 },
  pay: { flexDirection: "row", alignItems: "baseline", gap: spacing.xs, flexShrink: 1 },
  view: { fontFamily: fonts.sansBold },
  closed: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm + 4,
    padding: spacing.md,
    borderRadius: radii.card,
    borderWidth: 2,
    borderStyle: "dashed",
    borderColor: colors.border,
  },
  clock: {
    width: 40,
    height: 40,
    borderRadius: radii.button,
    backgroundColor: colors.neutralSoft,
    alignItems: "center",
    justifyContent: "center",
  },
});
