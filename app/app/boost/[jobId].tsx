import React, { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { type Href, useLocalSearchParams, useRouter } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";
import { friendlyMessage, makeIdempotencyKey } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useBoostOptions, useJob } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { type BoostTier, type OptionView, TIER_COPY, boostErrorMessage, optionView } from "../../src/lib/boost";
import { formatRupeesFromPaise, formatStart } from "../../src/lib/format";
import type { Schemas } from "../../src/api/types";
import { receiptHref } from "../../src/lib/receipt";
import { CheckoutNotFinished, openCheckout } from "../../src/payments/checkout";
import { CategoryIcon } from "../../src/components/CategoryIcon";
import { PaymentLine, PaymentNote, PaymentView } from "../../src/components/PaymentView";
import { RefundRulesLink } from "../../src/components/RefundRulesLink";
import { categoryColors, colors, fonts, radii, shadows, spacing } from "../../src/theme/tokens";
import { Badge, BottomBar, Button, Card, ErrorState, LoadingState, Screen, Text } from "../../src/ui";
import { MapIcon, Sparkles, TriangleAlert } from "../../src/ui/icons";
import { useT } from "../../src/i18n";

type Phase = "idle" | "creating" | "checkout" | "confirming" | "done" | "pending" | "failed";

const POLL_MS = 2_000;
const POLL_FOR_MS = 30_000;

/**
 * F5.1: the job's client buys a boost (BR-18). Same money rule as unlocks: the app never
 * decides a payment worked; only the server's signed webhook switches the boost on, and the
 * screen polls GET /v1/boosts/{order_id} to see it.
 * Redesign step 4.7: choose a boost, then one button at the bottom pays for it.
 * Opening, waiting, paid and not finished are pages of their own (PaymentView).
 */
export default function BoostScreen() {
  const { jobId } = useLocalSearchParams<{ jobId: string }>();
  const { t } = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  const job = useJob(jobId);
  const options = useBoostOptions(jobId);
  // One order per tier per visit: a second tap or a retry continues the same order.
  const keys = useRef<Record<BoostTier, string>>({ urgent: makeIdempotencyKey(), wide: makeIdempotencyKey() });
  const [picked, setPicked] = useState<BoostTier | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [order, setOrder] = useState<Schemas["BoostOut"] | null>(null); // the one paid, or being paid
  const [opening, setOpening] = useState(false);
  const [bought, setBought] = useState(false); // then no other boost is chosen for them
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

  /** Asks until the boost runs, the order is over (closed or refunded), or 30 seconds passed. */
  async function poll(orderId: string): Promise<"on" | "ended" | "waiting"> {
    const until = Date.now() + POLL_FOR_MS;
    while (alive.current && Date.now() < until) {
      try {
        const o = await api.get("/v1/boosts/{order_id}", { path: { order_id: orderId } });
        if (o.active) return "on";
        if (o.status === "refunded" || o.status === "expired" || o.status === "failed") return "ended";
      } catch {
        // keep polling; a network blip mustn't look like a failed payment
      }
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
    return "waiting";
  }

  async function confirm(o: Schemas["BoostOut"]) {
    setMessage(null);
    setPhase("confirming");
    const result = await poll(o.order_id);
    if (!alive.current) return;
    if (result !== "waiting") {
      keys.current[o.tier as BoostTier] = makeIdempotencyKey(); // that order is over
      setPicked(null); // paid: the button must not offer the same boost again
    }
    if (result === "on") setBought(true);
    setPhase(result === "on" ? "done" : result === "waiting" ? "pending" : "failed");
    if (result === "ended") {
      setMessage(t("boost.ended"));
      setOrder(null);
    }
    refresh();
  }

  async function openReceipt(o: Schemas["BoostOut"]) {
    setOpening(true);
    router.push(await receiptHref("boost", o.gateway_order_id));
    setOpening(false);
  }

  async function buy(tier: BoostTier) {
    setMessage(null);
    setPicked(tier); // a refresh of the choices must not move the choice to the other boost
    try {
      setPhase("creating");
      const made = await api.post("/v1/boosts", {
        body: { job_id: jobId!, tier },
        idempotencyKey: keys.current[tier],
      });
      setOrder(made);
      if (made.active) {
        setBought(true);
        setPhase("done");
        setPicked(null);
        refresh();
      } else {
        setPhase("checkout");
        await openCheckout(made);
        await confirm(made);
      }
    } catch (err) {
      const known = boostErrorMessage(err);
      if (known === null) {
        setOrder(null); // paid at another time: no receipt to open from here
        setBought(true);
        setPhase("done");
        setPicked(null);
        refresh();
      } else {
        // Closed or refused at the bank: a page of its own. Before that nothing was paid.
        setPhase(err instanceof CheckoutNotFinished ? "failed" : "idle");
        setMessage(known || friendlyMessage(err));
        refresh(); // the choices may have changed (e.g. the gig started)
      }
    }
  }

  function toBoosts() {
    setMessage(null);
    setPicked(null);
    setPhase("idle");
  }

  const amount = order ? <PaymentLine label={t("money.boost")} value={formatRupeesFromPaise(order.amount_paise)} /> : null;
  const help = <Button title={t("unlock.getHelp")} variant="ghost" block onPress={() => router.push("/help/account?kind=payment" as Href)} />;

  if (phase === "checkout") {
    return (
      <PaymentView state="loading" title={t("pay.opening")} text={t("pay.openingBody")}>
        <Card>{amount}</Card>
      </PaymentView>
    );
  }

  // The bank hasn't answered yet: only the payment matters now, and there is nothing to pay again.
  if (order && (phase === "confirming" || phase === "pending")) {
    return (
      <PaymentView
        state={phase === "confirming" ? "loading" : "waiting"}
        title={t(phase === "confirming" ? "unlock.confirmTitle" : "boost.paymentPending")}
        text={t(phase === "confirming" ? "unlock.waitingBank" : "boost.pendingBody")}
        actions={
          <>
            <Button
              title={t("unlock.checkAgain")}
              block
              loading={phase === "confirming"}
              loadingTitle={t("unlock.confirming")}
              onPress={() => void confirm(order)}
            />
            {phase === "pending" ? help : null}
          </>
        }
      >
        <Card>
          {amount}
          <PaymentNote text={t("unlock.notTwice")} />
        </Card>
      </PaymentView>
    );
  }

  if (phase === "done") {
    return (
      <PaymentView
        state="paid"
        title={t("boost.on")}
        text={t("boost.running")}
        actions={
          <>
            <Button title={t("boost.backToGig")} block onPress={() => router.dismissTo(`/jobs/${jobId}` as Href)} />
            <Button title={t("boost.seeBoosts")} variant="ghost" block onPress={toBoosts} />
          </>
        }
      >
        {order ? (
          <Card>
            <PaymentLine label={t("money.amountPaid")} value={formatRupeesFromPaise(order.amount_paise)} />
            <Button title={t("plan.receipt")} variant="secondary" block loading={opening} onPress={() => void openReceipt(order)} />
          </Card>
        ) : null}
      </PaymentView>
    );
  }

  if (phase === "failed") {
    return (
      <PaymentView
        state="failed"
        title={t("pay.failedTitle")}
        text={message ?? t("pay.notFinished")}
        actions={
          <>
            {/* An order that is over has nothing to try again: the gig itself may have closed. */}
            {order ? <Button title={t("common.tryAgain")} block onPress={() => void buy(order.tier as BoostTier)} /> : null}
            <Button title={t("boost.seeBoosts")} variant={order ? "ghost" : "accent"} block onPress={toBoosts} />
          </>
        }
      >
        <Card>
          {amount}
          {order ? <Button title={t("pay.checkPaid")} variant="secondary" block onPress={() => void confirm(order)} /> : null}
          {help}
        </Card>
      </PaymentView>
    );
  }

  if (job.isPending || options.isPending) return <LoadingState label={t("boost.loading")} />;
  if (failedToLoad(options)) {
    return (
      <ErrorState message={friendlyMessage(options.error)} onRetry={() => void options.refetch()} retrying={options.isFetching} />
    );
  }

  const list = options.data?.options ?? [];
  const working = phase === "creating";

  const views = list.map((o) => ({ tier: o.tier as BoostTier, view: optionView(o) }));
  const canBuy = views.filter((v) => v.view.kind === "buy" || v.view.kind === "resume").map((v) => v.tier);
  // The first boost that can be bought is chosen already, but never a second one after paying.
  const chosen = picked && canBuy.includes(picked) ? picked : picked || bought ? null : (canBuy[0] ?? null);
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
        <RefundRulesLink />
      </Screen>
      {canBuy.length > 0 ? (
        <BottomBar>
          {chosen ? (
            <Text variant="caption" color="inkMuted" style={styles.center}>
              {t("plan.gstIncluded")}
            </Text>
          ) : null}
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
  center: { textAlign: "center" },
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
