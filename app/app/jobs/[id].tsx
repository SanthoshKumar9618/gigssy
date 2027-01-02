import React, { useRef, useState } from "react";
import { rememberReturn } from "../../src/lib/idReturn";
import { useCancelGig } from "../../src/lib/useCancelGig";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Alert, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { friendlyMessage, isApiError, makeIdempotencyKey } from "../../src/api/client";
import { api } from "../../src/api/instance";
import {
  queryKeys,
  useBoostOptions,
  useJob,
  useMe,
  usePendingRatings,
  usePlan,
} from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { RefreshNote } from "../../src/components/RefreshNote";
import { AppHeader } from "../../src/components/AppHeader";
import { ApplyReason, ApplySheet } from "../../src/components/ApplySheet";
import { CategoryIcon, categoryStyle } from "../../src/components/CategoryIcon";
import { categoryLabel } from "../../src/components/JobTicketCard";
import { LocationBlock } from "../../src/components/LocationBlock";
import { RoutePreview } from "../../src/components/maps/RoutePreview";
import { CancelGigCard } from "../../src/components/CancelGigCard";
import { MarkDoneSheet } from "../../src/components/MarkDoneSheet";
import { PanoManager } from "../../src/components/PanoManager";
import { SaveButton } from "../../src/components/SaveButton";
import { RoundButton } from "../../src/components/RoundButton";
import { PosterAvatar } from "../../src/components/PosterAvatar";
import { slotsSummary } from "../../src/lib/applicants";
import { type ApplyBlock, applyPrecheck, applyRefusal, closedJobBlock, planBlock } from "../../src/lib/applyGate";
import { TIER_COPY, activeBoosts, formatUntil } from "../../src/lib/boost";
import { canCancelGig, canMarkDone } from "../../src/lib/finishGig";
import { canPostAgain, postAgainHref } from "../../src/lib/drafts";
import { hasGigDay } from "../../src/lib/gigDay";
import { heldUntil, isHeld } from "../../src/lib/invites";
import { trackerView } from "../../src/lib/myApplications";
import { openChat } from "../../src/lib/openChat";
import { mayHaveCase } from "../../src/lib/disputes";
import { shareText } from "../../src/lib/links";
import { personHref, reportHref } from "../../src/lib/safety";
import { gigText } from "../../src/lib/share";
import { usePullRefresh } from "../../src/lib/usePullRefresh";
import { formatRupeesFromPaise, payUnitLabel, formatEnd, formatStart } from "../../src/lib/format";
import { colors, fonts, heroGradient, radii, shadows, spacing } from "../../src/theme/tokens";
import { ArrowRight, ChevronRight, Clock, Lock, MapPin, RotateCcw, Users } from "../../src/ui/icons";
import { Badge, BottomBar, Button, Card, ErrorState, HeroGradient, LoadingState, OfflineBanner, Text, TextLink } from "../../src/ui";
import { useT } from "../../src/i18n";
import { jobStatusInfo } from "../../src/lib/postJob";

/** Someone may still have to travel there. */
const ONGOING = ["open", "filled", "in_progress"];

/** The colour of the "Spots" tile: the lilac pair the event category uses. */
const SPOTS = categoryStyle("event_staff");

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

/** 6.8: only the invited can see this gig yet; or: this client picked you. */
function InviteNote({ title, text }: { title?: string; text: string }) {
  return (
    <Card style={styles.invited}>
      {title ? <Text variant="bodyStrong">{title}</Text> : null}
      <Text variant="caption" color={title ? "ink" : "amberInk"}>
        {text}
      </Text>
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
  const insets = useSafeAreaInsets();
  // Same key for retries of one tap, so a flaky network can't apply twice.
  const applyKey = useRef(makeIdempotencyKey());
  const [note, setNote] = useState<string | null>(null);
  const [applyNote, setApplyNote] = useState("");
  const [refusal, setRefusal] = useState<ApplyBlock | null>(null);
  const [finishing, setFinishing] = useState(false); // the "Mark as done" sheet is open
  const [applying, setApplying] = useState(false); // the apply sheet is open
  const [sendError, setSendError] = useState<string | null>(null);

  const apply = useMutation({
    mutationFn: () =>
      api.post("/v1/jobs/{job_id}/applications", {
        path: { job_id: id! },
        body: { note: applyNote.trim() || null },
        idempotencyKey: applyKey.current,
      }),
    onMutate: () => setSendError(null),
    onSuccess: () => {
      setRefusal(null);
      setApplying(false);
      setNote(t("job.applied"));
      void queryClient.invalidateQueries({ queryKey: queryKeys.job(id!) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.myApplications });
    },
    onError: (err) => {
      const block = isApiError(err) ? applyRefusal(err.code) : null;
      if (!block) {
        // Network trouble etc.: the button stays and a retry reuses the same key, so if the
        // first request did reach the server it can't create a second application.
        setSendError(friendlyMessage(err));
        return;
      }
      // A refusal is a definite answer: a later tap (after KYC, say) is a new attempt.
      applyKey.current = makeIdempotencyKey();
      setNote(null);
      setRefusal(block);
      if (block.code === "PLAN_REQUIRED") void queryClient.invalidateQueries({ queryKey: queryKeys.plan });
      if (REFRESH_AFTER.has(block.code)) void queryClient.invalidateQueries({ queryKey: queryKeys.job(id!) });
    },
  });

  const withdraw = useMutation({
    mutationFn: (applicationId: string) =>
      api.post("/v1/applications/{application_id}/withdraw", {
        path: { application_id: applicationId },
      }),
    onSuccess: () => {
      setNote(null); // "Application sent" is no longer true
      void queryClient.invalidateQueries({ queryKey: queryKeys.job(id!) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.myApplications });
    },
    onError: (err) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.job(id!) }); // the client may have decided meanwhile
      Alert.alert(t("apps.withdrawFailed"), friendlyMessage(err));
    },
  });

  /** Can't be undone (no second application), so it asks first, as the applications page does. */
  function confirmWithdraw(applicationId: string, title: string) {
    Alert.alert(t("apps.withdrawTitle", { title }), t("apps.withdrawBody"), [
      { text: t("apps.stay"), style: "cancel" },
      { text: t("apps.withdraw"), style: "destructive", onPress: () => withdraw.mutate(applicationId) },
    ]);
  }

  // Everything on the page: job(id) is also the start of the applicants, ratings and boost keys.
  const pull = usePullRefresh(() => {
    setRefusal(null); // ask again: a KYC or slot can change meanwhile
    return Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.job(id!) }),
      me.refetch(),
    ]);
  }, job.isRefetching);

  const cancel = useCancelGig(id);

  const plan = usePlan(job.data?.is_mine === false);

  // After the gig is done: who can I still rate (both sides, 72 h)?
  const done = job.data?.status === "completed";
  const pending = usePendingRatings(id, done);
  const toRate = pending.data?.ratee_ids.length ?? 0;

  // Opened from a notification with nothing underneath: the jobs list is the way out.
  const goBack = () => (router.canGoBack() ? router.back() : router.replace("/(tabs)/feed"));

  // The page draws its own top, so also while there is no gig to show.
  if (job.isPending || failedToLoad(job)) {
    return (
      <View style={styles.screen}>
        <AppHeader title={t("hdr.job")} onBack={goBack} />
        {job.isPending ? (
          <LoadingState label={t("job.loading")} />
        ) : (
          <ErrorState message={friendlyMessage(job.error)} onRetry={() => void job.refetch()} />
        )}
      </View>
    );
  }

  const j = job.data;
  const left = j.slots - j.filled_slots;
  const myStatus = j.my_application_status;
  const myAppId = j.my_application_id;
  // What my application means now, with the gig's own state: no unlock or withdraw once it is off.
  const mine = myStatus ? trackerView({ status: myStatus, job_status: j.status }) : null;
  const isLive = j.status === "open" || j.status === "filled";
  const held = j.status === "open" && isHeld(j.public_from) ? heldUntil(j.public_from) : null;
  // The server's answer wins; then the gig's own state; then my badges and my plan (a courtesy check).
  const applyBlock =
    refusal ??
    closedJobBlock(j.status, left) ??
    (me.data ? applyPrecheck(me.data.kyc_status) : null) ??
    planBlock(plan.data);

  // Shown under the button only where the unlock is really what opens the address.
  const whyNoAddress = !j.address && (j.address_hidden_because ?? "unlock") === "unlock" ? t("job.addressHidden") : undefined;

  function openSheet() {
    setNote(null);
    setSendError(null);
    setApplying(true);
  }

  // U3: the worker's one main action sits in a bar that never scrolls away (thumb zone).
  const sticky: { title: string; onPress: () => void; note?: string } | null = j.is_mine
    ? null
    : !myStatus && !applyBlock
      ? { title: t("job.interested"), onPress: openSheet, note: whyNoAddress }
      : !myStatus && applyBlock?.action && !applying
        ? { title: applyBlock.action.label, onPress: () => fix(applyBlock.action) }
      : mine?.canUnlock && myAppId
        ? { title: t("apps.unlockContact"), onPress: () => router.push(`/unlock/${myAppId}?jobId=${j.job_id}`) }
        : null;

  function verifyId() {
    void rememberReturn(`/jobs/${j.job_id}`); // the ID page brings the person back here
    router.push("/(auth)/kyc");
  }

  function fix(action: ApplyBlock["action"]) {
    setApplying(false);
    if (action?.fix === "kyc") verifyId();
    else if (action?.fix === "plan") {
      setRefusal(null); // back here after paying: the plan itself says whether applying is open
      router.push(`/plan?jobId=${j.job_id}` as never);
    } else if (action?.fix === "feed") router.replace("/(tabs)/feed");
    else {
      setRefusal(null);
      void job.refetch();
    }
  }

  return (
    <View style={styles.screen}>
      {/* Stays while the page scrolls: the way back, and the way to report. */}
      <View style={[styles.top, { paddingTop: insets.top + spacing.sm }]}>
        <RoundButton onPress={goBack} />
        <View style={styles.topRight}>
          {!j.is_mine ? (
            <TextLink
              title={t("job.reportBlock")}
              color="inkMuted"
              onPress={() => router.push(reportHref(j.client_id, j.client_name, j.job_id) as never)}
            />
          ) : null}
          {/* Only a gig others can find: open, not hidden by staff, not held for the invited. */}
          {j.status === "open" && !j.hidden && !held ? <RoundButton kind="share" onPress={() => shareText(gigText(j))} /> : null}
          {/* A closed gig can only be taken out of the saved list. */}
          {!j.is_mine && (j.saved || j.status === "open") ? <SaveButton jobId={j.job_id} saved={j.saved ?? false} /> : null}
        </View>
      </View>
      <OfflineBanner />
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        refreshControl={
          <RefreshControl
            {...pull}
            colors={[colors.teal]}
          />
        }
      >
        <HeroGradient straight style={styles.hero}>
          <View style={styles.heroTop}>
            <CategoryIcon code={j.category} size="xl" />
            <View style={[styles.badges, styles.flex]}>
              {j.urgency === "urgent" ? <Badge label={t("job.urgent")} tone="coral" /> : null}
              {j.urgency === "today" ? <Badge label={t("job.today")} tone="amber" /> : null}
              <CategoryPill code={j.category} />
              {j.status !== "open" ? <Badge label={jobStatusInfo(j.status, j.starts_at).label} tone="amber" /> : null}
            </View>
          </View>
          <Text variant="title" style={styles.title}>
            {j.title}
          </Text>
          <View style={styles.pay}>
            <Text variant="moneyLarge" style={styles.payAmount}>
              {formatRupeesFromPaise(j.pay_paise)}
            </Text>
            <Text variant="caption" color="inkMuted">
              {j.is_mine ? payUnitLabel(j.pay_unit) : `${payUnitLabel(j.pay_unit)} · ${t("job.paidByClient")}`}
            </Text>
          </View>
          {j.pay_note ? (
            <Text variant="caption" color="inkMuted">
              {j.pay_note}
            </Text>
          ) : null}
        </HeroGradient>

        <View style={styles.body}>
          <RefreshNote query={job} />
          {j.is_mine && j.hidden && ONGOING.includes(j.status) ? <InviteNote text={t("job.hiddenByStaff")} /> : null}
          {j.is_mine && held ? <InviteNote text={t("inv.heldUntil", { time: held })} /> : null}
          {!j.is_mine && j.invited && !myStatus && j.status === "open" ? (
            <InviteNote title={t("inv.youAre")} text={held ? t("inv.youUntil", { time: held }) : t("inv.youPublic")} />
          ) : null}
          {/* U3: the three facts a worker decides on, side by side. */}
          <View style={styles.facts} accessibilityLabel={t("job.slotsLeft", { left, slots: j.slots, interested: j.interested })}>
            <Fact
              icon={<Clock color={colors.amberInk} size={16} />}
              tint={colors.amberSoft}
              label={t("job.when")}
              value={formatStart(j.starts_at)}
              sub={t("job.until", { time: formatEnd(j.starts_at, j.ends_at) })}
            />
            <Fact
              icon={<MapPin color={colors.tealInk} size={16} />}
              tint={colors.tealSoft}
              label={t("job.factWhere")}
              value={j.area_label}
            />
            <Fact
              icon={<Users color={SPOTS.fg} size={16} />}
              tint={SPOTS.bg}
              label={t("job.factSpots")}
              value={t("job.spotsLeft", { left: Math.max(left, 0), slots: j.slots })}
              sub={t("job.appliedCount", { n: j.interested })}
            />
          </View>

          {!j.is_mine && !myStatus ? (
            <HowItWorks addressOpen={!whyNoAddress} />
          ) : null}

          <Card>
            <Text variant="label" color="inkMuted">
              {t("job.about")}
            </Text>
            <Text variant="body">{j.description}</Text>
          </Card>

          {!j.is_mine ? (
            <Card
              style={styles.client}
              onPress={() => router.push(personHref(j.client_id, j.job_id) as never)}
              accessibilityLabel={`${t("person.open", { name: j.client_name ?? t("chats.client") })}${j.client_verified ? `, ${t("job.idVerified")}` : ""}`}
            >
              <PosterAvatar userId={j.client_id} name={j.client_name ?? t("chats.client")} size={44} />
              <View style={styles.flex}>
                <Text variant="bodyStrong" style={styles.strong}>
                  {j.client_name ?? t("chats.client")}
                </Text>
                <Text variant="caption" color="inkMuted">
                  {j.client_rating != null ? `${t("job.postedBy")} · ★ ${j.client_rating.toFixed(1)}` : t("job.postedBy")}
                </Text>
              </View>
              {j.client_verified ? <Badge label={t("job.idVerified")} tone="teal" /> : null}
              <ChevronRight color={colors.inkMuted} size={18} />
            </Card>
          ) : null}

          <LocationBlock
            unlocked={j.address_revealed}
            areaLabel={j.area_label}
            exactAddress={j.address ?? undefined}
            hiddenBecause={j.address_hidden_because}
            onVerifyId={verifyId}
            route={
              !j.is_mine && ONGOING.includes(j.status) && j.lat != null && j.lng != null ? (
                <RoutePreview jobId={j.job_id} to={{ lat: j.lat, lng: j.lng }} />
              ) : undefined
            }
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
              <Card>
                <View style={styles.row}>
                  <Text variant="heading">{t("job.applicants")}</Text>
                  <Text variant="caption" color="inkMuted">
                    {t("job.appliedCount", { n: j.interested })}
                  </Text>
                </View>
                <Text variant="caption" color="inkMuted">
                  {j.interested > 0 ? slotsSummary(j) : t("job.noApplicants")}
                </Text>
                {j.interested > 0 ? (
                  // The page's main action until someone is on the gig; then that is "done".
                  <Button
                    title={t("home.review")}
                    variant={canMarkDone(j) ? "secondary" : "accent"}
                    block
                    onPress={() => router.push(`/applicants/${j.job_id}` as never)}
                  />
                ) : null}
              </Card>
              {isLive || j.status === "in_progress" ? (
                <PanoManager jobId={j.job_id} hasPano={!!j.has_pano} onView={() => router.push(`/pano/${j.job_id}`)} />
              ) : null}
              {j.status === "open" && !held && !j.hidden ? <BoostEntry jobId={j.job_id} onOpen={() => router.push(`/boost/${j.job_id}`)} /> : null}
              {canMarkDone(j) ? (
                <>
                  <Button title={t("job.markGigDone")} variant="accent" block onPress={() => setFinishing(true)} />
                  <Text variant="caption" color="inkMuted">
                    {t("job.autoDone")}
                  </Text>
                </>
              ) : null}
              {canPostAgain(j) ? (
                <Button
                  title={t("posts.again")}
                  variant={toRate > 0 ? "secondary" : "accent"}
                  block
                  icon={<RotateCcw color={toRate > 0 ? colors.ink : colors.onPrimary} size={18} />}
                  onPress={() => router.push(postAgainHref(j.job_id) as never)}
                />
              ) : null}
              {j.can_edit ? (
                <Button title={t("hdr.editGig")} variant="secondary" block onPress={() => router.push(`/jobs/edit/${j.job_id}` as never)} />
              ) : null}
              {canCancelGig(j) ? (
                <CancelGigCard title={j.title} acceptedCount={j.filled_slots} loading={cancel.isPending} onConfirm={(r) => cancel.mutate(r)} />
              ) : null}
            </>
          ) : !myStatus ? (
            // While the sheet is open it says this itself.
            applyBlock && !applying ? (
              <Card>
                <ApplyReason block={applyBlock} />
              </Card>
            ) : null
          ) : (
            <Card>
              <View style={styles.row}>
                <Text variant="bodyStrong">{t("job.yourApplication")}</Text>
                {mine ? <Badge label={mine.label} tone={mine.tone} /> : null}
              </View>
              {mine?.hint && !mine.active ? (
                <Text variant="caption" color="inkMuted">
                  {mine.hint}
                </Text>
              ) : null}
              {hasGigDay(j) ? (
                <Button title={t("gigday.open")} variant="accent" block onPress={() => router.push(`/gig-day/${j.job_id}` as never)} />
              ) : null}
              {(myStatus === "accepted" || myStatus === "unlocked") && myAppId ? (
                <Button title={t("job.openChat")} variant="secondary" block onPress={() => void openChat(router, myAppId)} />
              ) : null}
              {mine?.canWithdraw && myAppId ? (
                <Button
                  title={t("apps.withdraw")}
                  variant="ghost"
                  block
                  loading={withdraw.isPending}
                  onPress={() => confirmWithdraw(myAppId, j.title)}
                />
              ) : null}
            </Card>
          )}

          {(j.is_mine ? j.filled_slots > 0 || !isLive : mayHaveCase(myStatus)) ? (
            <TextLink
              title={t("job.problem")}
              color="inkMuted"
              onPress={() => router.push(`/help/new?jobId=${j.job_id}` as never)}
            />
          ) : null}
        </View>
      </ScrollView>
      {sticky || note ? (
        <BottomBar>
          {/* What just happened, where it is seen without scrolling. */}
          {note ? (
            <Text variant="bodyStrong" color="tealInk" role="status" accessibilityLiveRegion="polite">
              {note}
            </Text>
          ) : null}
          {sticky?.note ? (
            <View style={styles.stickyNote}>
              <Lock color={colors.teal} size={14} />
              <Text variant="caption" color="inkMuted" style={styles.flex}>
                {sticky.note}
              </Text>
            </View>
          ) : null}
          {sticky ? (
            <Button
              title={sticky.title}
              variant="accent"
              block
              iconAfter={<ArrowRight color={colors.onPrimary} size={18} />}
              onPress={sticky.onPress}
            />
          ) : null}
        </BottomBar>
      ) : null}
      {j.is_mine ? <MarkDoneSheet job={j} visible={finishing} onClose={() => setFinishing(false)} /> : null}
      {!j.is_mine ? (
        <ApplySheet
          visible={applying}
          onClose={() => setApplying(false)}
          job={j}
          note={applyNote}
          onNote={setApplyNote}
          sending={apply.isPending}
          onSend={() => apply.mutate()}
          error={sendError}
          refusal={refusal}
          onFix={fix}
        />
      ) : null}
    </View>
  );
}

/** The category's name in its own colours, next to its icon. */
function CategoryPill({ code }: { code: string }) {
  const { bg, fg } = categoryStyle(code);
  return (
    <View style={[styles.pill, { backgroundColor: bg }]}>
      <Text variant="label" style={[styles.pillText, { color: fg }]}>
        {categoryLabel(code)}
      </Text>
    </View>
  );
}

/** One of the three fact tiles under the title (U3). */
function Fact({ icon, tint, label, value, sub }: { icon: React.ReactNode; tint: string; label: string; value: string; sub?: string }) {
  return (
    <View style={styles.fact}>
      <View style={[styles.factIcon, { backgroundColor: tint }]}>{icon}</View>
      <Text variant="caption" color="inkMuted" style={styles.factLabel}>
        {label}
      </Text>
      <Text variant="bodyStrong" style={styles.factValue}>
        {value}
      </Text>
      {sub ? (
        <Text variant="caption" color="inkMuted">
          {sub}
        </Text>
      ) : null}
    </View>
  );
}

/** The four steps, before a worker applies (U3). Step 3 says the contact costs nothing, and
 * doesn't offer an address this worker can already see (M6a). */
function HowItWorks({ addressOpen }: { addressOpen: boolean }) {
  const { t } = useT();
  const steps = [t("job.how1"), t("job.how2"), t(addressOpen ? "job.how3Open" : "job.how3"), t("job.how4")];
  return (
    <Card>
      <Text variant="label" color="inkMuted">
        {t("job.howTitle")}
      </Text>
      {steps.map((s, i) => (
        <View key={i} style={styles.step}>
          {/* The first step is the one to take now. */}
          <View style={[styles.stepNo, i === 0 && styles.stepNow]}>
            <Text variant="caption" color={i === 0 ? "onPrimary" : "inkMuted"} style={styles.stepNoText}>
              {String(i + 1)}
            </Text>
          </View>
          <Text variant={i === 0 ? "bodyStrong" : "body"} style={[styles.flex, styles.stepText]}>
            {s}
          </Text>
        </View>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  invited: { backgroundColor: colors.amberSoft },
  boostRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.xs },
  screen: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  strong: { fontFamily: fonts.sansBold },
  // The hero's first colour, so the bar and the panel under it are one surface.
  top: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
    backgroundColor: heroGradient[0].color,
  },
  topRight: { flexDirection: "row", alignItems: "center", gap: spacing.sm + 4, flexShrink: 1 },
  hero: {
    gap: spacing.sm + 4,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
    paddingBottom: spacing.lg,
    borderBottomLeftRadius: 32,
    borderBottomRightRadius: 32,
  },
  heroTop: { flexDirection: "row", alignItems: "center", gap: spacing.sm + 4 },
  title: { fontSize: 26, lineHeight: 32 },
  pay: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: 6 },
  payAmount: { fontSize: 30, lineHeight: 36 },
  pill: { paddingHorizontal: spacing.sm + 1, paddingVertical: spacing.xs, borderRadius: radii.pill },
  pillText: { fontFamily: fonts.sansBold, fontSize: 11, letterSpacing: 0.4 },
  client: { flexDirection: "row", alignItems: "center", gap: spacing.sm + 4 },
  facts: { flexDirection: "row", gap: spacing.sm },
  fact: {
    flex: 1,
    gap: spacing.xs,
    padding: spacing.sm + 4,
    backgroundColor: colors.surface,
    borderRadius: radii.button,
    ...shadows.card,
  },
  factIcon: { width: 32, height: 32, borderRadius: 10, alignItems: "center", justifyContent: "center", marginBottom: 2 },
  factLabel: { fontSize: 12, lineHeight: 16 },
  factValue: { fontFamily: fonts.sansBold, fontSize: 14, lineHeight: 18 },
  step: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  stepNo: {
    width: 26,
    height: 26,
    borderRadius: radii.pill,
    backgroundColor: colors.neutralSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  stepNow: { backgroundColor: colors.amber },
  stepText: { paddingTop: 2 },
  stepNoText: { fontFamily: fonts.sansBold },
  stickyNote: { flexDirection: "row", alignItems: "center", gap: spacing.xs + 2 },
  content: { paddingBottom: spacing.xl * 2 },
  body: { padding: spacing.md, gap: spacing.sm + 4 },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.sm },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, alignItems: "center" },
});
