import React from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { friendlyMessage } from "../../src/api/client";
import { useApplicants, useJob } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { Applicants } from "../../src/components/Applicants";
import { AppHeader } from "../../src/components/AppHeader";
import { CategoryIcon } from "../../src/components/CategoryIcon";
import { RefreshNote } from "../../src/components/RefreshNote";
import { useT } from "../../src/i18n";
import { canAccept, slotsSummary } from "../../src/lib/applicants";
import { comparable } from "../../src/lib/compare";
import { formatStart } from "../../src/lib/format";
import { usePullRefresh } from "../../src/lib/usePullRefresh";
import { colors, fonts, spacing } from "../../src/theme/tokens";
import { Button, ErrorState, LoadingState, OfflineBanner, Text } from "../../src/ui";

/** Everyone who applied to the client's gig, with Accept and Decline (redesign step 4.6). */
export default function ApplicantsScreen() {
  const { jobId } = useLocalSearchParams<{ jobId: string }>();
  const router = useRouter();
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const job = useJob(jobId);
  const applicants = useApplicants(jobId, true);
  const pull = usePullRefresh(
    () => Promise.all([job.refetch(), applicants.refetch()]),
    job.isRefetching || applicants.isRefetching,
  );
  // Opened from a notification with nothing underneath: the client's gigs are the way out.
  const goBack = () => (router.canGoBack() ? router.back() : router.replace("/(tabs)/post"));
  const j = job.data;
  const waiting = comparable(applicants.data ?? []).length;

  return (
    <View style={styles.page}>
      <AppHeader title={t("job.applicants")} onBack={goBack} />
      {job.isPending ? (
        <LoadingState label={t("job.loading")} />
      ) : failedToLoad(job) || !j ? (
        <ErrorState message={friendlyMessage(job.error)} onRetry={() => void job.refetch()} retrying={job.isFetching} />
      ) : (
        <>
          <OfflineBanner />
          <ScrollView
            contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}
            refreshControl={<RefreshControl {...pull} colors={[colors.teal]} />}
          >
            <RefreshNote query={job} />
            <View style={styles.gig}>
              <CategoryIcon code={j.category} size="lg" />
              <View style={styles.flex}>
                <Text variant="bodyStrong" style={styles.strong}>
                  {j.title}
                </Text>
                <Text variant="caption" color="inkMuted">
                  {`${formatStart(j.starts_at)} · ${slotsSummary(j)}`}
                </Text>
              </View>
            </View>
            {waiting >= 2 && canAccept(j) ? (
              <Button title={t("cmp.title")} variant="secondary" block onPress={() => router.push(`/compare/${j.job_id}` as never)} />
            ) : null}
            <Applicants job={j} />
          </ScrollView>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  strong: { fontFamily: fonts.sansBold },
  content: { gap: spacing.sm + 4, paddingHorizontal: spacing.md, paddingTop: spacing.sm },
  gig: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm + 4,
    padding: spacing.sm + 4,
    borderRadius: 18,
    backgroundColor: colors.amberSoft,
  },
});
