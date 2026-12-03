import React from "react";
import { useRouter } from "expo-router";
import { FlatList, RefreshControl, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { useMyApplications } from "../../src/api/queries";
import { formatUtcToIst } from "../../src/lib/format";
import { colors, spacing } from "../../src/theme/tokens";
import { Badge, type BadgeTone, Card, EmptyState, ErrorState, LoadingState, Screen, Text } from "../../src/ui";

const TONE: Record<string, BadgeTone> = {
  pending: "amber",
  accepted: "teal",
  unlocked: "teal",
  completed: "teal",
  declined: "coral",
  no_show: "coral",
};

const HINT: Record<string, string> = {
  pending: "Waiting for the client to decide.",
  accepted: "Accepted! Unlock the contact to confirm the details.",
  unlocked: "Contact unlocked. See the address and chat in the gig.",
};

export default function ApplicationsScreen() {
  const router = useRouter();
  const apps = useMyApplications();

  if (apps.isPending) return <LoadingState label="Loading your applications…" />;
  if (apps.isError) {
    return (
      <ErrorState
        message={friendlyMessage(apps.error)}
        onRetry={() => void apps.refetch()}
        retrying={apps.isFetching}
      />
    );
  }

  return (
    <Screen edges={[]}>
      <FlatList
        data={apps.data}
        keyExtractor={(a) => a.application_id}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl refreshing={apps.isRefetching} onRefresh={() => void apps.refetch()} colors={[colors.teal]} />
        }
        ListEmptyComponent={
          <EmptyState
            title="No applications yet"
            message="Tap “I'm interested” on a gig and it shows up here."
            actionTitle="Find gigs"
            onAction={() => router.push("/(tabs)/feed")}
          />
        }
        renderItem={({ item }) => (
          <Card onPress={() => router.push(`/jobs/${item.job_id}`)}>
            <View style={styles.row}>
              <Badge label={item.status.replace(/_/g, " ")} tone={TONE[item.status] ?? "neutral"} />
              <Text variant="caption" color="inkMuted">
                {formatUtcToIst(item.starts_at)}
              </Text>
            </View>
            <Text variant="heading">{item.job_title}</Text>
            <Text variant="caption" color="inkMuted">
              {item.area_label}
            </Text>
            {HINT[item.status] ? (
              <Text variant="caption" color="tealInk">
                {HINT[item.status]}
              </Text>
            ) : null}
          </Card>
        )}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { gap: spacing.md, paddingBottom: spacing.xl, flexGrow: 1 },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
});
