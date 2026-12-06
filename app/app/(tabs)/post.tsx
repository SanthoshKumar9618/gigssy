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

const FILTERS: { code: MyPostsFilter; label: string }[] = [
  { code: "active", label: "Active" },
  { code: "past", label: "Past" },
  { code: "all", label: "All" },
];

export default function MyGigsScreen() {
  const router = useRouter();
  const jobs = useMyJobs();
  const [filter, setFilter] = useState<MyPostsFilter>("active");
  const shown = jobs.data ? filterMyPosts(jobs.data, filter) : [];

  return (
    <Screen edges={[]}>
      <Button title="Post a new gig" variant="accent" block onPress={() => router.push("/jobs/new")} />
      <View style={styles.filters}>
        {FILTERS.map((f) => (
          <Chip key={f.code} label={f.label} selected={filter === f.code} onPress={() => setFilter(f.code)} />
        ))}
      </View>
      {jobs.data ? <RefreshNote query={jobs} /> : null}
      {jobs.isPending ? (
        <LoadingState label="Loading your gigs…" />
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
                title="You haven't posted a gig"
                message="Need help today? Post a gig and people within 10 km are notified."
              />
            ) : (
              <EmptyState
                title={filter === "active" ? "No active gigs" : "No past gigs"}
                message={filter === "active" ? "Every gig you posted has finished." : "Finished gigs show up here."}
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
                {item.filled_slots} of {item.slots} filled • {item.interested} applied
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
