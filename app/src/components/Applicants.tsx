import React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { Alert } from "react-native";
import { friendlyMessage, isApiError } from "../api/client";
import { api } from "../api/instance";
import { usePresence } from "../api/presence";
import { queryKeys, useApplicants } from "../api/queries";
import { failedToLoad } from "../api/queryState";
import { useT } from "../i18n";
import { canAccept, sortApplicants } from "../lib/applicants";
import { noShowState } from "../lib/finishGig";
import { formatStart } from "../lib/format";
import { openChat } from "../lib/openChat";
import { personHref, reportHref } from "../lib/safety";
import { Card, ErrorState, LoadingState, Text } from "../ui";
import { ApplicantCard } from "./ApplicantCard";

type JobSlots = { job_id: string; status: string; slots: number; filled_slots: number; starts_at: string };

/** The list with its decisions, on its own page (redesign step 4.6). */
export function Applicants({ job }: { job: JobSlots }) {
  const router = useRouter();
  const { t } = useT();
  const queryClient = useQueryClient();
  const jobId = job.job_id;
  const applicants = useApplicants(jobId, true);
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.applicants(jobId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.job(jobId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.myJobs });
  };
  const decide = useMutation({
    mutationFn: ({ applicationId, accept }: { applicationId: string; accept: boolean }) =>
      accept
        ? api.post("/v1/applications/{application_id}/accept", {
            path: { application_id: applicationId },
          })
        : api.post("/v1/applications/{application_id}/decline", {
            path: { application_id: applicationId },
          }),
    onSuccess: refresh,
    onError: (err) => {
      // Someone else took the last slot, or the gig changed: show the real state.
      if (isApiError(err, "SLOTS_FULL") || isApiError(err, "JOB_NOT_OPEN")) refresh();
      Alert.alert(t("job.updateFailed"), friendlyMessage(err));
    },
  });

  const noShow = useMutation({
    mutationFn: (applicationId: string) =>
      api.post("/v1/jobs/{job_id}/no-show", { path: { job_id: jobId }, body: { application_id: applicationId } }),
    onSuccess: refresh,
    onError: (err) => {
      refresh();
      Alert.alert(t("job.noShowFailed"), friendlyMessage(err));
    },
  });

  function confirmNoShow(applicationId: string, name: string, arrivedAt?: string | null) {
    Alert.alert(
      t("job.noShowTitle", { name }),
      // Their own word first: a mistake here costs them a strike.
      `${arrivedAt ? `${t("applicant.arrived", { when: formatStart(arrivedAt) })}. ` : ""}${t("job.noShowBody")}`,
      [
        { text: t("job.keep"), style: "cancel" },
        { text: t("job.markNoShow"), style: "destructive", onPress: () => noShow.mutate(applicationId) },
      ],
    );
  }

  function confirmDecline(applicationId: string, name: string) {
    Alert.alert(t("job.declineTitle", { name }), t("job.declineBody"), [
      { text: t("job.keep"), style: "cancel" },
      { text: t("job.decline"), style: "destructive", onPress: () => decide.mutate({ applicationId, accept: false }) },
    ]);
  }

  const presence = usePresence(applicants.data && sortApplicants(applicants.data).map((a) => a.freelancer_id));

  if (applicants.isPending) return <LoadingState label={t("job.loadingApplicants")} />;
  if (failedToLoad(applicants)) {
    return <ErrorState message={friendlyMessage(applicants.error)} onRetry={() => void applicants.refetch()} />;
  }
  const acceptAllowed = canAccept(job);
  return (
    <>
      {applicants.data.length === 0 ? (
        <Card>
          <Text variant="caption" color="inkMuted">
            {t("job.noApplicants")}
          </Text>
        </Card>
      ) : null}
      {sortApplicants(applicants.data).map((a) => (
        <ApplicantCard
          key={a.application_id}
          applicant={a}
          presence={presence.get(a.freelancer_id)}
          acceptAllowed={acceptAllowed}
          busy={
            decide.isPending && decide.variables?.applicationId === a.application_id
              ? decide.variables.accept
                ? "accept"
                : "decline"
              : null
          }
          disabled={decide.isPending}
          onAccept={() => decide.mutate({ applicationId: a.application_id, accept: true })}
          onDecline={() => confirmDecline(a.application_id, a.display_name ?? t("job.thisApplicant"))}
          onChat={() => void openChat(router, a.application_id)}
          noShow={noShowState(a.status, job.status, job.starts_at, new Date())}
          noShowBusy={noShow.isPending && noShow.variables === a.application_id}
          onNoShow={() => confirmNoShow(a.application_id, a.display_name ?? t("job.thisWorker"), a.arrived_at)}
          onOpen={() => router.push(personHref(a.freelancer_id, jobId) as never)}
          onReport={() => router.push(reportHref(a.freelancer_id, a.display_name, jobId) as never)}
        />
      ))}
    </>
  );
}
