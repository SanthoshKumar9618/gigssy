import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { Alert, FlatList, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../src/api/client";
import { api } from "../src/api/instance";
import { queryKeys, useMyApplications } from "../src/api/queries";
import { failedToLoad } from "../src/api/queryState";
import { RefreshNote } from "../src/components/RefreshNote";
import { formatUtcToIst } from "../src/lib/format";
import { trackerView } from "../src/lib/myApplications";
import { useRoleMode } from "../src/state/RoleContext";
import { colors, radii, spacing } from "../src/theme/tokens";
import { Badge, Button, Card, EmptyState, ErrorState, LoadingState, Screen, Segmented, Text } from "../src/ui";
import { useT } from "../src/i18n";

type Filter = "active" | "past";

export default function ApplicationsScreen() {
  const router = useRouter();
  const { t } = useT();
  const { setMode } = useRoleMode();
  const queryClient = useQueryClient();
  const apps = useMyApplications();
  const [filter, setFilter] = useState<Filter>("active");

  /** Back to the gigs, on the worker's side even when this page was opened from an alert. */
  function findGigs() {
    setMode("freelancer");
    router.dismissTo("/(tabs)/feed");
  }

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
      Alert.alert(t("apps.withdrawFailed"), friendlyMessage(err));
    },
  });

  function confirmWithdraw(applicationId: string, title: string) {
    Alert.alert(t("apps.withdrawTitle", { title }), t("apps.withdrawBody"), [
      { text: t("apps.stay"), style: "cancel" },
      { text: t("apps.withdraw"), style: "destructive", onPress: () => withdraw.mutate(applicationId) },
    ]);
  }

  if (apps.isPending) return <LoadingState label={t("apps.loading")} />;
  if (failedToLoad(apps)) {
    return (
      <ErrorState message={friendlyMessage(apps.error)} onRetry={() => void apps.refetch()} retrying={apps.isFetching} />
    );
  }

  const shown = apps.data.filter((a) => trackerView(a).active === (filter === "active"));
  const activeCount = apps.data.filter((a) => trackerView(a).active).length;

  return (
    <Screen edges={[]}>
      <RefreshNote query={apps} />
      {/* U5: each filter says how many it holds. */}
      <Segmented<Filter>
        options={[
          { code: "active", label: t("apps.activeCount", { n: activeCount }) },
          { code: "past", label: t("apps.pastCount", { n: apps.data.length - activeCount }) },
        ]}
        value={filter}
        onChange={setFilter}
      />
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
              title={t("apps.emptyTitle")}
              message={t("apps.emptyBody")}
              actionTitle={t("apps.findGigs")}
              onAction={findGigs}
            />
          ) : filter === "active" ? (
            <EmptyState
              title={t("apps.noneActiveTitle")}
              message={t("apps.noneActiveBody")}
              actionTitle={t("apps.findGigs")}
              onAction={findGigs}
            />
          ) : (
            <EmptyState title={t("apps.nonePastTitle")} message={t("apps.nonePastBody")} />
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
                {/* U5: title first with the status pill on the right, then where and when. */}
                <View style={styles.row}>
                  <Text variant="heading" style={styles.flex}>
                    {item.job_title}
                  </Text>
                  <Badge label={v.label} tone={v.tone} />
                </View>
                <Text variant="caption" color="inkMuted">
                  {item.area_label} · {formatUtcToIst(item.starts_at)}
                </Text>
                <Text variant="caption" color="inkFaint">
                  {t("apps.appliedWhen", { when: formatUtcToIst(item.applied_at) })}
                </Text>
                {v.hint && !v.canUnlock ? (
                  <Text variant="caption" color={v.tone === "teal" ? "tealInk" : "inkMuted"}>
                    {v.hint}
                  </Text>
                ) : null}
              </Pressable>
              {v.canUnlock ? (
                // Accepted: the next step sits in its own amber box, as on the design.
                <View style={styles.nextStep}>
                  {v.hint ? (
                    <Text variant="caption" color="amberInk">
                      {v.hint}
                    </Text>
                  ) : null}
                  <Button
                    title={t("apps.unlockContact")}
                    variant="accent"
                    block
                    onPress={() => router.push(`/unlock/${item.application_id}?jobId=${item.job_id}`)}
                  />
                </View>
              ) : null}
              {v.canWithdraw ? (
                <View style={styles.actions}>
                  {v.canWithdraw ? (
                    <Button
                      title={t("apps.withdraw")}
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
  list: { gap: spacing.md, paddingVertical: spacing.md, flexGrow: 1 },
  info: { gap: spacing.sm },
  pressed: { opacity: 0.7 },
  row: { flexDirection: "row", gap: spacing.sm, justifyContent: "space-between", alignItems: "flex-start" },
  flex: { flex: 1 },
  nextStep: {
    gap: spacing.sm,
    marginTop: spacing.sm,
    padding: spacing.sm + 2,
    borderRadius: radii.button,
    backgroundColor: colors.amberSoft,
  },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.sm },
});
