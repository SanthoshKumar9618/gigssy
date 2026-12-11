import React, { useState } from "react";
import { useRouter } from "expo-router";
import { FlatList, RefreshControl, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { useMyJobs } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import type { Schemas } from "../../src/api/types";
import { AlertsButton } from "../../src/components/AlertsButton";
import { RefreshNote } from "../../src/components/RefreshNote";
import { RoleSwitch } from "../../src/components/RoleSwitch";
import { formatUtcToIst } from "../../src/lib/format";
import { filterMyPosts, jobStatusInfo, needsDecision, type MyPostsFilter } from "../../src/lib/postJob";
import { colors, fonts, radii, shadows, spacing } from "../../src/theme/tokens";
import { Badge, Button, Card, Chip, EmptyState, ErrorState, LoadingState, Screen, Text } from "../../src/ui";
import { type StringKey, useT } from "../../src/i18n";

type MyJob = Schemas["MyJobOut"];

const FILTERS: { code: MyPostsFilter; label: StringKey }[] = [
  { code: "active", label: "apps.active" },
  { code: "past", label: "apps.past" },
  { code: "all", label: "posts.all" },
];

/**
 * The client's home, "My gigs" (UI redesign U2, 11 Dec 2026). First what needs a decision
 * (applicants waiting), then each gig with its numbers: filled, to review, unlocked. A gig
 * nobody has applied to yet offers a boost instead. Posting is the amber tab in the dock.
 */
export default function MyGigsScreen() {
  const router = useRouter();
  const { t } = useT();
  const jobs = useMyJobs();
  const [filter, setFilter] = useState<MyPostsFilter>("active");
  const shown = jobs.data ? filterMyPosts(jobs.data, filter) : [];
  const decision = jobs.data ? needsDecision(jobs.data) : { top: null, more: 0 };

  const header = (
    <View style={styles.listHead}>
      {jobs.data ? <RefreshNote query={jobs} /> : null}
      {decision.top ? <DecisionCard job={decision.top} more={decision.more} /> : null}
      <View style={styles.filters}>
        {FILTERS.map((f) => (
          <Chip key={f.code} label={t(f.label)} selected={filter === f.code} onPress={() => setFilter(f.code)} />
        ))}
      </View>
      {shown.length > 0 ? (
        <View style={styles.sectionHead}>
          <Text variant="label" color="inkMuted">
            {t(FILTERS.find((f) => f.code === filter)!.label)}
          </Text>
          <Text variant="caption" color="inkMuted">
            {shown.length === 1 ? t("home.gigCountOne") : t("home.gigCount", { n: shown.length })}
          </Text>
        </View>
      ) : null}
    </View>
  );

  return (
    <Screen edges={["top"]}>
      <View style={styles.header}>
        <Text variant="display" style={styles.title}>
          {t("tabs.myGigs")}
        </Text>
        <AlertsButton />
      </View>
      <RoleSwitch />
      {jobs.isPending ? (
        <LoadingState label={t("posts.loading")} />
      ) : failedToLoad(jobs) ? (
        <ErrorState
          message={friendlyMessage(jobs.error)}
          onRetry={() => void jobs.refetch()}
          retrying={jobs.isFetching}
        />
      ) : (
        <FlatList
          data={shown}
          keyExtractor={(j) => j.job_id}
          contentContainerStyle={styles.list}
          ListHeaderComponent={header}
          refreshControl={
            <RefreshControl refreshing={jobs.isRefetching} onRefresh={() => void jobs.refetch()} colors={[colors.teal]} />
          }
          ListEmptyComponent={
            jobs.data.length === 0 ? (
              <EmptyState
                title={t("posts.emptyTitle")}
                message={t("posts.emptyBody")}
                actionTitle={t("posts.new")}
                onAction={() => router.push("/jobs/new")}
              />
            ) : (
              <EmptyState
                title={filter === "active" ? t("posts.noActiveTitle") : t("posts.noPastTitle")}
                message={filter === "active" ? t("posts.noActiveBody") : t("posts.noPastBody")}
              />
            )
          }
          renderItem={({ item }) => <GigCard job={item} />}
        />
      )}
    </Screen>
  );
}

function DecisionCard({ job, more }: { job: MyJob; more: number }) {
  const router = useRouter();
  const { t } = useT();
  const n = job.pending ?? 0;
  return (
    <View style={styles.decision} accessibilityRole="summary">
      <Text variant="label" color="amberInk">
        {t("home.decisionLabel")}
      </Text>
      <Text variant="heading">
        {n === 1 ? t("home.decisionOne", { title: job.title }) : t("home.decisionMany", { n, title: job.title })}
      </Text>
      {more > 0 ? (
        <Text variant="caption" color="amberInk">
          {more === 1 ? t("home.decisionMoreOne") : t("home.decisionMore", { n: more })}
        </Text>
      ) : null}
      <Button title={t("home.review")} variant="accent" block onPress={() => router.push(`/jobs/${job.job_id}`)} />
    </View>
  );
}

function GigCard({ job }: { job: MyJob }) {
  const router = useRouter();
  const { t } = useT();
  const status = jobStatusInfo(job.status);
  const pending = job.pending ?? 0;
  const unlocked = job.unlocked ?? 0;
  const when = formatUtcToIst(job.starts_at);
  const nobodyYet = job.status === "open" && job.interested === 0;
  return (
    <Card onPress={() => router.push(`/jobs/${job.job_id}`)}>
      <View style={styles.cardTop}>
        <Text variant="heading" style={styles.cardTitle}>
          {job.title}
        </Text>
        <Badge label={status.label} tone={status.tone} />
      </View>
      <Text variant="caption" color="inkMuted">
        {job.area_label ? `${when} · ${job.area_label}` : when}
      </Text>
      {nobodyYet ? (
        <View style={styles.boostRow}>
          <Text variant="caption" color="inkMuted" style={styles.flex}>
            {t("home.noApplicants")}
          </Text>
          <Button title={t("home.boost")} variant="secondary" onPress={() => router.push(`/boost/${job.job_id}`)} />
        </View>
      ) : (
        <View style={styles.stats} accessibilityLabel={t("posts.filled", { filled: job.filled_slots, slots: job.slots, applied: job.interested })}>
          <Stat value={`${job.filled_slots}/${job.slots}`} label={t("home.statFilled")} />
          <Stat value={String(pending)} label={t("home.statToReview")} highlight={pending > 0} />
          <Stat value={String(unlocked)} label={t("home.statUnlocked")} />
        </View>
      )}
    </Card>
  );
}

function Stat({ value, label, highlight = false }: { value: string; label: string; highlight?: boolean }) {
  return (
    <View style={styles.stat}>
      <Text variant="money" color={highlight ? "amberInk" : "ink"} style={styles.statValue}>
        {value}
      </Text>
      <Text variant="caption" color="inkMuted">
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 48 },
  title: { fontSize: 24, lineHeight: 30 },
  list: { gap: spacing.md, paddingBottom: spacing.xl, flexGrow: 1 },
  listHead: { gap: spacing.md },
  filters: { flexDirection: "row", gap: spacing.sm },
  sectionHead: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between" },
  decision: {
    gap: spacing.sm + 2,
    padding: spacing.md + 2,
    borderRadius: radii.card,
    backgroundColor: colors.amberSoft,
    ...shadows.card,
  },
  cardTop: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: spacing.sm },
  cardTitle: { flex: 1 },
  boostRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  flex: { flex: 1 },
  stats: { flexDirection: "row", gap: spacing.sm },
  stat: { flex: 1 },
  statValue: { fontFamily: fonts.mono, fontSize: 18, lineHeight: 24 },
});
