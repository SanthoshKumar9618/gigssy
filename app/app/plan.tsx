import React, { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { type Href, useLocalSearchParams, useRouter } from "expo-router";
import { Linking, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { friendlyMessage, isApiError, makeIdempotencyKey } from "../src/api/client";
import { openLink } from "../src/lib/links";
import { api } from "../src/api/instance";
import { queryKeys, useJob, usePlan } from "../src/api/queries";
import { failedToLoad } from "../src/api/queryState";
import type { Schemas } from "../src/api/types";
import {
  type Plan,
  type PlanCode,
  type PlanOption,
  autopayLine,
  autopaySetUp,
  formatIstDate,
  perMonth,
  planErrorMessage,
  planName,
  savedPercent,
  statusLine,
} from "../src/lib/plan";
import { receiptHref } from "../src/lib/receipt";
import { CheckoutNotFinished, openCheckout } from "../src/payments/checkout";
import { PaymentLine, PaymentNote, PaymentView } from "../src/components/PaymentView";
import { RefundRulesLink } from "../src/components/RefundRulesLink";
import { colors, fonts, radii, shadows, spacing } from "../src/theme/tokens";
import { Badge, BottomBar, Button, Card, ErrorState, LoadingState, OfflineBanner, Text } from "../src/ui";
import { Check, CircleCheck, Clock } from "../src/ui/icons";
import { type StringKey, useT } from "../src/i18n";
import { formatRupeesFromPaise } from "../src/lib/format";

type Phase = "idle" | "creating" | "checkout" | "confirming" | "pending" | "paid" | "failed";
type PlanOrder = Schemas["PlanOrderOut"];

const AUTOPAY_BADGE: Record<string, StringKey> = {
  pending: "plan.autopayBadgePending",
  active: "plan.autopayBadgeActive",
  halted: "plan.autopayBadgeHalted",
  cancelled: "plan.autopayBadgeOff",
};

const POLL_MS = 2_000;
const POLL_FOR_MS = 30_000;

/**
 * Profile → My plan, and where a gig sends someone whose plan ended (`?jobId=`): what is left,
 * the three plans, and paying for one. Paying early is fine, the days are added at the end.
 * The app never decides a payment worked. After checkout it polls GET /v1/plan/orders/{id},
 * which turns 'paid' only on the gateway's signed webhook.
 */
export default function PlanScreen() {
  const { t } = useT();
  const router = useRouter();
  const { jobId } = useLocalSearchParams<{ jobId?: string }>();
  const gig = useJob(jobId).data;
  const queryClient = useQueryClient();
  const plan = usePlan();
  // One order per plan chosen, even if "Pay" is retried. Choosing another plan closes the first
  // plan's order on the server, so going back to it needs a new key.
  const orderKey = useRef<{ plan: PlanCode; key: string } | null>(null);
  const [picked, setPicked] = useState<PlanCode>("year");
  const [order, setOrder] = useState<PlanOrder | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [waitingNote, setWaitingNote] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const refresh = () => void queryClient.invalidateQueries({ queryKey: queryKeys.plan });
  const fail = (err: unknown) => setMessage(planErrorMessage(err) || friendlyMessage(err));

  function markPaid(o: PlanOrder) {
    orderKey.current = null; // buying again is a new order
    setOrder(o);
    setPhase("paid");
    refresh();
    void queryClient.invalidateQueries({ queryKey: queryKeys.payments });
  }

  /** Closed without giving days: another plan was chosen, or the money had to go back. */
  function markOver(o: PlanOrder) {
    orderKey.current = null; // trying again is a new order
    setMessage(t(o.status === "expired" ? "pay.notFinished" : "pay.sentBack"));
    setPhase("failed");
    refresh();
  }

  function toPlans() {
    setOrder(null);
    setMessage(null);
    setPhase("idle");
    refresh();
  }

  async function confirm(id: string) {
    setMessage(null);
    setPhase("confirming");
    const until = Date.now() + POLL_FOR_MS;
    while (alive.current && Date.now() < until) {
      try {
        const o = await api.get("/v1/plan/orders/{order_id}", { path: { order_id: id } });
        if (o.status === "paid") return markPaid(o);
        if (o.status !== "created") return markOver(o);
      } catch {
        // keep polling; a network blip mustn't look like a failed payment
      }
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
    if (alive.current) setPhase("pending");
  }

  async function pay() {
    setMessage(null);
    if (orderKey.current?.plan !== picked) orderKey.current = { plan: picked, key: makeIdempotencyKey() };
    try {
      setPhase("creating");
      const o = await api.post("/v1/plan/orders", { body: { plan: picked }, idempotencyKey: orderKey.current.key });
      if (o.status === "paid") return markPaid(o);
      setOrder(o);
      // Seen on the next visit: if the app closes now, My plan says that a payment is waiting.
      void queryClient.invalidateQueries({ queryKey: queryKeys.plan, refetchType: "none" });
      setPhase("checkout");
      await openCheckout(o);
      await confirm(o.order_id);
    } catch (err) {
      // Closed or refused at the bank: a page of its own. Before that nothing was paid, and the
      // reason belongs above the button.
      setPhase(err instanceof CheckoutNotFinished ? "failed" : "idle");
      if (isApiError(err, "PLAN_CHANGED")) orderKey.current = null;
      fail(err);
    }
  }

  /** A payment from an earlier visit: one look, and the plans stay open for who didn't pay. */
  async function checkWaiting(id: string) {
    setWaitingNote(null);
    setBusy(true);
    try {
      const o = await api.get("/v1/plan/orders/{order_id}", { path: { order_id: id } });
      if (o.status === "paid") markPaid(o);
      else if (o.status === "created") setWaitingNote(t("plan.waitingStill"));
      else refresh(); // closed or refunded: nothing is waiting any more
    } catch (err) {
      setWaitingNote(friendlyMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function autopay(on: boolean) {
    setMessage(null);
    setBusy(true);
    try {
      const p = on ? await api.post("/v1/plan/autopay", {}) : await api.delete("/v1/plan/autopay", {});
      queryClient.setQueryData(queryKeys.plan, p);
      if (on && p.autopay_url) await Linking.openURL(p.autopay_url);
      else if (on) setMessage(t("plan.autopayNoLink"));
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  const toGig = () => (router.canGoBack() ? router.back() : router.replace(`/jobs/${jobId}`));

  if (phase === "paid" && order) {
    return (
      <PaidView
        order={order}
        gigTitle={jobId ? (gig?.title ?? t("plan.theGig")) : null}
        onGig={toGig}
        onReceipt={async () => router.push(await receiptHref("subscription", order.gateway_order_id))}
        onPlan={toPlans}
      />
    );
  }

  const amount = order ? <PaymentLine label={t("plan.price")} value={formatRupeesFromPaise(order.amount_paise)} /> : null;
  const help = <Button title={t("unlock.getHelp")} variant="ghost" block onPress={() => router.push("/help/account?kind=payment" as Href)} />;

  if (order && phase === "checkout") {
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
        title={t("unlock.confirmTitle")}
        text={t(phase === "confirming" ? "unlock.waitingBank" : "plan.pending")}
        actions={
          <>
            <Button
              title={t("unlock.checkAgain")}
              block
              loading={phase === "confirming"}
              loadingTitle={t("unlock.confirming")}
              onPress={() => void confirm(order.order_id)}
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

  if (order && phase === "failed") {
    return (
      <PaymentView
        state="failed"
        title={t("pay.failedTitle")}
        text={message ?? t("pay.notFinished")}
        actions={
          <>
            <Button title={t("common.tryAgain")} block onPress={() => void pay()} />
            <Button title={t("plan.backToPlans")} variant="ghost" block onPress={toPlans} />
          </>
        }
      >
        <Card>
          {amount}
          {/* A UPI app can finish after its page was closed. An order that is over can't. */}
          {orderKey.current ? (
            <Button title={t("pay.checkPaid")} variant="secondary" block onPress={() => void confirm(order.order_id)} />
          ) : null}
          {help}
        </Card>
      </PaymentView>
    );
  }

  if (plan.isPending) return <LoadingState label={t("plan.loading")} />;
  if (failedToLoad(plan)) {
    return <ErrorState message={friendlyMessage(plan.error)} onRetry={() => void plan.refetch()} retrying={plan.isFetching} />;
  }
  const p: Plan = plan.data;
  const choice = p.options.find((o) => o.code === picked) ?? p.options[0];
  const working = phase === "creating";

  return (
    <View style={styles.page}>
      <OfflineBanner />
      <ScrollView contentContainerStyle={styles.scroll}>
        <StatusCard p={p} />

        {p.pending_order_id && !working ? (
          <Card>
            <View style={styles.head}>
              <Clock color={colors.amberInk} size={22} />
              <Text variant="bodyStrong" style={styles.flex}>
                {t("plan.waitingTitle")}
              </Text>
            </View>
            <Text variant="caption" color="inkMuted">
              {t("plan.waitingBody")}
            </Text>
            {waitingNote ? <Problem text={waitingNote} /> : null}
            <Button
              title={t("plan.waitingCheck")}
              variant="secondary"
              block
              loading={busy}
              onPress={() => void checkWaiting(p.pending_order_id!)}
            />
          </Card>
        ) : null}

        {p.can_pay_now && choice ? (
          <>
            <Text variant="heading" accessibilityRole="header">
              {t(p.active ? "plan.add" : "plan.choose")}
            </Text>
            <View role="radiogroup" style={styles.options}>
              {p.options.map((o) => (
                <OptionCard
                  key={o.code}
                  option={o}
                  saved={savedPercent(o, p.options)}
                  on={o.code === choice.code}
                  disabled={working}
                  onPick={() => setPicked(o.code)}
                />
              ))}
            </View>
            <Card>
              {(["plan.tickApply", "plan.tickContact", "plan.tickOnce"] as const).map((key) => (
                <View key={key} style={styles.tick}>
                  <Check color={colors.tealInk} size={18} />
                  <Text variant="body" style={styles.flex}>
                    {t(key)}
                  </Text>
                </View>
              ))}
              {p.active ? <PaymentNote text={t(p.in_free_period ? "plan.earlyFree" : "plan.early")} /> : null}
              <RefundRulesLink />
            </Card>
          </>
        ) : null}

        {/* Hidden while auto-pay can't be set up; someone who already has it can still turn it off. */}
        {p.autopay_available || autopaySetUp(p) ? <AutopayCard p={p} busy={busy} onSet={(on) => void autopay(on)} /> : null}

        {p.referral_days > 0 ? (
          <Card>
            <Text variant="body">{t("plan.referralHint", { days: p.referral_days })}</Text>
            <Button title={t("profile.invite")} variant="secondary" block onPress={() => router.push("/invite")} />
          </Card>
        ) : null}
        {/* With auto-pay on there is no pay bar, so its messages show here. */}
        {message && !p.can_pay_now ? <Problem text={message} /> : null}
      </ScrollView>

      {p.can_pay_now && choice ? (
        <BottomBar>
          {message ? <Problem text={message} /> : null}
          <Text variant="caption" color="inkMuted" style={styles.center}>
            {t("plan.gstIncluded")}
          </Text>
          <Button
            title={t("plan.payFor", { price: formatRupeesFromPaise(choice.price_paise), plan: planName(choice.code) })}
            block
            loading={working}
            onPress={() => void pay()}
          />
        </BottomBar>
      ) : null}
    </View>
  );
}

function StatusCard({ p }: { p: Plan }) {
  const { t } = useT();
  // The bar is full at a month or more: days can stack past a year, and near the end is what matters.
  const left = Math.min(1, p.days_left / 30);
  return (
    <Card>
      <View style={styles.head}>
        <View style={[styles.icon, { backgroundColor: p.active ? colors.tealSoft : colors.coralSoft }]}>
          <CircleCheck color={p.active ? colors.tealInk : colors.coralInk} size={24} />
        </View>
        <View style={styles.flex}>
          <Text variant="heading" accessibilityRole="header">
            {statusLine(p)}
          </Text>
          {p.active ? (
            <Text variant="caption" color="inkMuted">
              {t("plan.daysLeft", { n: p.days_left })}
            </Text>
          ) : null}
        </View>
        <Badge label={p.active ? (p.in_free_period ? t("plan.free") : t("plan.paidBadge")) : t("plan.endedBadge")} tone={p.active ? "teal" : "coral"} />
      </View>
      {p.active ? (
        <View style={styles.bar} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <View style={[styles.barFill, { width: `${Math.round(left * 100)}%` }]} />
        </View>
      ) : null}
      <Text variant="body">{t(p.active ? "plan.what" : "gate.planBody")}</Text>
    </Card>
  );
}

/** One plan to choose: its price, what it is a month, and what it saves. */
function OptionCard({
  option,
  saved,
  on,
  disabled,
  onPick,
}: {
  option: PlanOption;
  saved: number;
  on: boolean;
  disabled: boolean;
  onPick: () => void;
}) {
  const { t } = useT();
  const name = planName(option.code);
  const price = formatRupeesFromPaise(option.price_paise);
  const monthly = perMonth(option);
  const save = saved > 0 ? t("plan.save", { n: saved }) : null;
  const days = t("plan.days", { n: option.period_days });
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: on, disabled }}
      accessibilityLabel={[name, price, days, monthly, save].filter(Boolean).join(", ")}
      disabled={disabled}
      onPress={onPick}
      style={[styles.option, on && styles.optionOn]}
    >
      <View style={[styles.ring, on && styles.ringOn]}>{on ? <View style={styles.dot} /> : null}</View>
      <View style={styles.flex}>
        <View style={styles.nameRow}>
          <Text variant="bodyStrong" style={styles.strong}>
            {name}
          </Text>
          {save ? <Badge label={save} tone="teal" /> : null}
        </View>
        <Text variant="caption" color="inkMuted">
          {monthly ? `${days} · ${monthly}` : days}
        </Text>
      </View>
      <Text variant="money">{price}</Text>
    </Pressable>
  );
}

function AutopayCard({ p, busy, onSet }: { p: Plan; busy: boolean; onSet: (on: boolean) => void }) {
  const { t } = useT();
  const off = <Button title={t("plan.autopayCancel")} variant="secondary" block loading={busy} onPress={() => onSet(false)} />;
  return (
    <Card>
      <View style={styles.head}>
        <Text variant="heading" style={styles.flex}>
          {t("plan.autopayTitle")}
        </Text>
        {AUTOPAY_BADGE[p.autopay_status] ? (
          <Badge
            label={t(AUTOPAY_BADGE[p.autopay_status])}
            tone={p.autopay_status === "active" ? "teal" : p.autopay_status === "halted" ? "coral" : undefined}
          />
        ) : null}
      </View>
      <Text variant="body">{autopayLine(p)}</Text>
      {p.autopay_status === "pending" && p.autopay_url ? (
        <Button title={t("plan.autopayOpen")} variant="accent" block onPress={() => openLink(p.autopay_url!)} />
      ) : null}
      {autopaySetUp(p) ? (
        off
      ) : (
        <Button title={t("plan.autopayStart")} variant="secondary" block loading={busy} onPress={() => onSet(true)} />
      )}
    </Card>
  );
}

/** Paid and confirmed by the server: until when, what it cost, and the way back to the gig. */
function PaidView({
  order,
  gigTitle,
  onGig,
  onReceipt,
  onPlan,
}: {
  order: PlanOrder;
  gigTitle: string | null;
  onGig: () => void;
  onReceipt: () => Promise<void>;
  onPlan: () => void;
}) {
  const { t } = useT();
  const [opening, setOpening] = useState(false);
  return (
    <PaymentView
      state="paid"
      title={t(gigTitle ? "plan.applyAgain" : "plan.isActive")}
      text={order.access_until ? t("plan.paid", { date: formatIstDate(order.access_until) }) : t("plan.paidSoon")}
      actions={
        <>
          {gigTitle ? <Button title={t("plan.backTo", { gig: gigTitle })} block onPress={onGig} /> : null}
          <Button title={t("plan.see")} variant={gigTitle ? "ghost" : "accent"} block onPress={onPlan} />
        </>
      }
    >
      <Card>
        <PaymentLine label={t("money.amountPaid")} value={formatRupeesFromPaise(order.amount_paise)} />
        {order.tax_paise > 0 ? <PaymentLine label={t("money.gst")} value={formatRupeesFromPaise(order.tax_paise)} /> : null}
        <Button
          title={t("plan.receipt")}
          variant="secondary"
          block
          loading={opening}
          onPress={() => {
            setOpening(true);
            void onReceipt().finally(() => setOpening(false));
          }}
        />
      </Card>
    </PaymentView>
  );
}

function Problem({ text }: { text: string }) {
  return (
    <Text variant="caption" color="coralInk" role="alert" accessibilityLiveRegion="polite">
      {text}
    </Text>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  scroll: { padding: spacing.md, gap: spacing.md, paddingBottom: spacing.xl },
  flex: { flex: 1 },
  center: { textAlign: "center" },
  strong: { fontFamily: fonts.sansBold },
  head: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  icon: { width: 44, height: 44, borderRadius: radii.pill, alignItems: "center", justifyContent: "center" },
  bar: { height: 8, borderRadius: radii.pill, backgroundColor: colors.neutralSoft, overflow: "hidden" },
  barFill: { height: 8, borderRadius: radii.pill, backgroundColor: colors.teal },
  options: { gap: spacing.sm + 4 },
  option: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm + 4,
    padding: spacing.md,
    borderRadius: radii.card,
    borderWidth: 2,
    borderColor: colors.surface,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  optionOn: { borderColor: colors.amber },
  nameRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.sm },
  ring: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: colors.inkMuted, alignItems: "center", justifyContent: "center" },
  ringOn: { borderColor: colors.amber },
  dot: { width: 12, height: 12, borderRadius: 6, backgroundColor: colors.amber },
  tick: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
});
