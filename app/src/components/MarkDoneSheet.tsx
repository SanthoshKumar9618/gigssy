import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { StyleSheet, View } from "react-native";
import { friendlyMessage } from "../api/client";
import { api } from "../api/instance";
import { queryKeys, useApplicants } from "../api/queries";
import { useT } from "../i18n";
import { noShowState } from "../lib/finishGig";
import { formatStart } from "../lib/format";
import { colors, shadows, spacing } from "../theme/tokens";
import { Button, Segmented, Sheet, Text } from "../ui";
import { Check, TriangleAlert } from "../ui/icons";
import { PosterAvatar } from "./PosterAvatar";

interface Props {
  job: { job_id: string; status: string; starts_at: string };
  visible: boolean;
  onClose: () => void;
}

/**
 * Finishing a gig: who came, then done. The server has two requests for it: a no-show is recorded
 * per person, and the gig is completed after. If one fails, what was recorded stays recorded and
 * leaves the list, so trying again only sends the rest.
 */
export function MarkDoneSheet({ job, visible, onClose }: Props) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const jobId = job.job_id;
  const applicants = useApplicants(jobId, visible);
  const [absent, setAbsent] = useState<string[]>([]); // application ids marked "Didn't show up"

  const team = (applicants.data ?? []).filter((a) => a.status === "unlocked" || a.status === "accepted");
  const missing = team.filter((a) => absent.includes(a.application_id));
  const nobodyCame = team.length > 0 && missing.length === team.length;

  const finish = useMutation({
    mutationFn: async () => {
      for (const a of missing) {
        await api.post("/v1/jobs/{job_id}/no-show", { path: { job_id: jobId }, body: { application_id: a.application_id } });
      }
      await api.post("/v1/jobs/{job_id}/complete", { path: { job_id: jobId } });
    },
    onSuccess: onClose,
    // Also after a failure: some no-shows may be recorded already.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.job(jobId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.applicants(jobId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.myJobs });
    },
  });

  function close() {
    finish.reset();
    onClose();
  }

  return (
    <Sheet
      visible={visible}
      onClose={close}
      busy={finish.isPending}
      footer={
        <>
          {finish.isError ? (
            <Text variant="caption" color="coralInk" role="alert" accessibilityLiveRegion="polite">
              {`${t("job.doneFailed")}. ${friendlyMessage(finish.error)}`}
            </Text>
          ) : applicants.isError ? (
            <Text variant="caption" color="coralInk" role="alert">
              {friendlyMessage(applicants.error)}
            </Text>
          ) : null}
          <Button
            title={t("job.markDone")}
            block
            loading={finish.isPending}
            // Without the list a no-show can't be marked, and after "done" it is too late.
            disabled={nobodyCame || !applicants.data}
            iconAfter={<Check color={colors.onPrimary} size={18} />}
            onPress={() => finish.mutate()}
          />
          <Button title={t("job.notYet")} variant="secondary" block disabled={finish.isPending} onPress={close} />
        </>
      }
    >
      <View style={styles.head}>
        <Text variant="title" role="heading">
          {t("job.doneTitle")}
        </Text>
        <Text variant="caption" color="inkMuted">
          {t("job.doneBody")}
        </Text>
      </View>
      {team.map((a) => {
        const name = a.display_name ?? t("applicant.someone");
        const canMark = noShowState(a.status, job.status, job.starts_at, new Date()).kind === "allowed";
        return (
          <View key={a.application_id} style={styles.person}>
            <View style={styles.row}>
              <PosterAvatar userId={a.freelancer_id} name={name} size={34} />
              <Text variant="bodyStrong" style={styles.flex}>
                {name}
              </Text>
            </View>
            {a.arrived_at ? (
              <Text variant="caption" color="tealInk">
                {t("applicant.arrived", { when: formatStart(a.arrived_at) })}
              </Text>
            ) : null}
            {canMark ? (
              <Segmented
                label={name}
                value={absent.includes(a.application_id) ? "absent" : "came"}
                options={[
                  { code: "came", label: t("done.came") },
                  { code: "absent", label: t("applicant.noShowButton") },
                ]}
                onChange={(v) =>
                  setAbsent((ids) => (v === "absent" ? [...new Set([...ids, a.application_id])] : ids.filter((i) => i !== a.application_id)))
                }
              />
            ) : null}
          </View>
        );
      })}
      {missing.length > 0 ? (
        <View style={styles.warn}>
          <TriangleAlert color={colors.coralInk} size={18} />
          <Text variant="caption" color="coralInk" style={styles.flex}>
            {t(nobodyCame ? "done.nobodyCame" : "job.noShowBody")}
          </Text>
        </View>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  head: { gap: spacing.xs + 2 },
  person: { gap: spacing.sm + 2, padding: spacing.sm + 4, borderRadius: 18, backgroundColor: colors.surface, ...shadows.card },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm + 2 },
  warn: { flexDirection: "row", gap: spacing.sm + 2, padding: spacing.sm + 4, borderRadius: 16, backgroundColor: colors.coralSoft },
});
