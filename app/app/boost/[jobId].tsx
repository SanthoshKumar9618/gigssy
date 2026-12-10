import React, { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { StyleSheet, View } from "react-native";
import { friendlyMessage, makeIdempotencyKey } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useBoostOptions, useJob } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { type BoostOption, type BoostTier, TIER_COPY, boostErrorMessage, optionView } from "../../src/lib/boost";
import { openCheckout } from "../../src/payments/checkout";
import { spacing } from "../../src/theme/tokens";
import { Badge, Button, Card, ErrorState, LoadingState, Screen, Text } from "../../src/ui";
import { useT } from "../../src/i18n";

type Phase = "idle" | "creating" | "checkout" | "confirming" | "done" | "pending" | "error";

const POLL_MS = 2_000;
const POLL_FOR_MS = 30_000;

/**
 * F5.1: the job's client buys a boost (BR-18). Same money rule as unlocks: the app never
 * decides a payment worked; only the server's signed webhook switches the boost on, and the
 * screen polls GET /v1/boosts/{order_id} to see it.
 */
export default function BoostScreen() {
  const { jobId } = useLocalSearchParams<{ jobId: string }>();
  const { t } = useT();
  const queryClient = useQueryClient();
  const job = useJob(jobId);
  const options = useBoostOptions(jobId);
  // One order per tier per visit: a second tap or a retry continues the same order.
  const keys = useRef<Record<BoostTier, string>>({ urgent: makeIdempotencyKey(), wide: makeIdempotencyKey() });
  const [busy, setBusy] = useState<BoostTier | null>(null);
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
    setBusy(tier);
    try {
      setPhase("creating");
      const order = await api.post("/v1/boosts", {
        body: { job_id: jobId!, tier },
        idempotencyKey: keys.current[tier],
      });
      if (order.active) {
        setPhase("done");
      } else {
        setPhase("checkout");
        await openCheckout(order);
        const on = await confirm(order.order_id);
        if (!alive.current) return;
        setPhase(on ? "done" : "pending");
      }
      if (alive.current) {
        setMessage(null);
        refresh();
      }
    } catch (err) {
      const known = boostErrorMessage(err);
      if (known === null) {
        setPhase("done");
        refresh();
      } else {
        setPhase("error");
        setMessage(known || friendlyMessage(err));
        refresh(); // the choices may have changed (e.g. the gig started)
      }
    } finally {
      if (alive.current) setBusy(null);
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

  return (
    <Screen scroll>
      <View style={styles.head}>
        <Text variant="heading">{t("boost.title")}</Text>
        {job.data ? (
          <Text variant="caption" color="inkMuted">
            {job.data.title}
          </Text>
        ) : null}
      </View>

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

      {list.map((o) => (
        <TierCard
          key={o.tier}
          option={o}
          loading={busy === o.tier}
          disabled={working && busy !== o.tier}
          onBuy={() => void buy(o.tier as BoostTier)}
        />
      ))}

      <Text variant="caption" color="inkMuted">
        {t("boost.disclaimer")}
      </Text>
    </Screen>
  );
}

function TierCard({
  option,
  loading,
  disabled,
  onBuy,
}: {
  option: BoostOption;
  loading: boolean;
  disabled: boolean;
  onBuy: () => void;
}) {
  const { t } = useT();
  const copy = TIER_COPY[option.tier as BoostTier];
  const view = optionView(option);
  return (
    <Card>
      <View style={styles.row}>
        <Text variant="bodyStrong">{copy.title}</Text>
        {view.kind === "active" ? <Badge label={t("boost.runningBadge")} tone="teal" /> : null}
        {view.kind === "buy" || view.kind === "resume" ? <Text variant="bodyStrong">{view.price}</Text> : null}
      </View>
      <Text variant="caption" color="inkMuted">
        {copy.what}
      </Text>
      {view.kind === "buy" || view.kind === "resume" ? (
        <>
          {view.kind === "resume" ? (
            <Text variant="caption" color="inkMuted">
              {view.note}
            </Text>
          ) : null}
          <Button
            title={view.button}
            variant="accent"
            block
            loading={loading}
            disabled={disabled}
            accessibilityHint={t("boost.payHint", { title: copy.title })}
            onPress={onBuy}
          />
        </>
      ) : (
        <Text variant="caption">{view.note}</Text>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { gap: spacing.xs },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.sm },
});
