import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { Alert, FlatList, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useMyApplications } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { RefreshNote } from "../../src/components/RefreshNote";
import { formatUtcToIst } from "../../src/lib/format";
import { trackerView } from "../../src/lib/myApplications";
import { colors, spacing } from "../../src/theme/tokens";
import { Badge, Button, Card, Chip, EmptyState, ErrorState, LoadingState, Screen, Text } from "../../src/ui";

type Filter = "active" | "past";

export default function ApplicationsScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const apps = useMyApplications();
  const [filter, setFilter] = useState<Filter>("active");

  const withdraw = useMutation({
    mutationFn: (applicationId: string) =>
      api.post("/v1/applications/{application_id}/withdraw", { path: { application_id: applicationId } }),
    onSuccess: (_res, applicationId) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.myApplications });
      const jobId = apps.data?.find((a) => a.application_id === applicationId)?.job_id;
      if (jobId) void queryClient.invalidateQueries({ queryKey: queryKeys.job(jobId) });
    },
    onError: (err) => {
      void apps.refetch(); // the client may have decided meanwhile: show the real state
      Alert.alert("Couldn't withdraw", friendlyMessage(err));
    },
  });

  function confirmWithdraw(applicationId: string, title: string) {
    Alert.alert(`Withdraw from “${title}”?`, "The client is told you're no longer available. You can't apply again.", [
      { text: "Stay", style: "cancel" },
      { text: "Withdraw", style: "destructive", onPress: () => withdraw.mutate(applicationId) },
    ]);
  }

  if (apps.isPending) return <LoadingState label="Loading your applications…" />;
  if (failedToLoad(apps)) {
    return (
      <ErrorState message={friendlyMessage(apps.error)} onRetry={() => void apps.refetch()} retrying={apps.isFetching} />
    );
  }

  const shown = apps.data.filter((a) => trackerView(a).active === (filter === "active"));

  return (
    <Screen edges={[]}>
      <RefreshNote query={apps} />
      <View style={styles.filters}>
        <Chip label="Active" selected={filter === "active"} onPress={() => setFilter("active")} />
        <Chip label="Past" selected={filter === "past"} onPress={() => setFilter("past")} />
      </View>
      <FlatList
        data={shown}
        keyExtractor={(a) => a.application_id}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl refreshing={apps.isRefetching} onRefresh={() => void apps.refetch()} colors={[colors.teal]} />
        }
        ListEmptyComponent={
          apps.data.length === 0 ? (
            <EmptyState
              title="No applications yet"
              message="Tap “I'm interested” on a gig and it shows up here."
              actionTitle="Find gigs"
              onAction={() => router.push("/(tabs)/feed")}
            />
          ) : filter === "active" ? (
            <EmptyState
              title="Nothing in progress"
              message="Your finished applications are under Past."
              actionTitle="Find gigs"
              onAction={() => router.push("/(tabs)/feed")}
            />
          ) : (
            <EmptyState title="No past applications" message="Finished, declined and withdrawn ones show up here." />
          )
        }
        renderItem={({ item }) => {
          const v = trackerView(item);
          return (
            // Only the text part opens the gig: VoiceOver can't reach buttons inside a button.
            <Card>
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push(`/jobs/${item.job_id}`)}
                style={({ pressed }) => [styles.info, pressed && styles.pressed]}
              >
                <View style={styles.row}>
                  <Badge label={v.label} tone={v.tone} />
                  <Text variant="caption" color="inkMuted">
                    {formatUtcToIst(item.starts_at)}
                  </Text>
                </View>
                <Text variant="heading">{item.job_title}</Text>
                <Text variant="caption" color="inkMuted">
                  {item.area_label} · applied {formatUtcToIst(item.applied_at)}
                </Text>
                {v.hint ? (
                  <Text variant="caption" color={v.tone === "teal" ? "tealInk" : "inkMuted"}>
                    {v.hint}
                  </Text>
                ) : null}
              </Pressable>
              {v.canUnlock || v.canWithdraw ? (
                <View style={styles.actions}>
                  {v.canUnlock ? (
                    <Button
                      title="Unlock contact"
                      variant="accent"
                      onPress={() => router.push(`/unlock/${item.application_id}?jobId=${item.job_id}`)}
                    />
                  ) : null}
                  {v.canWithdraw ? (
                    <Button
                      title="Withdraw"
                      variant="ghost"
                      loading={withdraw.isPending && withdraw.variables === item.application_id}
                      disabled={withdraw.isPending}
                      onPress={() => confirmWithdraw(item.application_id, item.job_title)}
                    />
                  ) : null}
                </View>
              ) : null}
            </Card>
          );
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  filters: { flexDirection: "row", gap: spacing.sm, paddingTop: spacing.md },
  list: { gap: spacing.md, paddingVertical: spacing.md, flexGrow: 1 },
  info: { gap: spacing.sm },
  pressed: { opacity: 0.7 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, justifyContent: "space-between", alignItems: "center" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.sm },
});
