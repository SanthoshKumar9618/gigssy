import React, { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Alert, StyleSheet, View } from "react-native";
import { friendlyMessage, makeIdempotencyKey } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useJob, useMeta, usePlan, useReferral } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { LocationBlock } from "../../src/components/LocationBlock";
import { PosterAvatar } from "../../src/components/PosterAvatar";
import { formatRupeesFromPaise, formatUtcToIst } from "../../src/lib/format";
import { alreadyUnlocked, unlockErrorMessage, unlockPriceFor } from "../../src/lib/unlock";
import { formatIstDate, needsPlan, planIsOn, priceLine } from "../../src/lib/plan";
import { openCheckout, type UnlockOrder } from "../../src/payments/checkout";
import { colors, radii, spacing } from "../../src/theme/tokens";
import { Camera, CircleCheck, MapPin, MessageCircle, ShieldCheck } from "../../src/ui/icons";
import { Badge, Button, Card, ErrorState, LoadingState, Screen, Text } from "../../src/ui";
import { type StringKey, useT } from "../../src/i18n";

type Phase = "idle" | "creating" | "checkout" | "confirming" | "unlocked" | "pending" | "error";

const POLL_MS = 2_000;
const POLL_FOR_MS = 30_000;

/** U3: each thing the fee buys, with its icon. The refund promise is shown apart, as a guarantee. */
const WHAT_YOU_GET: { key: StringKey; Icon: typeof MapPin }[] = [
  { key: "unlock.address", Icon: MapPin },
  { key: "unlock.chat", Icon: MessageCircle },
  { key: "unlock.photo", Icon: Camera },
];

export default function UnlockScreen() {
  const { applicationId, jobId } = useLocalSearchParams<{ applicationId: string; jobId?: string }>();
  const router = useRouter();
  const { t } = useT();
  const queryClient = useQueryClient();
  const job = useJob(jobId);
  const meta = useMeta();
  const referral = useReferral(); // F5.5: free unlocks earned by inviting friends
  const planOn = planIsOn(meta.data?.plan); // worker plan: unlocks are included, no checkout
  const plan = usePlan(planOn);
  const [planNeeded, setPlanNeeded] = useState(false);
  const orderKey = useRef(makeIdempotencyKey()); // one order per visit, even if "Pay" is retried
  const [order, setOrder] = useState<UnlockOrder | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );

  function markUnlocked() {
    setPhase("unlocked");
    void queryClient.invalidateQueries({ queryKey: queryKeys.myApplications });
    if (jobId) void queryClient.invalidateQueries({ queryKey: queryKeys.job(jobId) });
  }

  async function confirm(orderId: string) {
    setPhase("confirming");
    const until = Date.now() + POLL_FOR_MS;
    while (alive.current && Date.now() < until) {
      try {
        const o = await api.get("/v1/unlocks/{order_id}", { path: { order_id: orderId } });
        if (o.unlocked) {
          markUnlocked();
          return;
        }
      } catch {
        // keep polling; a network blip mustn't look like a failed payment
      }
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
    if (alive.current) setPhase("pending");
  }

  async function pay() {
    setMessage(null);
    try {
      setPhase("creating");
      const o =
        order ??
        (await api.post("/v1/unlocks", {
          body: { application_id: applicationId! },
          idempotencyKey: orderKey.current,
        }));
      setOrder(o);
      if (o.unlocked) {
        markUnlocked();
        return;
      }
      if (planOn) {
        // The plan model never opens a checkout here; a server switched back meanwhile.
        void queryClient.invalidateQueries({ queryKey: queryKeys.meta });
      }
      setPhase("checkout");
      await openCheckout(o);
      await confirm(o.order_id);
    } catch (err) {
      if (needsPlan(err)) {
        // The free (or paid) days ran out: the plan screen is where to renew.
        setPhase("idle");
        setPlanNeeded(true);
        void queryClient.invalidateQueries({ queryKey: queryKeys.plan });
        return;
      }
      const known = unlockErrorMessage(err);
      if (known === null) {
        markUnlocked();
        return;
      }
      setPhase("error");
      setMessage(known || friendlyMessage(err));
    }
  }

  /** F5.5: spend a free unlock instead of paying; unlocked straight away, no checkout. */
  async function spendCredit() {
    setMessage(null);
    try {
      setPhase("creating");
      await api.post("/v1/unlocks/credit", {
        body: { application_id: applicationId! },
        idempotencyKey: orderKey.current,
      });
      markUnlocked();
    } catch (err) {
      const known = unlockErrorMessage(err);
      if (known === null) {
        markUnlocked();
        return;
      }
      setPhase("error");
      setMessage(known || friendlyMessage(err));
    } finally {
      void queryClient.invalidateQueries({ queryKey: queryKeys.referral });
    }
  }

  async function openChat() {
    try {
      const res = await api.get("/v1/applications/{application_id}/conversation", {
        path: { application_id: applicationId! },
      });
      router.push(`/chat/${res.conversation_id}`);
    } catch (err) {
      Alert.alert(t("job.chat"), friendlyMessage(err));
    }
  }

  if (jobId && job.isPending) return <LoadingState label={t("unlock.loading")} />;

  // Never offer "Pay" for a gig we couldn't load: it may be unlocked already, or gone. A payment
  // in progress stays on screen whatever happens to the gig.
  if (jobId && phase === "idle" && failedToLoad(job)) {
    return <ErrorState message={friendlyMessage(job.error)} onRetry={() => void job.refetch()} retrying={job.isFetching} />;
  }

  const j = job.data;
  const unlocked = phase === "unlocked" || alreadyUnlocked(j);
  const price = order?.amount_paise ?? unlockPriceFor(meta.data?.categories, j?.category);
  const credits = referral.data?.credits_available ?? 0;
  const planEnded = planNeeded || (planOn && plan.data?.active === false);

  if (unlocked) {
    return (
      <Screen scroll>
        <Card>
          <Badge label={t("track.unlocked")} tone="teal" />
          <View style={styles.contact}>
            <PosterAvatar userId={j?.client_id ?? null} name={j?.client_name ?? t("chats.client")} size={48} />
            <View style={styles.flex}>
              <Text variant="heading">{j?.client_name ?? t("unlock.yourClient")}</Text>
              <View style={styles.badges}>
                {j?.client_verified ? <Badge label={t("job.idVerified")} tone="teal" /> : null}
                {j?.client_rating != null ? <Badge label={`★ ${j.client_rating.toFixed(1)}`} /> : null}
              </View>
            </View>
          </View>
          {j ? (
            <Text variant="caption" color="inkMuted">
              {j.title}
            </Text>
          ) : null}
        </Card>
        {j?.address_revealed ? (
          <LocationBlock
            unlocked
            areaLabel={j.area_label}
            exactAddress={j.address ?? undefined}
            lat={j.lat ?? undefined}
            lng={j.lng ?? undefined}
            hasPano={j.has_pano}
            onOpenPano={() => router.push(`/pano/${j.job_id}`)}
          />
        ) : j ? (
          <Card>
            <Text variant="caption" color="inkMuted">
              {t("unlock.addressLoading")}
            </Text>
          </Card>
        ) : null}
        <Button title={t("unlock.chat")} variant="accent" block onPress={() => void openChat()} />
        {jobId ? <Button title={t("unlock.openGig")} variant="secondary" block onPress={() => router.replace(`/jobs/${jobId}`)} /> : null}
      </Screen>
    );
  }

  return (
    <Screen scroll>
      {/* U3: lead with the good news (you were accepted), then what the fee buys. */}
      <View style={styles.hero}>
        <View style={styles.heroIcon}>
          <CircleCheck color={colors.tealInk} size={28} />
        </View>
        <Text variant="title" accessibilityRole="header">
          {j?.client_name ? t("unlock.acceptedBy", { name: j.client_name }) : t("unlock.acceptedYou")}
        </Text>
        <Text variant="body" color="inkMuted">
          {j ? `${j.starts_at ? `${j.title} · ${formatUtcToIst(j.starts_at)}` : j.title}. ` : ""}
          {t("unlock.lead")}
        </Text>
      </View>

      <Card>
        <Text variant="label" color="inkMuted">
          {t("unlock.whatYouGet")}
        </Text>
        {WHAT_YOU_GET.map(({ key, Icon }) => (
          <View key={key} style={styles.getRow}>
            <View style={styles.getIcon}>
              <Icon color={colors.tealInk} size={16} />
            </View>
            <Text variant="body" style={styles.flex}>
              {t(key)}
            </Text>
          </View>
        ))}
        {planOn ? (
          <View style={styles.feeRow}>
            <Text variant="body" color="inkMuted">
              {t("unlock.fee")}
            </Text>
            <Text variant="body" color="tealInk">
              {t("unlock.includedInPlan")}
            </Text>
          </View>
        ) : (
          <>
            <View style={styles.refund}>
              <ShieldCheck color={colors.tealInk} size={16} />
              <Text variant="caption" color="tealInk" style={styles.flex}>
                {t("unlock.refund")}
              </Text>
            </View>
            <View style={styles.feeRow}>
              <Text variant="body" color="inkMuted">
                {t("unlock.fee")}
              </Text>
              <Text variant="money">{price != null ? formatRupeesFromPaise(price) : t("unlock.atCheckout")}</Text>
            </View>
          </>
        )}
        {planOn && plan.data?.active ? (
          <Text variant="caption" color="inkMuted">
            {t("unlock.planUntil", { date: formatIstDate(plan.data.access_until) })}
          </Text>
        ) : null}
      </Card>

      {planEnded ? (
        <Card>
          <Text variant="body">
            {plan.data ? t("unlock.planNeeded", { price: priceLine(plan.data) }) : t("unlock.planNeededShort")}
          </Text>
          <Button title={t("unlock.seePlan")} variant="accent" block onPress={() => router.push("/plan")} />
        </Card>
      ) : planOn ? (
        <Button
          title={t("unlock.unlockFree")}
          variant="accent"
          block
          loading={phase === "creating"}
          onPress={() => void pay()}
        />
      ) : phase === "pending" ? (
        <Card>
          <Text variant="body">
            {t("unlock.pending")}
          </Text>
          {order ? <Button title={t("unlock.checkAgain")} variant="secondary" block onPress={() => void confirm(order.order_id)} /> : null}
        </Card>
      ) : (
        <Button
          title={
            phase === "confirming"
              ? t("unlock.confirming")
              : price != null
                ? t("unlock.payPrice", { price: formatRupeesFromPaise(price) })
                : t("unlock.pay")
          }
          variant="accent"
          block
          loading={phase === "creating" || phase === "checkout" || phase === "confirming"}
          onPress={() => void pay()}
        />
      )}
      {credits > 0 && !order && phase !== "pending" && phase !== "confirming" && (!planOn || planEnded) ? (
        <Button
          title={t("unlock.useFree", { n: credits })}
          variant="secondary"
          block
          disabled={phase === "creating" || phase === "checkout"}
          onPress={() => void spendCredit()}
        />
      ) : null}
      {phase === "confirming" ? (
        <Text variant="caption" color="inkMuted">
          {t("unlock.waitingBank")}
        </Text>
      ) : null}

      {message ? (
        <Card>
          <Text variant="caption" color="coralInk" role="alert">
            {message}
          </Text>
        </Card>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  contact: { flexDirection: "row", alignItems: "center", gap: spacing.md, marginTop: spacing.sm },
  flex: { flex: 1 },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  hero: { gap: spacing.sm, alignItems: "flex-start" },
  heroIcon: {
    width: 52,
    height: 52,
    borderRadius: radii.pill,
    backgroundColor: colors.tealSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  getRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  getIcon: {
    width: 30,
    height: 30,
    borderRadius: radii.pill,
    backgroundColor: colors.tealSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  refund: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs + 2,
    padding: spacing.sm,
    borderRadius: radii.button,
    backgroundColor: colors.tealSoft,
  },
  feeRow: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
});
