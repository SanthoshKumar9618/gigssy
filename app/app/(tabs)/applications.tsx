import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { Alert, FlatList, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useMyApplications } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { RefreshNote } from "../../src/components/RefreshNote";
import { formatStart, formatUtcToIst } from "../../src/lib/format";
import { hasGigDay } from "../../src/lib/gigDay";
import { trackerView } from "../../src/lib/myApplications";
import { usePullRefresh } from "../../src/lib/usePullRefresh";
import { useSide } from "../../src/state/RoleContext";
import { colors, fonts, spacing } from "../../src/theme/tokens";
import { Badge, Button, Card, EmptyState, ErrorState, LoadingState, Screen, Segmented, Text } from "../../src/ui";
import { Lock } from "../../src/ui/icons";
import { useT } from "../../src/i18n";

type Filter = "active" | "past";

export default function ApplicationsScreen() {
  const router = useRouter();
  const { t } = useT();
  const queryClient = useQueryClient();
  useSide("freelancer");
  const apps = useMyApplications();
  const [filter, setFilter] = useState<Filter>("active");
  const pull = usePullRefresh(apps.refetch, apps.isRefetching);

  const findGigs = () => router.navigate("/(tabs)/feed");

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
          <RefreshControl {...pull} colors={[colors.teal]} />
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
          // "Today, 3:30 pm" for what is still ahead; old ones keep the year.
          const when = v.active ? formatStart : formatUtcToIst;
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
                  <Text variant="bodyStrong" style={styles.title}>
                    {item.job_title}
                  </Text>
                  <Badge label={v.label} tone={v.tone} />
                </View>
                <Text variant="caption" color="inkMuted">
                  {item.area_label} · {when(item.starts_at)}
                </Text>
                <Text variant="caption" color="inkMuted">
                  {t("apps.appliedWhen", { when: when(item.applied_at) })}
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
                    <Text variant="bodyStrong" color="amberInk" style={styles.hint}>
                      {v.hint}
                    </Text>
                  ) : null}
                  <Button
                    title={t("apps.unlockContact")}
                    variant="accent"
                    block
                    iconAfter={<Lock color={colors.onPrimary} size={18} />}
                    onPress={() => router.push(`/unlock/${item.application_id}?jobId=${item.job_id}`)}
                  />
                </View>
              ) : null}
              {hasGigDay({ status: item.job_status, my_application_status: item.status }) ? (
                <Button title={t("gigday.open")} variant="secondary" block onPress={() => router.push(`/gig-day/${item.job_id}` as never)} />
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
  list: { gap: spacing.sm + 4, paddingVertical: spacing.md, flexGrow: 1 },
  info: { gap: spacing.xs },
  pressed: { opacity: 0.7 },
  row: { flexDirection: "row", gap: spacing.sm, justifyContent: "space-between", alignItems: "flex-start" },
  title: { flex: 1, fontFamily: fonts.sansBold, fontSize: 16 },
  hint: { fontSize: 14, lineHeight: 20 },
  nextStep: {
    gap: spacing.sm,
    marginTop: spacing.sm,
    padding: spacing.sm + 4,
    borderRadius: 16,
    backgroundColor: colors.amberSoft,
  },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.sm },
});
