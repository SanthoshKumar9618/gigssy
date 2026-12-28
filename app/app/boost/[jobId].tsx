import React, { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";
import { friendlyMessage, makeIdempotencyKey } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useBoostOptions, useJob } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { type BoostTier, type OptionView, TIER_COPY, boostErrorMessage, optionView } from "../../src/lib/boost";
import { formatStart } from "../../src/lib/format";
import { openCheckout } from "../../src/payments/checkout";
import { CategoryIcon } from "../../src/components/CategoryIcon";
import { categoryColors, colors, fonts, radii, shadows, spacing } from "../../src/theme/tokens";
import { Badge, BottomBar, Button, Card, ErrorState, LoadingState, Screen, Text } from "../../src/ui";
import { MapIcon, Sparkles, TriangleAlert } from "../../src/ui/icons";
import { useT } from "../../src/i18n";

type Phase = "idle" | "creating" | "checkout" | "confirming" | "done" | "pending" | "error";

const POLL_MS = 2_000;
const POLL_FOR_MS = 30_000;

/**
 * F5.1: the job's client buys a boost (BR-18). Same money rule as unlocks: the app never
 * decides a payment worked; only the server's signed webhook switches the boost on, and the
 * screen polls GET /v1/boosts/{order_id} to see it.
 * Redesign step 4.7: choose a boost, then one button at the bottom pays for it.
 */
export default function BoostScreen() {
  const { jobId } = useLocalSearchParams<{ jobId: string }>();
  const { t } = useT();
  const queryClient = useQueryClient();
  const job = useJob(jobId);
  const options = useBoostOptions(jobId);
  // One order per tier per visit: a second tap or a retry continues the same order.
  const keys = useRef<Record<BoostTier, string>>({ urgent: makeIdempotencyKey(), wide: makeIdempotencyKey() });
  const [picked, setPicked] = useState<BoostTier | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );

  function refresh() {
    if (!jobId) return;
    void queryClient.invalidateQueries({ queryKey: queryKeys.boostOptions(jobId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.job(jobId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.feedAll });
  }

  async function confirm(orderId: string): Promise<boolean> {
    setPhase("confirming");
    const until = Date.now() + POLL_FOR_MS;
    while (alive.current && Date.now() < until) {
      try {
        const o = await api.get("/v1/boosts/{order_id}", { path: { order_id: orderId } });
        if (o.active) return true;
        if (o.status === "refunded" || o.status === "expired") return false;
      } catch {
        // keep polling; a network blip mustn't look like a failed payment
      }
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
    return false;
  }

  async function buy(tier: BoostTier) {
    setMessage(null);
    setPicked(tier); // a refresh of the choices must not move the choice to the other boost
    try {
      setPhase("creating");
      const order = await api.post("/v1/boosts", {
        body: { job_id: jobId!, tier },
        idempotencyKey: keys.current[tier],
      });
      if (order.active) {
        setPhase("done");
        setPicked(null);
      } else {
        setPhase("checkout");
        await openCheckout(order);
        const on = await confirm(order.order_id);
        if (!alive.current) return;
        setPhase(on ? "done" : "pending");
        if (on) setPicked(null); // paid: the button must not offer the same boost again
      }
      if (alive.current) {
        setMessage(null);
        refresh();
      }
    } catch (err) {
      const known = boostErrorMessage(err);
      if (known === null) {
        setPhase("done");
        setPicked(null);
        refresh();
      } else {
        setPhase("error");
        setMessage(known || friendlyMessage(err));
        refresh(); // the choices may have changed (e.g. the gig started)
      }
    }
  }

  if (job.isPending || options.isPending) return <LoadingState label={t("boost.loading")} />;
  if (failedToLoad(options)) {
    return (
      <ErrorState message={friendlyMessage(options.error)} onRetry={() => void options.refetch()} retrying={options.isFetching} />
    );
  }

  const list = options.data?.options ?? [];
  const working = phase === "creating" || phase === "checkout" || phase === "confirming";

  const views = list.map((o) => ({ tier: o.tier as BoostTier, view: optionView(o) }));
  const canBuy = views.filter((v) => v.view.kind === "buy" || v.view.kind === "resume").map((v) => v.tier);
  // The first boost that can be bought is chosen already, but never a second one after paying.
  const settled = phase === "done" || phase === "pending";
  const chosen = picked && canBuy.includes(picked) ? picked : picked || settled ? null : (canBuy[0] ?? null);
  const pay = views.find((v) => v.tier === chosen)?.view;
  const j = job.data;

  return (
    <View style={styles.page}>
      <Screen scroll edges={[]} style={styles.content}>
        {j ? (
          <View style={styles.gig}>
            <CategoryIcon code={j.category} size="lg" />
            <View style={styles.flex}>
              <Text variant="bodyStrong" style={styles.strong}>
                {j.title}
              </Text>
              <Text variant="caption" color="inkMuted">
                {`${formatStart(j.starts_at)} · ${j.interested > 0 ? t("job.appliedCount", { n: j.interested }) : t("home.noApplicants")}`}
              </Text>
            </View>
          </View>
        ) : null}

        {phase === "done" ? (
          <Card>
            <Badge label={t("boost.on")} tone="teal" />
            <Text>{t("boost.running")}</Text>
          </Card>
        ) : null}
        {phase === "pending" ? (
          <Card>
            <Badge label={t("boost.paymentPending")} tone="amber" />
            <Text>
              {t("boost.pendingBody")}
            </Text>
          </Card>
        ) : null}
        {phase === "confirming" ? (
          <Card>
            <Text>{t("boost.confirming")}</Text>
          </Card>
        ) : null}
        {message ? (
          <Card>
            <Text accessibilityRole="alert">{message}</Text>
          </Card>
        ) : null}

        <View role="radiogroup" style={styles.tiers}>
          {views.map(({ tier, view }) => (
            <TierCard key={tier} tier={tier} view={view} on={tier === chosen} disabled={working} onPick={() => setPicked(tier)} />
          ))}
        </View>

        <Text variant="caption" color="inkMuted">
          {t("boost.disclaimer")}
        </Text>
      </Screen>
      {canBuy.length > 0 ? (
        <BottomBar>
          <Button
            title={pay?.kind === "buy" || pay?.kind === "resume" ? pay.button : t("boost.choose")}
            block
            loading={working}
            disabled={!chosen}
            accessibilityHint={chosen ? t("boost.payHint", { title: TIER_COPY[chosen].title }) : undefined}
            iconAfter={<Sparkles color={chosen ? colors.onPrimary : colors.inkMuted} size={18} />}
            onPress={() => chosen && void buy(chosen)}
          />
        </BottomBar>
      ) : null}
    </View>
  );
}

const TIER_ICON = {
  urgent: { Icon: TriangleAlert, bg: colors.coralSoft, fg: colors.coralInk },
  wide: { Icon: MapIcon, ...categoryColors.tuition },
};

/** One boost to choose. When it can't be bought it is a plain card that says why. */
function TierCard({
  tier,
  view,
  on,
  disabled,
  onPick,
}: {
  tier: BoostTier;
  view: OptionView;
  on: boolean;
  disabled: boolean;
  onPick: () => void;
}) {
  const { t } = useT();
  const copy = TIER_COPY[tier];
  const { Icon, bg, fg } = TIER_ICON[tier];
  const buyable = view.kind === "buy" || view.kind === "resume";
  const note = view.kind === "buy" ? null : view.note;
  const body = (
    <>
      <View style={styles.row}>
        <View style={[styles.icon, { backgroundColor: bg }]}>
          <Icon color={fg} size={22} />
        </View>
        <View style={styles.flex}>
          <Text variant="bodyStrong" style={styles.strong}>
            {copy.title}
          </Text>
          {buyable ? (
            <Text variant="money" color="amberInk">
              {view.price}
            </Text>
          ) : null}
        </View>
        {view.kind === "active" ? <Badge label={t("boost.runningBadge")} tone="teal" /> : null}
        {buyable ? <View style={[styles.ring, on && styles.ringOn]}>{on ? <View style={styles.dot} /> : null}</View> : null}
      </View>
      <Text variant="caption" color="inkMuted">
        {copy.what}
      </Text>
      {note ? <Text variant="caption">{note}</Text> : null}
    </>
  );
  if (!buyable) return <View style={styles.tier}>{body}</View>;
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: on, disabled }}
      accessibilityLabel={[copy.title, view.price, copy.what, note].filter(Boolean).join(". ")}
      disabled={disabled}
      onPress={onPick}
      style={[styles.tier, on && styles.tierOn]}
    >
      {body}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  strong: { fontFamily: fonts.sansBold },
  content: { gap: spacing.sm + 4, paddingTop: spacing.xs },
  gig: { flexDirection: "row", alignItems: "center", gap: spacing.sm + 4, padding: spacing.sm + 4, borderRadius: 18, backgroundColor: colors.amberSoft },
  tiers: { gap: spacing.sm + 4 },
  tier: {
    gap: spacing.sm + 2,
    padding: spacing.md,
    borderRadius: radii.card,
    borderWidth: 2,
    borderColor: colors.surface,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  tierOn: { borderColor: colors.amber },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm + 4 },
  icon: { width: 44, height: 44, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  ring: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: colors.inkMuted, alignItems: "center", justifyContent: "center" },
  ringOn: { borderColor: colors.amber },
  dot: { width: 12, height: 12, borderRadius: 6, backgroundColor: colors.amber },
});
