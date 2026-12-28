import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type Href, useLocalSearchParams, useRouter } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { isApiError } from "../../src/api/errors";
import { api } from "../../src/api/instance";
import { queryKeys, useApplicants, useDisputes, useJob, useMyApplications, useMyJobs } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { CaseCard } from "../../src/components/CaseCard";
import { DangerBar } from "../../src/components/DangerBar";
import { useT } from "../../src/i18n";
import { type DisputeKind, kindLabel, kindsFor, mayHaveCase, MESSAGE_MAX, newCaseProblem } from "../../src/lib/disputes";
import { formatStart } from "../../src/lib/format";
import { colors, radii, shadows, spacing, touch } from "../../src/theme/tokens";
import { BottomBar, Button, Card, Chip, EmptyState, ErrorState, LoadingState, Screen, Text, TextField } from "../../src/ui";
import { ChevronRight, SendHorizontal } from "../../src/ui/icons";

/** "Report a problem with a gig" (redesign 6.2). Opened from a gig, or from Help where the gig is chosen first. */
export default function NewCaseScreen() {
  const { jobId } = useLocalSearchParams<{ jobId?: string }>();
  return jobId ? <CaseForm jobId={jobId} /> : <ChooseGig />;
}

function ChooseGig() {
  const router = useRouter();
  const { t } = useT();
  const applied = useMyApplications();
  const posted = useMyJobs();
  if (applied.isPending || posted.isPending) return <LoadingState label={t("common.loading")} />;
  const failed = failedToLoad(applied) ? applied : failedToLoad(posted) ? posted : null;
  if (failed) {
    return (
      <ErrorState
        message={friendlyMessage(failed.error)}
        retrying={applied.isFetching || posted.isFetching}
        onRetry={() => {
          void applied.refetch();
          void posted.refetch();
        }}
      />
    );
  }
  const gigs = [
    ...(applied.data ?? []).filter((a) => mayHaveCase(a.status)).map((a) => ({ id: a.job_id, title: a.job_title, at: a.starts_at, mine: false })),
    ...(posted.data ?? []).map((j) => ({ id: j.job_id, title: j.title, at: j.starts_at, mine: true })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  if (gigs.length === 0) return <EmptyState title={t("newcase.noGigs")} message={t("newcase.noGigsBody")} />;
  return (
    <Screen scroll edges={[]}>
      <Text variant="heading">{t("newcase.which")}</Text>
      {gigs.map((g) => (
        <Pressable
          key={g.id}
          accessibilityRole="button"
          onPress={() => router.setParams({ jobId: g.id })}
          style={({ pressed }) => [styles.gig, pressed && styles.pressed]}
        >
          <View style={styles.flex}>
            <Text variant="bodyStrong">{g.title}</Text>
            <Text variant="caption" color="inkMuted">
              {`${t(g.mine ? "newcase.posted" : "newcase.worked")} · ${formatStart(g.at)}`}
            </Text>
          </View>
          <ChevronRight color={colors.inkMuted} size={18} />
        </Pressable>
      ))}
    </Screen>
  );
}

function CaseForm({ jobId }: { jobId: string }) {
  const router = useRouter();
  const { t } = useT();
  const queryClient = useQueryClient();
  const job = useJob(jobId);
  const cases = useDisputes();
  const isClient = job.data?.is_mine === true;
  const applicants = useApplicants(jobId, isClient);
  const [kind, setKind] = useState<DisputeKind | null>(null);
  const [about, setAbout] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  const send = useMutation({
    mutationFn: () =>
      api.post("/v1/disputes", {
        body: { job_id: jobId, kind: kind!, message: message.trim(), about_user_id: about },
      }),
    onSuccess: (made) => {
      queryClient.setQueryData(queryKeys.dispute(made.dispute_id), made);
      void queryClient.invalidateQueries({ queryKey: queryKeys.disputes });
      router.replace(`/help/${made.dispute_id}` as Href);
    },
    onError: (err) => {
      // The list was stale: another phone opened the case. The refreshed list then offers it.
      if (isApiError(err, "DISPUTE_OPEN")) void queryClient.invalidateQueries({ queryKey: queryKeys.disputes });
      setProblem(isApiError(err) && err.status === 403 ? t("newcase.notYours") : friendlyMessage(err));
    },
  });

  if (job.isPending || cases.isPending) return <LoadingState label={t("common.loading")} />;
  if (failedToLoad(job)) {
    return <ErrorState message={friendlyMessage(job.error)} onRetry={() => void job.refetch()} retrying={job.isFetching} />;
  }
  const running = cases.data?.find((d) => d.job_id === jobId && d.status !== "resolved");
  if (running) {
    return (
      <Screen scroll edges={[]}>
        <Text variant="heading">{t("newcase.already")}</Text>
        <Text variant="body" color="inkMuted">
          {t("newcase.alreadyBody")}
        </Text>
        <CaseCard dispute={running} onPress={() => router.replace(`/help/${running.dispute_id}` as Href)} />
      </Screen>
    );
  }
  const workers = (applicants.data ?? []).filter((a) => mayHaveCase(a.status));

  function submit() {
    const p = newCaseProblem(kind, message);
    setProblem(p);
    if (!p) send.mutate();
  }

  return (
    <View style={styles.page}>
      <Screen scroll edges={[]}>
        <Card>
          <Text variant="bodyStrong">{job.data.title}</Text>
          <Text variant="caption" color="inkMuted">
            {formatStart(job.data.starts_at)}
          </Text>
        </Card>
        <Text variant="heading">{t("report.what")}</Text>
        <View accessibilityRole="radiogroup" accessibilityLabel={t("report.what")} style={styles.kinds}>
          {kindsFor(isClient).map((k) => {
            const on = kind === k;
            return (
              <Pressable
                key={k}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                onPress={() => setKind(k)}
                style={[styles.kind, on && styles.kindOn]}
              >
                <Text variant={on ? "bodyStrong" : "body"} style={styles.flex}>
                  {t(kindLabel(k))}
                </Text>
                <View style={[styles.radio, on && styles.radioOn]}>{on ? <View style={styles.dot} /> : null}</View>
              </Pressable>
            );
          })}
        </View>
        {workers.length > 1 ? (
          <>
            <Text variant="bodyStrong">{t("newcase.who")}</Text>
            <View style={styles.people}>
              {workers.map((w) => (
                <Chip
                  key={w.freelancer_id}
                  label={w.display_name ?? t("chats.someone")}
                  selected={about === w.freelancer_id}
                  onPress={() => setAbout(about === w.freelancer_id ? null : w.freelancer_id)}
                />
              ))}
            </View>
          </>
        ) : null}
        <TextField
          label={t("newcase.message")}
          value={message}
          onChangeText={setMessage}
          maxLength={MESSAGE_MAX}
          multiline
          placeholder={t("report.detailsPlaceholder")}
        />
        <Text variant="caption" color="inkMuted">
          {t("newcase.private")}
        </Text>
        <DangerBar />
      </Screen>
      <BottomBar>
        {problem ? (
          <Text variant="caption" color="coralInk" role="alert">
            {problem}
          </Text>
        ) : null}
        <Button
          title={t("newcase.send")}
          variant="accent"
          block
          loading={send.isPending}
          iconAfter={<SendHorizontal color={colors.onPrimary} size={18} />}
          onPress={submit}
        />
      </BottomBar>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  gig: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm + 4,
    minHeight: touch.minHeight + 12,
    padding: 14,
    borderRadius: 16,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  pressed: { backgroundColor: colors.surfaceMuted },
  kinds: { gap: spacing.sm },
  kind: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm + 4,
    minHeight: touch.minHeight + 4,
    paddingHorizontal: 14,
    paddingVertical: spacing.xs,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: "transparent",
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  kindOn: { borderColor: colors.amber },
  radio: {
    width: 22,
    height: 22,
    borderRadius: radii.pill,
    borderWidth: 2,
    borderColor: colors.inkMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  radioOn: { borderColor: colors.amberInk },
  dot: { width: 12, height: 12, borderRadius: radii.pill, backgroundColor: colors.amberInk },
  people: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
});
