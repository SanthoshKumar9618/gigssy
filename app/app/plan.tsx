import React, { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { Linking, StyleSheet, View } from "react-native";
import { friendlyMessage, makeIdempotencyKey } from "../src/api/client";
import { api } from "../src/api/instance";
import { queryKeys, usePlan } from "../src/api/queries";
import { failedToLoad } from "../src/api/queryState";
import { type Plan, autopayLine, formatIstDate, planErrorMessage, priceLine, statusLine } from "../src/lib/plan";
import { openCheckout } from "../src/payments/checkout";
import { colors, radii, spacing } from "../src/theme/tokens";
import { Badge, Button, Card, ErrorState, LoadingState, Screen, Text } from "../src/ui";
import { CircleCheck, ShieldCheck } from "../src/ui/icons";
import { type StringKey, useT } from "../src/i18n";
import { formatRupeesFromPaise } from "../src/lib/format";

type Phase = "idle" | "creating" | "checkout" | "confirming" | "pending" | "paid";

const AUTOPAY_BADGE: Record<string, StringKey> = {
  pending: "plan.autopayBadgePending",
  active: "plan.autopayBadgeActive",
  halted: "plan.autopayBadgeHalted",
  cancelled: "plan.autopayBadgeOff",
};

const POLL_MS = 2_000;
const POLL_FOR_MS = 30_000;

/**
 * Profile → My plan (12 Dec 2026). Free days, price with GST, pay once or auto-pay.
 * Same money rule as unlocks: the app never decides a payment worked. After checkout it
 * polls GET /v1/plan/orders/{id}, which turns 'paid' only on the gateway's signed webhook.
 * During free days nothing asks for money: paying opens in the last 5 days, and auto-pay's
 * first charge is booked for the day the free days end.
 */
export default function PlanScreen() {
  const { t } = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  const plan = usePlan();
  const orderKey = useRef(makeIdempotencyKey()); // one order per visit, even if "Pay" is retried
  const [orderId, setOrderId] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [paidUntil, setPaidUntil] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );

  const refresh = () => void queryClient.invalidateQueries({ queryKey: queryKeys.plan });
  const fail = (err: unknown) => setMessage(planErrorMessage(err) || friendlyMessage(err));

  async function confirm(id: string) {
    setPhase("confirming");
    const until = Date.now() + POLL_FOR_MS;
    while (alive.current && Date.now() < until) {
      try {
        const o = await api.get("/v1/plan/orders/{order_id}", { path: { order_id: id } });
        if (o.status === "paid") {
          setPaidUntil(o.access_until ?? null);
          setPhase("paid");
          refresh();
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
      const o = await api.post("/v1/plan/orders", { idempotencyKey: orderKey.current });
      setOrderId(o.order_id);
      if (o.status === "paid") {
        setPhase("paid");
        refresh();
        return;
      }
      setPhase("checkout");
      await openCheckout(o);
      await confirm(o.order_id);
    } catch (err) {
      setPhase("idle");
      fail(err);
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

  if (plan.isPending) return <LoadingState label={t("plan.loading")} />;
  if (failedToLoad(plan)) {
    return <ErrorState message={friendlyMessage(plan.error)} onRetry={() => void plan.refetch()} retrying={plan.isFetching} />;
  }
  const p: Plan = plan.data;

  if (p.unlock_model !== "plan") {
    return (
      <Screen scroll>
        <Card>
          <Text variant="body">{t("plan.off")}</Text>
        </Card>
      </Screen>
    );
  }

  const working = phase === "creating" || phase === "checkout" || phase === "confirming";
  return (
    <Screen scroll>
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
        <Text variant="body">{t("plan.what")}</Text>
      </Card>

      <Card>
        <Text variant="label" color="inkMuted">
          {t("plan.price")}
        </Text>
        <Text variant="money">{priceLine(p)}</Text>
        {p.active && p.in_free_period ? (
          <View style={styles.note}>
            <ShieldCheck color={colors.tealInk} size={16} />
            <Text variant="caption" color="tealInk" style={styles.flex}>
              {t("plan.freeNote")}
            </Text>
          </View>
        ) : null}

        {phase === "paid" ? (
          <Text variant="body" role="status">
            {paidUntil ? t("plan.paid", { date: formatIstDate(paidUntil) }) : t("plan.paidSoon")}
          </Text>
        ) : phase === "pending" ? (
          <>
            <Text variant="body">{t("plan.pending")}</Text>
            {orderId ? <Button title={t("unlock.checkAgain")} variant="secondary" block onPress={() => void confirm(orderId)} /> : null}
          </>
        ) : p.can_pay_now ? (
          <Button
            title={phase === "confirming" ? t("unlock.confirming") : t("plan.pay", { price: formatRupeesFromPaise(p.total_paise), days: p.period_days })}
            variant="accent"
            block
            loading={working}
            onPress={() => void pay()}
          />
        ) : p.autopay_status !== "active" && p.pay_opens_at ? (
          <Text variant="caption" color="inkMuted">
            {t("plan.payOpens", { date: formatIstDate(p.pay_opens_at) })}
          </Text>
        ) : null}
        {phase === "confirming" ? (
          <Text variant="caption" color="inkMuted">
            {t("unlock.waitingBank")}
          </Text>
        ) : null}
      </Card>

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
        {p.autopay_status === "active" || p.autopay_status === "halted" ? (
          <Button title={t("plan.autopayCancel")} variant="secondary" block loading={busy} onPress={() => void autopay(false)} />
        ) : p.autopay_status === "pending" ? (
          <>
            {p.autopay_url ? (
              <Button title={t("plan.autopayOpen")} variant="accent" block onPress={() => void Linking.openURL(p.autopay_url!)} />
            ) : null}
            <Button title={t("plan.autopayCancel")} variant="secondary" block loading={busy} onPress={() => void autopay(false)} />
          </>
        ) : (
          <Button title={t("plan.autopayStart")} variant="secondary" block loading={busy} onPress={() => void autopay(true)} />
        )}
      </Card>

      {p.referral_days > 0 ? (
        <Card>
          <Text variant="body">{t("plan.referralHint", { days: p.referral_days })}</Text>
          <Button title={t("profile.invite")} variant="secondary" block onPress={() => router.push("/invite")} />
        </Card>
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
  head: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  flex: { flex: 1 },
  icon: { width: 44, height: 44, borderRadius: radii.pill, alignItems: "center", justifyContent: "center" },
  note: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs + 2,
    padding: spacing.sm,
    borderRadius: radii.button,
    backgroundColor: colors.tealSoft,
  },
});
