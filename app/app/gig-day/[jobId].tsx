import React, { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Alert, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useJob, usePendingRatings, useRoute } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import type { Schemas } from "../../src/api/types";
import { AppHeader } from "../../src/components/AppHeader";
import { CategoryIcon } from "../../src/components/CategoryIcon";
import { RefreshNote } from "../../src/components/RefreshNote";
import { useT } from "../../src/i18n";
import { formatRupeesFromPaise, formatStart, payUnitLabel } from "../../src/lib/format";
import { arrival, type DayStep, gigDaySteps, startsLabel } from "../../src/lib/gigDay";
import { openLink } from "../../src/lib/links";
import { type Coords, positionIfAllowed } from "../../src/lib/location";
import { directionsUrl } from "../../src/lib/maps";
import { trackerView } from "../../src/lib/myApplications";
import { openChat } from "../../src/lib/openChat";
import { reportHref } from "../../src/lib/safety";
import { istDateKey } from "../../src/lib/time";
import { usePullRefresh } from "../../src/lib/usePullRefresh";
import { colors, fonts, spacing, touch } from "../../src/theme/tokens";
import { Badge, BottomBar, Button, Card, ErrorState, LoadingState, OfflineBanner, Text, TextLink, TicketDivider } from "../../src/ui";
import { Check, Clock, Lock, MapIcon, MapPin, MessageCircle } from "../../src/ui/icons";

type Job = Schemas["JobDetailOut"];

/** The worker's page for the day of the gig (redesign 6.7): where, what is next, "I've arrived". */
export default function GigDayScreen() {
  const { jobId } = useLocalSearchParams<{ jobId: string }>();
  const router = useRouter();
  const { t } = useT();
  const queryClient = useQueryClient();
  const now = useClock();
  const job = useJob(jobId);
  const j = job.data;
  const done = j?.my_application_status === "completed";
  const toRate = usePendingRatings(jobId, done).data?.ratee_ids.length;
  const pull = usePullRefresh(() => queryClient.invalidateQueries({ queryKey: queryKeys.job(jobId!) }), job.isRefetching);
  const goBack = () => (router.canGoBack() ? router.back() : router.replace("/applications"));

  const arrive = useMutation({
    mutationFn: (applicationId: string) =>
      api.put("/v1/applications/{application_id}/arrived", { path: { application_id: applicationId } }),
    onError: (err) => Alert.alert(t("gigday.failed"), friendlyMessage(err)),
    // Also after a refusal: the gig may be over or cancelled meanwhile.
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.job(jobId!) }),
  });

  if (job.isPending || failedToLoad(job) || !j) {
    return (
      <View style={styles.page}>
        <AppHeader title={t("gigday.title")} onBack={goBack} />
        {job.isPending ? (
          <LoadingState label={t("job.loading")} />
        ) : (
          <ErrorState message={friendlyMessage(job.error)} onRetry={() => void job.refetch()} retrying={job.isFetching} />
        )}
      </View>
    );
  }

  const client = j.client_name ?? t("chats.client");
  const appId = j.my_application_id;
  const status = j.my_application_status;
  const mine = status ? trackerView({ status, job_status: j.status }) : null;
  // Accepted, unlocked or finished. Anything else (withdrawn, cancelled, no-show) has no day to show.
  const onGig = !!appId && !!mine && (mine.canUnlock || (status === "unlocked" && mine.active) || done);
  const there = arrival(j, now);
  const today = istDateKey(0, new Date(j.starts_at)) === istDateKey(0, now);

  function confirmArrived() {
    Alert.alert(t("gigday.askTitle"), t("gigday.askBody", { name: client }), [
      { text: t("job.notYet"), style: "cancel" },
      { text: t("gigday.arrive"), onPress: () => arrive.mutate(appId!) },
    ]);
  }

  return (
    <View style={styles.page}>
      <AppHeader
        title={t(today ? "gigday.today" : "gigday.title")}
        onBack={goBack}
        right={onGig ? <Badge label={startsLabel(j, now)} tone={done ? "teal" : "amber"} /> : undefined}
      />
      <OfflineBanner />
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl {...pull} colors={[colors.teal]} />}>
        <RefreshNote query={job} />
        <Card>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push(`/jobs/${j.job_id}`)}
            style={({ pressed }) => [styles.row, pressed && styles.pressed]}
          >
            <CategoryIcon code={j.category} size="lg" />
            <View style={styles.flex}>
              <Text variant="bodyStrong" style={styles.strong}>
                {j.title}
              </Text>
              <Text variant="caption" color="inkMuted">
                {`${t("chats.client")}: ${client} · ${formatRupeesFromPaise(j.pay_paise)} ${payUnitLabel(j.pay_unit)}`}
              </Text>
            </View>
          </Pressable>
          {onGig && !done ? (
            <>
              <TicketDivider bleed={spacing.md} />
              <Place job={j} />
              {j.address_revealed && j.has_pano ? (
                <TextLink title={t("loc.pano")} onPress={() => router.push(`/pano/${j.job_id}`)} />
              ) : null}
            </>
          ) : null}
        </Card>

        {onGig ? (
          <Card>
            <Text variant="label" color="inkMuted" role="heading">
              {t("gigday.progress")}
            </Text>
            {gigDaySteps(j, toRate, now).map((s) => (
              <Step key={s.key} step={s} />
            ))}
          </Card>
        ) : (
          <Card>
            {mine ? <Badge label={mine.label} tone={mine.tone} /> : null}
            <Text variant="body">{mine?.hint ?? t("gigday.notOn")}</Text>
            <Button title={t("gigday.openGig")} variant="secondary" block onPress={() => router.replace(`/jobs/${j.job_id}`)} />
          </Card>
        )}

        {onGig && !done ? (
          <>
            <View style={styles.pair}>
              <Button
                title={t("gigday.message")}
                variant="secondary"
                grow
                icon={<MessageCircle color={colors.ink} size={18} />}
                onPress={() => void openChat(router, appId)}
              />
              {status === "unlocked" && there.kind !== "told" ? (
                <Button
                  title={t("gigday.late")}
                  variant="secondary"
                  grow
                  icon={<Clock color={colors.ink} size={18} />}
                  onPress={() => void openChat(router, appId, "late")}
                />
              ) : null}
            </View>
            <View style={styles.center}>
              <TextLink
                title={t("gigday.unsafe")}
                color="coralInk"
                onPress={() => router.push(reportHref(j.client_id, j.client_name, j.job_id) as never)}
              />
            </View>
          </>
        ) : null}
      </ScrollView>
      {onGig ? (
        <Bottom>
          {mine.canUnlock ? (
            <Button title={t("apps.unlockContact")} variant="accent" block onPress={() => router.push(`/unlock/${appId}?jobId=${j.job_id}`)} />
          ) : there.kind === "open" ? (
            <>
              <View style={styles.privacy}>
                <Lock color={colors.teal} size={14} />
                <Text variant="caption" color="inkMuted" style={styles.flex}>
                  {t("gigday.private")}
                </Text>
              </View>
              <Button
                title={t("gigday.arrive")}
                variant="accent"
                block
                loading={arrive.isPending}
                iconAfter={<MapPin color={colors.onPrimary} size={18} />}
                onPress={confirmArrived}
              />
            </>
          ) : there.kind === "early" ? (
            <Text variant="caption" color="inkMuted">
              {t("gigday.from", { when: formatStart(there.from.toISOString(), now) })}
            </Text>
          ) : there.kind === "told" ? (
            <Text variant="bodyStrong" color="tealInk" role="status" accessibilityLiveRegion="polite">
              {t("gigday.told", { name: client })}
            </Text>
          ) : done && toRate ? (
            <Button title={t("job.rateGig")} variant="accent" block onPress={() => router.push(`/rate/${j.job_id}`)} />
          ) : null}
        </Bottom>
      ) : null}
    </View>
  );
}

/** No bar when there is nothing to say (a finished gig that is already rated). */
function Bottom({ children }: { children: React.ReactNode }) {
  return children ? <BottomBar>{children}</BottomBar> : null;
}

/** The time now, moved on every half minute, so "Starts in 40 min" stays true. */
function useClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** The address, how far it is (only if location is already allowed) and the way to the maps app. */
function Place({ job: j }: { job: Job }) {
  const { t } = useT();
  const [from, setFrom] = useState<Coords | null>(null);
  const pin = j.lat != null && j.lng != null ? { lat: j.lat, lng: j.lng } : null;
  const route = useRoute(j.job_id, pin ? from : null).data;
  useEffect(() => {
    let here = true;
    void positionIfAllowed().then((at) => here && setFrom(at));
    return () => {
      here = false;
    };
  }, []);

  const min = route ? Math.max(1, Math.round(route.duration_s / 60)) : 0;
  const km = route ? (route.distance_m / 1000).toFixed(1) : "";
  const far = !route
    ? null
    : min < 60
      ? t("route.short", { km, min })
      : t("route.long", { km, h: Math.floor(min / 60), min: min % 60 });
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[t("gigday.directions"), j.address ?? j.area_label, far].filter(Boolean).join(", ")}
      disabled={!pin}
      onPress={() => pin && openLink(directionsUrl(pin.lat, pin.lng, Platform.OS))}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={styles.tile}>
        <MapIcon color={colors.tealInk} size={20} />
      </View>
      <View style={styles.flex}>
        <Text variant="bodyStrong">{j.address ?? j.area_label}</Text>
        {far ? (
          <Text variant="caption" color="inkMuted">
            {far}
          </Text>
        ) : null}
      </View>
      {pin ? (
        <Text variant="bodyStrong" color="tealInk">
          {t("gigday.directions")}
        </Text>
      ) : null}
    </Pressable>
  );
}

function Step({ step }: { step: DayStep }) {
  const { t } = useT();
  const { state, title, sub } = step;
  return (
    <View
      style={styles.row}
      accessible
      accessibilityLabel={[title, sub, state === "done" ? t("gigday.stepDone") : null].filter(Boolean).join(", ")}
    >
      <View style={[styles.dot, styles[state]]}>{state === "done" ? <Check color={colors.onPrimary} size={14} strokeWidth={3} /> : null}</View>
      <View style={styles.flex}>
        <Text variant="bodyStrong" color={state === "next" ? "inkMuted" : "ink"}>
          {title}
        </Text>
        {sub ? (
          <Text variant="caption" color="inkMuted">
            {sub}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  content: { gap: spacing.sm + 4, padding: spacing.md, paddingTop: spacing.xs, paddingBottom: spacing.xl },
  flex: { flex: 1 },
  strong: { fontFamily: fonts.sansBold },
  pressed: { opacity: 0.7 },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm + 4, minHeight: touch.minHeight },
  tile: { width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: colors.tealSoft },
  dot: { width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center" },
  done: { backgroundColor: colors.teal },
  now: { backgroundColor: colors.amber, borderWidth: 5, borderColor: colors.amberSoft },
  next: { backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.borderStrong },
  pair: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  center: { alignItems: "center" },
  privacy: { flexDirection: "row", alignItems: "center", gap: spacing.xs + 2 },
});
