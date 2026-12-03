import React from "react";
import { useRouter } from "expo-router";
import { FlatList, RefreshControl, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { useMyJobs } from "../../src/api/queries";
import { formatUtcToIst } from "../../src/lib/format";
import { colors, spacing } from "../../src/theme/tokens";
import { Badge, Button, Card, EmptyState, ErrorState, LoadingState, Screen, Text } from "../../src/ui";

export default function MyGigsScreen() {
  const router = useRouter();
  const jobs = useMyJobs();

  return (
    <Screen edges={[]}>
      <Button title="Post a new gig" variant="accent" block onPress={() => router.push("/jobs/new")} />
      {jobs.isPending ? (
        <LoadingState label="Loading your gigs…" />
      ) : jobs.isError ? (
        <ErrorState
          message={friendlyMessage(jobs.error)}
          onRetry={() => void jobs.refetch()}
          retrying={jobs.isFetching}
        />
      ) : (
        <FlatList
          data={jobs.data}
          keyExtractor={(j) => j.job_id}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl refreshing={jobs.isRefetching} onRefresh={() => void jobs.refetch()} colors={[colors.teal]} />
          }
          ListEmptyComponent={
            <EmptyState
              title="You haven't posted a gig"
              message="Need help today? Post a gig and people within 10 km are notified."
            />
          }
          renderItem={({ item }) => (
            <Card onPress={() => router.push(`/jobs/${item.job_id}`)}>
              <View style={styles.row}>
                <Badge label={item.status.replace(/_/g, " ")} tone={item.status === "open" ? "teal" : "neutral"} />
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
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
});
