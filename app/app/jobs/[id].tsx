import React, { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Alert, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { friendlyMessage, isApiError, makeIdempotencyKey } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useApplicants, useJob, useMe, useMeta } from "../../src/api/queries";
import { categoryLabel } from "../../src/components/JobTicketCard";
import { LocationBlock } from "../../src/components/LocationBlock";
import { ApplicantCard } from "../../src/components/ApplicantCard";
import { CancelGigCard } from "../../src/components/CancelGigCard";
import { PosterAvatar } from "../../src/components/PosterAvatar";
import { type CancelReason, canAccept, slotsSummary, sortApplicants } from "../../src/lib/applicants";
import { type ApplyBlock, applyPrecheck, applyRefusal, closedJobBlock } from "../../src/lib/applyGate";
import { formatRupeesFromPaise, formatUtcToIst } from "../../src/lib/format";
import { colors, spacing } from "../../src/theme/tokens";
import { Badge, Button, Card, ErrorState, LoadingState, Text, TextField } from "../../src/ui";

const PAY_UNIT: Record<string, string> = {
  hour: "per hour",
  half_day: "per half day",
  day: "per day",
  fixed: "fixed",
};

/** Opens the chat that the server created when the application was accepted. */
async function openChat(router: ReturnType<typeof useRouter>, applicationId: string) {
  try {
    const res = await api.get("/v1/applications/{application_id}/conversation", {
      path: { application_id: applicationId },
    });
    router.push(`/chat/${res.conversation_id}`);
  } catch (err) {
    Alert.alert("Chat", friendlyMessage(err));
  }
}

type JobSlots = { job_id: string; status: string; slots: number; filled_slots: number };

function Applicants({ job }: { job: JobSlots }) {
  const router = useRouter();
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
      Alert.alert("Couldn't update", friendlyMessage(err));
    },
  });

  function confirmDecline(applicationId: string, name: string) {
    Alert.alert(`Decline ${name}?`, "They are told you picked someone else. This can't be undone.", [
      { text: "Keep", style: "cancel" },
      { text: "Decline", style: "destructive", onPress: () => decide.mutate({ applicationId, accept: false }) },
    ]);
  }

  if (applicants.isPending) return <LoadingState label="Loading applicants…" />;
  if (applicants.isError) {
    return <ErrorState message={friendlyMessage(applicants.error)} onRetry={() => void applicants.refetch()} />;
  }
  const acceptAllowed = canAccept(job);
  return (
    <>
      <Text variant="caption" color="inkMuted">
        {slotsSummary(job)}
      </Text>
      {applicants.data.length === 0 ? (
        <Card>
          <Text variant="caption" color="inkMuted">
            No applicants yet. You'll get a notification when someone applies.
          </Text>
        </Card>
      ) : null}
      {sortApplicants(applicants.data).map((a) => (
        <ApplicantCard
          key={a.application_id}
          applicant={a}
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
          onDecline={() => confirmDecline(a.application_id, a.display_name ?? "this applicant")}
          onChat={() => void openChat(router, a.application_id)}
        />
      ))}
    </>
  );
}

/** Why "I'm interested" isn't offered, and the one thing that helps. */
function ApplyBlockCard({ block, onFix }: { block: ApplyBlock; onFix: (fix: ApplyBlock["action"]) => void }) {
  return (
    <Card>
      <Text variant="bodyStrong" role="alert">
        {block.title}
      </Text>
      <Text variant="caption" color="inkMuted">
        {block.message}
      </Text>
      {block.action ? (
        <Button title={block.action.label} variant="secondary" block onPress={() => onFix(block.action)} />
      ) : null}
    </Card>
  );
}

/** Codes after which the job on screen is out of date (slots, status or my application). */
const REFRESH_AFTER = new Set(["SLOTS_FULL", "JOB_NOT_OPEN", "ALREADY_APPLIED", "OWN_JOB"]);

export default function JobDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const job = useJob(id);
  const me = useMe();
  const meta = useMeta();
  // Same key for retries of one tap, so a flaky network can't apply twice.
  const applyKey = useRef(makeIdempotencyKey());
  const [note, setNote] = useState<string | null>(null);
  const [applyNote, setApplyNote] = useState("");
  const [refusal, setRefusal] = useState<ApplyBlock | null>(null);

  const apply = useMutation({
    mutationFn: () =>
      api.post("/v1/jobs/{job_id}/applications", {
        path: { job_id: id! },
        body: { note: applyNote.trim() || null },
        idempotencyKey: applyKey.current,
      }),
    onSuccess: () => {
      setRefusal(null);
      setNote("Application sent. The client has been notified.");
      void queryClient.invalidateQueries({ queryKey: queryKeys.job(id!) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.myApplications });
    },
    onError: (err) => {
      const block = isApiError(err) ? applyRefusal(err.code) : null;
      if (!block) {
        // Network trouble etc.: the button stays and a retry reuses the same key, so if the
        // first request did reach the server it can't create a second application.
        setNote(friendlyMessage(err));
        return;
      }
      // A refusal is a definite answer: a later tap (after KYC, say) is a new attempt.
      applyKey.current = makeIdempotencyKey();
      setNote(null);
      setRefusal(block);
      if (REFRESH_AFTER.has(block.code)) void queryClient.invalidateQueries({ queryKey: queryKeys.job(id!) });
    },
  });

  const withdraw = useMutation({
    mutationFn: (applicationId: string) =>
      api.post("/v1/applications/{application_id}/withdraw", {
        path: { application_id: applicationId },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.job(id!) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.myApplications });
    },
    onError: (err) => Alert.alert("Couldn't withdraw", friendlyMessage(err)),
  });

  const cancel = useMutation({
    mutationFn: (reason: CancelReason) => api.post("/v1/jobs/{job_id}/cancel", { path: { job_id: id! }, body: { reason } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.job(id!) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.applicants(id!) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.myJobs });
    },
    onError: (err) => Alert.alert("Couldn't cancel", friendlyMessage(err)),
  });

  const complete = useMutation({
    mutationFn: () => api.post("/v1/jobs/{job_id}/complete", { path: { job_id: id! } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.job(id!) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.myJobs });
    },
    onError: (err) => Alert.alert("Couldn't mark done", friendlyMessage(err)),
  });

  if (job.isPending) return <LoadingState label="Loading gig…" />;
  if (job.isError) {
    return <ErrorState message={friendlyMessage(job.error)} onRetry={() => void job.refetch()} />;
  }

  const j = job.data;
  const left = j.slots - j.filled_slots;
  const myStatus = j.my_application_status;
  const myAppId = j.my_application_id;
  const isLive = j.status === "open" || j.status === "filled";
  const needsPolice = meta.data?.categories.find((c) => c.code === j.category)?.requires_police_check ?? false;
  // The server's answer wins; then the gig's own state; then my badges (a courtesy check).
  const applyBlock =
    refusal ??
    closedJobBlock(j.status, left) ??
    (me.data
      ? applyPrecheck({ kycStatus: me.data.kyc_status, policeStatus: me.data.police_status }, needsPolice)
      : null);

  function fix(action: ApplyBlock["action"]) {
    if (action?.fix === "kyc") router.push("/(auth)/kyc");
    else if (action?.fix === "feed") router.replace("/(tabs)/feed");
    else {
      setRefusal(null);
      void job.refetch();
    }
  }

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={job.isRefetching}
          onRefresh={() => {
            setRefusal(null); // ask again: a KYC or slot can change meanwhile
            void job.refetch();
            void me.refetch();
          }}
          colors={[colors.teal]}
        />
      }
    >
      <View style={styles.badges}>
        {j.urgency === "urgent" ? <Badge label="Urgent" tone="coral" /> : null}
        {j.urgency === "today" ? <Badge label="Today" tone="amber" /> : null}
        <Badge label={categoryLabel(j.category)} />
        {needsPolice ? <Badge label="Police check needed" tone="amber" /> : null}
        {j.status !== "open" ? <Badge label={j.status} tone="amber" /> : null}
      </View>
      <Text variant="title">{j.title}</Text>
      <Text variant="money">
        {formatRupeesFromPaise(j.pay_paise)} <Text variant="caption" color="inkMuted">{PAY_UNIT[j.pay_unit] ?? j.pay_unit}</Text>
      </Text>
      {j.pay_note ? (
        <Text variant="caption" color="inkMuted">
          {j.pay_note}
        </Text>
      ) : null}

      <Card>
        <Text variant="label" color="inkMuted">
          When
        </Text>
        <Text variant="body">
          {formatUtcToIst(j.starts_at)} – {formatUtcToIst(j.ends_at)}
        </Text>
        <Text variant="caption" color="inkMuted">
          {left} of {j.slots} slots left • {j.interested} interested
        </Text>
      </Card>

      <Card>
        <Text variant="label" color="inkMuted">
          About this gig
        </Text>
        <Text variant="body">{j.description}</Text>
      </Card>

      {!j.is_mine ? (
        <Card>
          <Text variant="label" color="inkMuted">
            Posted by
          </Text>
          <View style={styles.badges}>
            <PosterAvatar userId={j.client_id} name={j.client_name ?? "Client"} size={40} />
            <Text variant="bodyStrong">{j.client_name ?? "Client"}</Text>
            {j.client_verified ? <Badge label="ID verified" tone="teal" /> : null}
            {j.client_rating != null ? <Badge label={`★ ${j.client_rating.toFixed(1)}`} /> : null}
          </View>
        </Card>
      ) : null}

      <LocationBlock
        unlocked={j.address_revealed}
        areaLabel={j.area_label}
        exactAddress={j.address ?? undefined}
        lat={j.lat ?? undefined}
        lng={j.lng ?? undefined}
      />

      {j.is_mine ? (
        <>
          <Text variant="heading">Applicants</Text>
          <Applicants job={j} />
          {j.status === "in_progress" || j.status === "filled" ? (
            <Button title="Mark gig as done" variant="accent" block loading={complete.isPending} onPress={() => complete.mutate()} />
          ) : null}
          {isLive ? (
            <CancelGigCard acceptedCount={j.filled_slots} loading={cancel.isPending} onConfirm={(r) => cancel.mutate(r)} />
          ) : null}
        </>
      ) : !myStatus ? (
        applyBlock ? (
          <ApplyBlockCard block={applyBlock} onFix={fix} />
        ) : (
          <Card>
            <TextField
              label="Note to the client (optional)"
              value={applyNote}
              onChangeText={setApplyNote}
              maxLength={300}
              multiline
              hint="For example: when you can arrive, or similar work you've done."
            />
            <Button
              title="I'm interested"
              variant="accent"
              block
              loading={apply.isPending}
              onPress={() => apply.mutate()}
            />
          </Card>
        )
      ) : (
        <Card>
          <View style={styles.row}>
            <Text variant="bodyStrong">Your application</Text>
            <Badge label={myStatus} tone={myStatus === "pending" ? "amber" : "teal"} />
          </View>
          {myStatus === "accepted" && myAppId ? (
            <Button title="Unlock contact" variant="accent" block onPress={() => router.push(`/unlock/${myAppId}?jobId=${j.job_id}`)} />
          ) : null}
          {(myStatus === "accepted" || myStatus === "unlocked") && myAppId ? (
            <Button title="Open chat" variant="secondary" block onPress={() => void openChat(router, myAppId)} />
          ) : null}
          {(myStatus === "pending" || myStatus === "accepted") && myAppId ? (
            <Button
              title="Withdraw"
              variant="ghost"
              block
              loading={withdraw.isPending}
              onPress={() => withdraw.mutate(myAppId)}
            />
          ) : null}
        </Card>
      )}

      {note ? (
        <Card>
          <Text variant="caption" color="inkMuted">
            {note}
          </Text>
        </Card>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper },
  content: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xl * 2 },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.sm },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, alignItems: "center" },
});
