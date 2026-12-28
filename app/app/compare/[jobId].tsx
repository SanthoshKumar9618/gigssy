import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { friendlyMessage, isApiError } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useApplicants, useJob } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { PosterAvatar } from "../../src/components/PosterAvatar";
import { useT } from "../../src/i18n";
import { canAccept, slotsSummary } from "../../src/lib/applicants";
import { COMPARE_MAX, comparable, compareRows, firstName } from "../../src/lib/compare";
import { usePullRefresh } from "../../src/lib/usePullRefresh";
import { colors, fonts, radii, spacing } from "../../src/theme/tokens";
import { BottomBar, Button, Card, Chip, EmptyState, ErrorState, LoadingState, Text } from "../../src/ui";
import { Check, Users } from "../../src/ui/icons";

/** Up to three waiting applicants side by side (redesign 6.8). Accept and decline stay on the list too. */
export default function CompareScreen() {
  const { jobId } = useLocalSearchParams<{ jobId: string }>();
  const router = useRouter();
  const { t } = useT();
  const queryClient = useQueryClient();
  const job = useJob(jobId);
  const applicants = useApplicants(jobId, true);
  const pull = usePullRefresh(
    () => Promise.all([job.refetch(), applicants.refetch()]),
    job.isRefetching || applicants.isRefetching,
  );
  const [shown, setShown] = useState<string[] | null>(null); // null = the first ones
  const [chosen, setChosen] = useState<string | null>(null);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.applicants(jobId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.job(jobId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.myJobs });
  };
  const back = () => (router.canGoBack() ? router.back() : router.replace(`/applicants/${jobId}` as never));
  const accept = useMutation({
    mutationFn: (applicationId: string) =>
      api.post("/v1/applications/{application_id}/accept", { path: { application_id: applicationId } }),
    onSuccess: () => {
      refresh();
      back(); // the list shows them as accepted, with the chat
    },
    onError: (err) => {
      if (isApiError(err)) refresh(); // the server said no: show the real state
      Alert.alert(t("job.updateFailed"), friendlyMessage(err));
    },
  });

  if (job.isPending || applicants.isPending) return <LoadingState label={t("job.loadingApplicants")} />;
  if (failedToLoad(job) || failedToLoad(applicants)) {
    return (
      <ErrorState
        message={friendlyMessage(job.error ?? applicants.error)}
        onRetry={() => void Promise.all([job.refetch(), applicants.refetch()])}
        retrying={job.isFetching || applicants.isFetching}
      />
    );
  }

  const waiting = comparable(applicants.data);
  if (waiting.length < 2) {
    return <EmptyState Icon={Users} title={t("cmp.fewTitle")} message={t("cmp.fewBody")} actionTitle={t("job.applicants")} onAction={back} />;
  }
  const nameOf = (a: (typeof waiting)[number]) => a.display_name ?? t("applicant.someone");
  const wanted = shown?.filter((id) => waiting.some((a) => a.application_id === id));
  const ids = wanted && wanted.length >= 2 ? wanted : waiting.slice(0, COMPARE_MAX).map((a) => a.application_id);
  const people = waiting.filter((a) => ids.includes(a.application_id));
  const rows = compareRows(people, job.data.category);
  const pick = people.find((a) => a.application_id === chosen);
  const open = canAccept(job.data);

  /** Two at least stay; a fourth takes the place of the one chosen longest ago. */
  function toggle(id: string) {
    if (ids.includes(id)) {
      if (ids.length > 2) setShown(ids.filter((x) => x !== id));
    } else setShown([...ids, id].slice(-COMPARE_MAX));
  }

  return (
    <View style={styles.page}>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl {...pull} colors={[colors.teal]} />}>
        <Text variant="caption" color="inkMuted">
          {`${job.data.title} · ${slotsSummary(job.data)}`}
        </Text>
        {waiting.length > COMPARE_MAX ? (
          <View style={styles.chips}>
            {waiting.map((a) => (
              <Chip key={a.application_id} label={nameOf(a)} selected={ids.includes(a.application_id)} onPress={() => toggle(a.application_id)} />
            ))}
          </View>
        ) : null}
        <Card style={styles.table}>
          <View style={styles.labels} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
            <View style={styles.head} />
            {rows.map((r) => (
              <View key={r.key} style={styles.cell}>
                <Text variant="caption" color="inkMuted" numberOfLines={2} style={styles.label}>
                  {r.label}
                </Text>
              </View>
            ))}
          </View>
          {people.map((a, i) => {
            const on = a.application_id === chosen;
            return (
              // One thing to a screen reader: the person with all their numbers.
              <Pressable
                key={a.application_id}
                accessibilityRole="radio"
                accessibilityState={{ checked: on, disabled: !open || accept.isPending }}
                accessibilityLabel={[nameOf(a), ...rows.map((r) => `${r.label}: ${r.cells[i].text}`)].join(", ")}
                disabled={!open || accept.isPending}
                onPress={() => setChosen(a.application_id)}
                style={[styles.column, on && styles.chosen]}
              >
                <View style={styles.head}>
                  <PosterAvatar userId={a.freelancer_id} name={nameOf(a)} size={44} />
                  <Text variant="caption" numberOfLines={1} style={styles.name}>
                    {firstName(nameOf(a))}
                  </Text>
                </View>
                {rows.map((r) => (
                  <View key={r.key} style={[styles.cell, styles.value, r.cells[i].best && styles.best]}>
                    <Text variant="caption" color={r.cells[i].best ? "tealInk" : "ink"} style={styles.number}>
                      {r.cells[i].text}
                    </Text>
                  </View>
                ))}
              </Pressable>
            );
          })}
        </Card>
        <Text variant="caption" color="inkMuted">
          {t("cmp.legend")}
        </Text>
      </ScrollView>
      <BottomBar>
        {!pick || !open ? (
          <Text variant="caption" color="inkMuted" style={styles.center}>
            {t(open ? "cmp.choose" : "cmp.closed")}
          </Text>
        ) : null}
        <Button
          title={pick ? t("cmp.accept", { name: firstName(nameOf(pick)) }) : t("applicant.accept")}
          block
          disabled={!pick || !open}
          loading={accept.isPending}
          iconAfter={<Check color={pick && open ? colors.onPrimary : colors.inkMuted} size={18} />}
          onPress={() => pick && accept.mutate(pick.application_id)}
        />
      </BottomBar>
    </View>
  );
}

const ROW = 40;
const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.sm + 4 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  table: { flexDirection: "row", gap: 6, paddingHorizontal: spacing.sm + 2 },
  labels: { width: 88, gap: spacing.xs },
  label: { fontFamily: fonts.sansSemi, fontSize: 12, lineHeight: 15 },
  column: { flex: 1, minWidth: 0, gap: spacing.xs, padding: 2, borderRadius: radii.button, borderWidth: 2, borderColor: "transparent" },
  chosen: { borderColor: colors.amber },
  head: { height: 76, alignItems: "center", justifyContent: "center", gap: spacing.xs },
  name: { fontFamily: fonts.sansBold, textAlign: "center" },
  cell: { height: ROW, justifyContent: "center" },
  value: { alignItems: "center", borderRadius: 8 },
  best: { backgroundColor: colors.tealSoft },
  number: { fontFamily: fonts.mono },
  center: { textAlign: "center" },
});
