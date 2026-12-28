import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../../src/api/client";
import { api } from "../../../src/api/instance";
import { queryKeys, useJob } from "../../../src/api/queries";
import { failedToLoad } from "../../../src/api/queryState";
import type { Schemas } from "../../../src/api/types";
import { CancelGigCard } from "../../../src/components/CancelGigCard";
import { HoursQuick, HoursStepper, TimeField } from "../../../src/components/WhenFields";
import { useT } from "../../../src/i18n";
import { editBody, editErrors, formFromJob } from "../../../src/lib/drafts";
import { MAX_SLOTS, POST_DAYS, type PostJobErrors, type PostJobForm, stepSlots } from "../../../src/lib/postJob";
import { suggestedStart } from "../../../src/lib/time";
import { useCancelGig } from "../../../src/lib/useCancelGig";
import { colors, radii, spacing } from "../../../src/theme/tokens";
import { BottomBar, Button, Card, Chip, EmptyState, ErrorState, LoadingState, Screen, Stepper, Text, TextField } from "../../../src/ui";
import { Bell, Check } from "../../../src/ui/icons";

type Job = Schemas["JobDetailOut"];

/** Gig page → Edit gig (redesign 6.4): open to the client until someone is accepted. */
export default function EditGigScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { t } = useT();
  const job = useJob(id);
  // The gig as it was when the page opened: a refresh behind it must not change what is typed.
  const [opened, setOpened] = useState<Job | null>(null);
  if (!opened && job.data && !job.isFetching) setOpened(job.data);

  if (opened?.can_edit) return <EditForm job={opened} />;
  if (failedToLoad(job)) return <ErrorState message={friendlyMessage(job.error)} onRetry={() => void job.refetch()} retrying={job.isFetching} />;
  if (!opened) return <LoadingState label={t("common.loading")} />;
  return <EmptyState title={t("editGig.closedTitle")} message={t("editGig.closedBody")} actionTitle={t("editGig.back")} onAction={() => router.back()} />;
}

function EditForm({ job }: { job: Job }) {
  const router = useRouter();
  const { t } = useT();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<PostJobForm>(() => formFromJob(job));
  const [errors, setErrors] = useState<PostJobErrors>({});
  const cancel = useCancelGig(job.job_id, () => router.back());
  const set = <K extends keyof PostJobForm>(key: K) => (value: PostJobForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    // Another day can make a time that was "already over" fine again.
    setErrors((e) => ({ ...e, [key]: undefined, ...(key === "dayOffset" ? { startTime: undefined } : {}) }));
  };

  const save = useMutation({
    mutationFn: (body: Schemas["EditJobBody"]) => api.patch("/v1/jobs/{job_id}", { path: { job_id: job.job_id }, body }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.job(job.job_id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.myJobs });
      void queryClient.invalidateQueries({ queryKey: queryKeys.feedAll });
      router.back();
    },
  });
  const busy = save.isPending || cancel.isPending;

  function submit() {
    const wrong = editErrors(form);
    setErrors(wrong);
    if (Object.keys(wrong).length > 0) return;
    const body = editBody(form, job);
    if (body) save.mutate(body);
    else router.back(); // nothing to save
  }

  const slots = Number(form.slots) || 1;
  return (
    <View style={styles.page}>
      <Screen scroll edges={[]}>
        {job.interested > 0 ? (
          <View style={styles.note}>
            <Bell color={colors.amberInk} size={18} />
            <Text variant="caption" color="amberInk" style={styles.flex}>
              {job.interested === 1 ? t("editGig.toldOne") : t("editGig.told", { n: job.interested })}
            </Text>
          </View>
        ) : null}
        <TextField label={t("newJob.title")} value={form.title} onChangeText={set("title")} maxLength={120} error={errors.title} />
        <View style={styles.pair}>
          <View style={styles.half}>
            <TextField label={t("newJob.pay")} prefix="₹" value={form.pay} onChangeText={set("pay")} keyboardType="number-pad" error={errors.pay} />
          </View>
          <View style={styles.half}>
            <Stepper
              label={t("newJob.slots")}
              value={form.slots}
              lessLabel={t("newJob.fewer")}
              moreLabel={t("newJob.more")}
              lessOff={slots <= 1}
              moreOff={slots >= MAX_SLOTS}
              onLess={() => set("slots")(stepSlots(form.slots, -1))}
              onMore={() => set("slots")(stepSlots(form.slots, 1))}
              error={errors.slots}
            />
          </View>
        </View>
        <Text variant="label" color="inkMuted">
          {t("newJob.day")}
        </Text>
        <View style={styles.chips}>
          {POST_DAYS.map((d) => (
            <Chip key={d.offset} label={t(d.label)} selected={form.dayOffset === d.offset} onPress={() => set("dayOffset")(d.offset)} />
          ))}
        </View>
        <View style={styles.pair}>
          <View style={styles.half}>
            <TimeField value={form.startTime} onChange={set("startTime")} suggested={suggestedStart(form.dayOffset)} error={errors.startTime} />
          </View>
          <View style={styles.half}>
            <HoursStepper value={form.hours} onChange={set("hours")} />
          </View>
        </View>
        <HoursQuick value={form.hours} onChange={set("hours")} startTime={form.startTime} error={errors.hours} />
        <TextField label={t("newJob.description")} value={form.description} onChangeText={set("description")} maxLength={2000} multiline error={errors.description} />
        <CancelGigCard link title={job.title} acceptedCount={job.filled_slots} loading={cancel.isPending} onConfirm={(r) => cancel.mutate(r)} />
        {save.isError ? (
          <Card>
            <Text variant="caption" color="coralInk" role="alert">
              {friendlyMessage(save.error)}
            </Text>
          </Card>
        ) : null}
      </Screen>
      <BottomBar>
        <Button title={t("editGig.save")} block loading={save.isPending} disabled={busy} iconAfter={<Check color={colors.onPrimary} size={18} />} onPress={submit} />
      </BottomBar>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  note: { flexDirection: "row", gap: spacing.sm + 2, padding: spacing.sm + 4, borderRadius: radii.card, backgroundColor: colors.amberSoft },
  pair: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm + 4 },
  half: { flexGrow: 1, flexBasis: 140 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
});
