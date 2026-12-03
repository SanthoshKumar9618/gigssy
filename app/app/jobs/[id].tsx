import React, { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Alert, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { friendlyMessage, isApiError, makeIdempotencyKey } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useApplicants, useJob } from "../../src/api/queries";
import { categoryLabel } from "../../src/components/JobTicketCard";
import { LocationBlock } from "../../src/components/LocationBlock";
import { formatRupeesFromPaise, formatUtcToIst } from "../../src/lib/format";
import { colors, spacing } from "../../src/theme/tokens";
import { Badge, Button, Card, ErrorState, LoadingState, Text } from "../../src/ui";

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

function Applicants({ jobId }: { jobId: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const applicants = useApplicants(jobId, true);
  const decide = useMutation({
    mutationFn: ({ applicationId, accept }: { applicationId: string; accept: boolean }) =>
      accept
        ? api.post("/v1/applications/{application_id}/accept", {
            path: { application_id: applicationId },
          })
        : api.post("/v1/applications/{application_id}/decline", {
            path: { application_id: applicationId },
          }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.applicants(jobId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.job(jobId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.myJobs });
    },
    onError: (err) => Alert.alert("Couldn't update", friendlyMessage(err)),
  });

  if (applicants.isPending) return <LoadingState label="Loading applicants…" />;
  if (applicants.isError) {
    return <ErrorState message={friendlyMessage(applicants.error)} onRetry={() => void applicants.refetch()} />;
  }
  if (applicants.data.length === 0) {
    return (
      <Card>
        <Text variant="caption" color="inkMuted">
          No applicants yet. You'll get a notification when someone applies.
        </Text>
      </Card>
    );
  }
  return (
    <>
      {applicants.data.map((a) => (
        <Card key={a.application_id}>
          <View style={styles.row}>
            <Text variant="bodyStrong">{a.display_name ?? "Applicant"}</Text>
            <Badge label={a.status} tone={a.status === "pending" ? "amber" : "teal"} />
          </View>
          <View style={styles.badges}>
            {a.id_verified ? <Badge label="ID verified" tone="teal" /> : null}
            {a.police_cleared ? <Badge label="Police verified" tone="teal" /> : null}
            {a.rating_avg != null ? <Badge label={`★ ${a.rating_avg.toFixed(1)}`} /> : null}
            <Badge label={`${a.jobs_done} gigs done`} />
          </View>
          {a.note ? (
            <Text variant="caption" color="inkMuted">
              “{a.note}”
            </Text>
          ) : null}
          {a.status === "pending" ? (
            <View style={styles.row}>
              <Button
                title="Accept"
                variant="accent"
                loading={decide.isPending && decide.variables?.applicationId === a.application_id}
                onPress={() => decide.mutate({ applicationId: a.application_id, accept: true })}
              />
              <Button
                title="Decline"
                variant="ghost"
                disabled={decide.isPending}
                onPress={() => decide.mutate({ applicationId: a.application_id, accept: false })}
              />
            </View>
          ) : a.status === "accepted" || a.status === "unlocked" ? (
            <Button
              title="Open chat"
              variant="secondary"
              onPress={() => void openChat(router, a.application_id)}
            />
          ) : null}
        </Card>
      ))}
    </>
  );
}

export default function JobDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const job = useJob(id);
  // Same key for retries of one tap, so a flaky network can't apply twice.
  const applyKey = useRef(makeIdempotencyKey());
  const [note, setNote] = useState<string | null>(null);

  const apply = useMutation({
    mutationFn: () =>
      api.post("/v1/jobs/{job_id}/applications", {
        path: { job_id: id! },
        body: {},
        idempotencyKey: applyKey.current,
      }),
    onSuccess: () => {
      setNote("Application sent. The client has been notified.");
      void queryClient.invalidateQueries({ queryKey: queryKeys.job(id!) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.myApplications });
    },
    onError: (err) => {
      if (isApiError(err, "KYC_REQUIRED")) {
        router.push("/(auth)/kyc");
        return;
      }
      setNote(friendlyMessage(err));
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
    mutationFn: () => api.post("/v1/jobs/{job_id}/cancel", { path: { job_id: id! }, body: {} }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.job(id!) });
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

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl refreshing={job.isRefetching} onRefresh={() => void job.refetch()} colors={[colors.teal]} />
      }
    >
      <View style={styles.badges}>
        {j.urgency === "urgent" ? <Badge label="Urgent" tone="coral" /> : null}
        {j.urgency === "today" ? <Badge label="Today" tone="amber" /> : null}
        <Badge label={categoryLabel(j.category)} />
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
          <Applicants jobId={j.job_id} />
          {j.status === "in_progress" || j.status === "filled" ? (
            <Button title="Mark gig as done" variant="accent" block loading={complete.isPending} onPress={() => complete.mutate()} />
          ) : null}
          {isLive ? (
            <Button
              title="Cancel this gig"
              variant="danger"
              block
              loading={cancel.isPending}
              onPress={() =>
                Alert.alert("Cancel this gig?", "Applicants are told it's cancelled. Paid unlocks are refunded.", [
                  { text: "Keep it", style: "cancel" },
                  { text: "Cancel gig", style: "destructive", onPress: () => cancel.mutate() },
                ])
              }
            />
          ) : null}
        </>
      ) : !myStatus ? (
        isLive && left > 0 ? (
          <Button title="I'm interested" variant="accent" block loading={apply.isPending} onPress={() => apply.mutate()} />
        ) : (
          <Card>
            <Text variant="caption" color="inkMuted">
              This gig isn't taking applications any more.
            </Text>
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
