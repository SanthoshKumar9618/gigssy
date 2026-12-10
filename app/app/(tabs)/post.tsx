import React, { useState } from "react";
import { useRouter } from "expo-router";
import { FlatList, RefreshControl, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { useMyJobs } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { RefreshNote } from "../../src/components/RefreshNote";
import { formatUtcToIst } from "../../src/lib/format";
import { filterMyPosts, jobStatusInfo, type MyPostsFilter } from "../../src/lib/postJob";
import { colors, spacing } from "../../src/theme/tokens";
import { Badge, Button, Card, Chip, EmptyState, ErrorState, LoadingState, Screen, Text } from "../../src/ui";
import { type StringKey, useT } from "../../src/i18n";

const FILTERS: { code: MyPostsFilter; label: StringKey }[] = [
  { code: "active", label: "apps.active" },
  { code: "past", label: "apps.past" },
  { code: "all", label: "posts.all" },
];

export default function MyGigsScreen() {
  const router = useRouter();
  const { t } = useT();
  const jobs = useMyJobs();
  const [filter, setFilter] = useState<MyPostsFilter>("active");
  const shown = jobs.data ? filterMyPosts(jobs.data, filter) : [];

  return (
    <Screen edges={[]}>
      <Button title={t("posts.new")} variant="accent" block onPress={() => router.push("/jobs/new")} />
      <View style={styles.filters}>
        {FILTERS.map((f) => (
          <Chip key={f.code} label={t(f.label)} selected={filter === f.code} onPress={() => setFilter(f.code)} />
        ))}
      </View>
      {jobs.data ? <RefreshNote query={jobs} /> : null}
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
          refreshControl={
            <RefreshControl refreshing={jobs.isRefetching} onRefresh={() => void jobs.refetch()} colors={[colors.teal]} />
          }
          ListEmptyComponent={
            jobs.data.length === 0 ? (
              <EmptyState
                title={t("posts.emptyTitle")}
                message={t("posts.emptyBody")}
              />
            ) : (
              <EmptyState
                title={filter === "active" ? t("posts.noActiveTitle") : t("posts.noPastTitle")}
                message={filter === "active" ? t("posts.noActiveBody") : t("posts.noPastBody")}
              />
            )
          }
          renderItem={({ item }) => (
            <Card onPress={() => router.push(`/jobs/${item.job_id}`)}>
              <View style={styles.row}>
                <Badge label={jobStatusInfo(item.status).label} tone={jobStatusInfo(item.status).tone} />
                <Text variant="caption" color="inkMuted">
                  {formatUtcToIst(item.starts_at)}
                </Text>
              </View>
              <Text variant="heading">{item.title}</Text>
              <Text variant="caption" color="inkMuted">
                {t("posts.filled", { filled: item.filled_slots, slots: item.slots, applied: item.interested })}
              </Text>
            </Card>
          )}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { gap: spacing.md, paddingVertical: spacing.md, flexGrow: 1 },
  filters: { flexDirection: "row", gap: spacing.sm, paddingTop: spacing.md },
  row: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, justifyContent: "space-between", alignItems: "center" },
});
