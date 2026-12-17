import React, { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Alert, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { friendlyMessage, isApiError, makeIdempotencyKey } from "../../src/api/client";
import { api } from "../../src/api/instance";
import {
  queryKeys,
  useApplicants,
  useBoostOptions,
  useJob,
  useMe,
  useMeta,
  usePendingRatings,
  usePoliceCheck,
} from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { RefreshNote } from "../../src/components/RefreshNote";
import { CategoryIcon } from "../../src/components/CategoryIcon";
import { categoryLabel } from "../../src/components/JobTicketCard";
import { LocationBlock } from "../../src/components/LocationBlock";
import { ApplicantCard } from "../../src/components/ApplicantCard";
import { CancelGigCard } from "../../src/components/CancelGigCard";
import { PanoManager } from "../../src/components/PanoManager";
import { PosterAvatar } from "../../src/components/PosterAvatar";
import { type CancelReason, canAccept, slotsSummary, sortApplicants } from "../../src/lib/applicants";
import { type ApplyBlock, applyPrecheck, applyRefusal, closedJobBlock } from "../../src/lib/applyGate";
import { TIER_COPY, activeBoosts, formatUntil } from "../../src/lib/boost";
import { canMarkDone, noShowState } from "../../src/lib/finishGig";
import { effectivePoliceStatus } from "../../src/lib/policeCheck";
import { reportHref } from "../../src/lib/safety";
import { formatRupeesFromPaise, payUnitLabel, formatUtcToIst } from "../../src/lib/format";
import { colors, fonts, radii, shadows, spacing } from "../../src/theme/tokens";
import { Lock } from "../../src/ui/icons";
import { unlockPriceFor } from "../../src/lib/unlock";
import { planIsOn } from "../../src/lib/plan";
import { Badge, Button, Card, ErrorState, LoadingState, OfflineBanner, Text, TextField, TextLink } from "../../src/ui";
import { translate, useT } from "../../src/i18n";
import { applicationStatusInfo } from "../../src/lib/applicants";
import { jobStatusInfo } from "../../src/lib/postJob";

/** Opens the chat that the server created when the application was accepted. */
async function openChat(router: ReturnType<typeof useRouter>, applicationId: string) {
  try {
    const res = await api.get("/v1/applications/{application_id}/conversation", {
      path: { application_id: applicationId },
    });
    router.push(`/chat/${res.conversation_id}`);
  } catch (err) {
    Alert.alert(translate("job.chat"), friendlyMessage(err));
  }
}

type JobSlots = { job_id: string; status: string; slots: number; filled_slots: number; starts_at: string };

/** F5.1: the owner's way to a boost, with the running ones shown as badges. */
function BoostEntry({ jobId, onOpen }: { jobId: string; onOpen: () => void }) {
  const { t } = useT();
  const options = useBoostOptions(jobId);
  const running = activeBoosts(options.data?.options);
  return (
    <Card>
      <View style={styles.boostRow}>
        <Text variant="bodyStrong">{t("job.boostTitle")}</Text>
        {running.map((b) => (
          <Badge key={b.tier} label={t("job.boostUntil", { badge: TIER_COPY[b.tier].badge, until: formatUntil(b.until) })} tone="teal" />
        ))}
      </View>
      <Text variant="caption" color="inkMuted">
        {t("job.boostBody")}
      </Text>
      <Button title={running.length ? t("job.seeBoosts") : t("job.boostThis")} variant="secondary" block onPress={onOpen} />
    </Card>
  );
}

function Applicants({ job }: { job: JobSlots }) {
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

  function confirmNoShow(applicationId: string, name: string) {
    Alert.alert(
      t("job.noShowTitle", { name }),
      t("job.noShowBody"),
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

  if (applicants.isPending) return <LoadingState label={t("job.loadingApplicants")} />;
  if (failedToLoad(applicants)) {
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
            {t("job.noApplicants")}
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
          onDecline={() => confirmDecline(a.application_id, a.display_name ?? t("job.thisApplicant"))}
          onChat={() => void openChat(router, a.application_id)}
          noShow={noShowState(a.status, job.status, job.starts_at, new Date())}
          noShowBusy={noShow.isPending && noShow.variables === a.application_id}
          onNoShow={() => confirmNoShow(a.application_id, a.display_name ?? t("job.thisWorker"))}
          onReport={() => router.push(reportHref(a.freelancer_id, a.display_name, jobId) as never)}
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
  const { t } = useT();
  const queryClient = useQueryClient();
  const job = useJob(id);
  const me = useMe();
  const meta = useMeta();
  const insets = useSafeAreaInsets();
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
      setNote(t("job.applied"));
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
    onError: (err) => Alert.alert(t("apps.withdrawFailed"), friendlyMessage(err)),
  });

  const cancel = useMutation({
    mutationFn: (reason: CancelReason) => api.post("/v1/jobs/{job_id}/cancel", { path: { job_id: id! }, body: { reason } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.job(id!) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.applicants(id!) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.myJobs });
    },
    onError: (err) => Alert.alert(t("job.cancelFailed"), friendlyMessage(err)),
  });

  const complete = useMutation({
    mutationFn: () => api.post("/v1/jobs/{job_id}/complete", { path: { job_id: id! } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.job(id!) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.applicants(id!) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.myJobs });
    },
    onError: (err) => Alert.alert(t("job.doneFailed"), friendlyMessage(err)),
  });

  // Flagged category and not my gig: my police request decides what the apply card says.
  const categoryNeedsPolice =
    meta.data?.categories.find((c) => c.code === job.data?.category)?.requires_police_check ?? false;
  const police = usePoliceCheck(categoryNeedsPolice && job.data?.is_mine === false);

  // After the gig is done: who can I still rate (both sides, 72 h)?
  const done = job.data?.status === "completed";
  const pending = usePendingRatings(id, done);
  const toRate = pending.data?.ratee_ids.length ?? 0;

  function confirmDone() {
    Alert.alert(
      t("job.doneTitle"),
      t("job.doneBody"),
      [
        { text: t("job.notYet"), style: "cancel" },
        { text: t("job.markDone"), onPress: () => complete.mutate() },
      ],
    );
  }

  if (job.isPending) return <LoadingState label={t("job.loading")} />;
  if (failedToLoad(job)) {
    return <ErrorState message={friendlyMessage(job.error)} onRetry={() => void job.refetch()} />;
  }

  const j = job.data;
  const left = j.slots - j.filled_slots;
  const myStatus = j.my_application_status;
  const myAppId = j.my_application_id;
  const isLive = j.status === "open" || j.status === "filled";
  const needsPolice = meta.data?.categories.find((c) => c.code === j.category)?.requires_police_check ?? false;
  const unlockPaise = unlockPriceFor(meta.data?.categories, j.category);
  // The server's answer wins; then the gig's own state; then my badges (a courtesy check).
  const applyBlock =
    refusal ??
    closedJobBlock(j.status, left) ??
    (me.data
      ? applyPrecheck(
          { kycStatus: me.data.kyc_status, policeStatus: effectivePoliceStatus(me.data.police_status, police.data) },
          needsPolice,
        )
      : null);

  // U3: the worker's one main action sits in a bar that never scrolls away (thumb zone).
  const sticky: { title: string; onPress: () => void; loading?: boolean; note?: string } | null = j.is_mine
    ? null
    : !myStatus && !applyBlock
      ? { title: t("job.interested"), onPress: () => apply.mutate(), loading: apply.isPending, note: t("job.addressHidden") }
      : myStatus === "accepted" && myAppId
        ? { title: t("apps.unlockContact"), onPress: () => router.push(`/unlock/${myAppId}?jobId=${j.job_id}`) }
        : null;

  function fix(action: ApplyBlock["action"]) {
    if (action?.fix === "kyc") router.push("/(auth)/kyc");
    else if (action?.fix === "police") router.push("/police-check" as never);
    else if (action?.fix === "feed") router.replace("/(tabs)/feed");
    else {
      setRefusal(null);
      void job.refetch();
    }
  }

  return (
    <View style={styles.screen}>
      <OfflineBanner />
      <ScrollView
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
        <RefreshNote query={job} />
        <View style={styles.badges}>
          <CategoryIcon code={j.category} size="sm" />
          {j.urgency === "urgent" ? <Badge label={t("job.urgent")} tone="coral" /> : null}
          {j.urgency === "today" ? <Badge label={t("job.today")} tone="amber" /> : null}
          <Badge label={categoryLabel(j.category)} />
          {needsPolice ? <Badge label={t("job.policeNeeded")} tone="amber" /> : null}
          {j.status !== "open" ? <Badge label={jobStatusInfo(j.status).label} tone="amber" /> : null}
        </View>
        <Text variant="title">{j.title}</Text>
        {/* U3: pay is the biggest number on the page, as on the ticket. */}
        <View style={styles.pay}>
          <Text variant="moneyLarge">{formatRupeesFromPaise(j.pay_paise)}</Text>
          <Text variant="caption" color="inkMuted">
            {payUnitLabel(j.pay_unit)}
          </Text>
        </View>
        {j.pay_note ? (
          <Text variant="caption" color="inkMuted">
            {j.pay_note}
          </Text>
        ) : null}

        {/* U3: the three facts a worker decides on, side by side. */}
        <View style={styles.facts} accessibilityLabel={t("job.slotsLeft", { left, slots: j.slots, interested: j.interested })}>
          <Fact label={t("job.when")} value={formatUtcToIst(j.starts_at)} sub={t("job.until", { time: formatUtcToIst(j.ends_at) })} />
          <Fact label={t("job.factWhere")} value={j.area_label} />
          <Fact
            label={t("job.factSpots")}
            value={t("job.spotsLeft", { left: Math.max(left, 0), slots: j.slots })}
            sub={t("job.appliedCount", { n: j.interested })}
          />
        </View>

        {!j.is_mine && !myStatus ? <HowItWorks pricePaise={unlockPaise} planOn={planIsOn(meta.data?.plan)} /> : null}

        <Card>
          <Text variant="label" color="inkMuted">
            {t("job.about")}
          </Text>
          <Text variant="body">{j.description}</Text>
        </Card>

        {!j.is_mine ? (
          <Card>
            <Text variant="label" color="inkMuted">
              {t("job.postedBy")}
            </Text>
            <View style={styles.badges}>
              <PosterAvatar userId={j.client_id} name={j.client_name ?? t("chats.client")} size={40} />
              <Text variant="bodyStrong">{j.client_name ?? t("chats.client")}</Text>
              {j.client_verified ? <Badge label={t("job.idVerified")} tone="teal" /> : null}
              {j.client_rating != null ? <Badge label={`★ ${j.client_rating.toFixed(1)}`} /> : null}
            </View>
            <TextLink
              title={t("job.reportBlock")}
              onPress={() => router.push(reportHref(j.client_id, j.client_name, j.job_id) as never)}
            />
          </Card>
        ) : null}

        <LocationBlock
          unlocked={j.address_revealed}
          areaLabel={j.area_label}
          exactAddress={j.address ?? undefined}
          lat={j.lat ?? undefined}
          lng={j.lng ?? undefined}
          hasPano={j.has_pano}
          onOpenPano={() => router.push(`/pano/${j.job_id}`)}
        />

        {done && toRate > 0 ? (
          <Card>
            <Text variant="bodyStrong">{t("job.howDidItGo")}</Text>
            <Text variant="caption" color="inkMuted">
              {j.is_mine ? (toRate === 1 ? t("job.rateWorker") : t("job.rateWorkers", { count: toRate })) : t("job.rateClient")}
            </Text>
            <Button title={t("job.rateGig")} variant="accent" block onPress={() => router.push(`/rate/${j.job_id}`)} />
          </Card>
        ) : null}

        {j.is_mine ? (
          <>
            {isLive || j.status === "in_progress" ? (
              <PanoManager jobId={j.job_id} hasPano={!!j.has_pano} onView={() => router.push(`/pano/${j.job_id}`)} />
            ) : null}
            {isLive && j.status === "open" ? <BoostEntry jobId={j.job_id} onOpen={() => router.push(`/boost/${j.job_id}`)} /> : null}
            <Text variant="heading">{t("job.applicants")}</Text>
            <Applicants job={j} />
            {canMarkDone(j) ? (
              <Button title={t("job.markGigDone")} variant="accent" block loading={complete.isPending} onPress={confirmDone} />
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
                label={t("job.noteLabel")}
                value={applyNote}
                onChangeText={setApplyNote}
                maxLength={300}
                multiline
                hint={t("job.noteHint")}
              />
            </Card>
          )
        ) : (
          <Card>
            <View style={styles.row}>
              <Text variant="bodyStrong">{t("job.yourApplication")}</Text>
              <Badge label={applicationStatusInfo(myStatus).label} tone={myStatus === "pending" ? "amber" : "teal"} />
            </View>
            {(myStatus === "accepted" || myStatus === "unlocked") && myAppId ? (
              <Button title={t("job.openChat")} variant="secondary" block onPress={() => void openChat(router, myAppId)} />
            ) : null}
            {(myStatus === "pending" || myStatus === "accepted") && myAppId ? (
              <Button
                title={t("apps.withdraw")}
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
            <Text variant="caption" color="inkMuted" role="status">
              {note}
            </Text>
          </Card>
        ) : null}
      </ScrollView>
      {sticky ? (
        <View style={[styles.stickyBar, { paddingBottom: Math.max(insets.bottom, spacing.sm) + spacing.sm }]}>
          {sticky.note ? (
            <View style={styles.stickyNote}>
              <Lock color={colors.inkMuted} size={14} />
              <Text variant="caption" color="inkMuted" style={styles.flex}>
                {sticky.note}
              </Text>
            </View>
          ) : null}
          <Button title={sticky.title} variant="accent" block loading={sticky.loading} onPress={sticky.onPress} />
        </View>
      ) : null}
    </View>
  );
}

/** One of the three fact tiles under the title (U3). */
function Fact({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <View style={styles.fact}>
      <Text variant="label" color="inkMuted">
        {label}
      </Text>
      <Text variant="bodyStrong">{value}</Text>
      {sub ? (
        <Text variant="caption" color="inkMuted">
          {sub}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * The four steps, before a worker applies (U3). Step 3 names the real unlock price from
 * /v1/meta, so nobody is surprised by the fee after being accepted.
 */
function HowItWorks({ pricePaise, planOn }: { pricePaise: number | null; planOn: boolean }) {
  const { t } = useT();
  const steps = [
    t("job.how1"),
    t("job.how2"),
    planOn
      ? t("job.how3Plan")
      : pricePaise != null
        ? t("job.how3Price", { price: formatRupeesFromPaise(pricePaise) })
        : t("job.how3"),
    t("job.how4"),
  ];
  return (
    <Card>
      <Text variant="label" color="inkMuted">
        {t("job.howTitle")}
      </Text>
      {steps.map((s, i) => (
        <View key={i} style={styles.step}>
          <View style={styles.stepNo}>
            <Text variant="caption" color="tealInk" style={styles.stepNoText}>
              {String(i + 1)}
            </Text>
          </View>
          <Text variant="body" style={styles.flex}>
            {s}
          </Text>
        </View>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  boostRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.xs },
  screen: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  pay: { flexDirection: "row", alignItems: "baseline", gap: spacing.xs },
  facts: { flexDirection: "row", gap: spacing.sm },
  fact: {
    flex: 1,
    gap: 2,
    padding: spacing.sm + 2,
    backgroundColor: colors.surface,
    borderRadius: radii.button,
    ...shadows.card,
  },
  step: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  stepNo: {
    width: 24,
    height: 24,
    borderRadius: radii.pill,
    backgroundColor: colors.tealSoft,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 1,
  },
  stepNoText: { fontFamily: fonts.sansBold },
  stickyBar: {
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm + 2,
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.card,
    borderTopRightRadius: radii.card,
    ...shadows.card,
  },
  stickyNote: { flexDirection: "row", alignItems: "center", gap: spacing.xs + 2 },
  content: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xl * 2 },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.sm },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, alignItems: "center" },
});
