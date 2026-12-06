import React, { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Alert, StyleSheet, View } from "react-native";
import { friendlyMessage, makeIdempotencyKey } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useJob, useMeta } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { LocationBlock } from "../../src/components/LocationBlock";
import { PosterAvatar } from "../../src/components/PosterAvatar";
import { formatRupeesFromPaise } from "../../src/lib/format";
import { alreadyUnlocked, unlockErrorMessage, unlockPriceFor } from "../../src/lib/unlock";
import { openCheckout, type UnlockOrder } from "../../src/payments/checkout";
import { spacing } from "../../src/theme/tokens";
import { Badge, Button, Card, ErrorState, LoadingState, Screen, Text } from "../../src/ui";

type Phase = "idle" | "creating" | "checkout" | "confirming" | "unlocked" | "pending" | "error";

const POLL_MS = 2_000;
const POLL_FOR_MS = 30_000;

const WHAT_YOU_GET = [
  "Exact address and map pin",
  "Chat with the client",
  "Entrance photo, if the client added one",
  "Money back automatically if the client cancels",
];

export default function UnlockScreen() {
  const { applicationId, jobId } = useLocalSearchParams<{ applicationId: string; jobId?: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const job = useJob(jobId);
  const meta = useMeta();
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
      setPhase("checkout");
      await openCheckout(o);
      await confirm(o.order_id);
    } catch (err) {
      const known = unlockErrorMessage(err);
      if (known === null) {
        markUnlocked();
        return;
      }
      setPhase("error");
      setMessage(known || friendlyMessage(err));
    }
  }

  async function openChat() {
    try {
      const res = await api.get("/v1/applications/{application_id}/conversation", {
        path: { application_id: applicationId! },
      });
      router.push(`/chat/${res.conversation_id}`);
    } catch (err) {
      Alert.alert("Chat", friendlyMessage(err));
    }
  }

  if (jobId && job.isPending) return <LoadingState label="Loading the gig…" />;

  // Never offer "Pay" for a gig we couldn't load: it may be unlocked already, or gone. A payment
  // in progress stays on screen whatever happens to the gig.
  if (jobId && phase === "idle" && failedToLoad(job)) {
    return <ErrorState message={friendlyMessage(job.error)} onRetry={() => void job.refetch()} retrying={job.isFetching} />;
  }

  const j = job.data;
  const unlocked = phase === "unlocked" || alreadyUnlocked(j);
  const price = order?.amount_paise ?? unlockPriceFor(meta.data?.categories, j?.category);

  if (unlocked) {
    return (
      <Screen scroll>
        <Card>
          <Badge label="Unlocked" tone="teal" />
          <View style={styles.contact}>
            <PosterAvatar userId={j?.client_id ?? null} name={j?.client_name ?? "Client"} size={48} />
            <View style={styles.flex}>
              <Text variant="heading">{j?.client_name ?? "Your client"}</Text>
              <View style={styles.badges}>
                {j?.client_verified ? <Badge label="ID verified" tone="teal" /> : null}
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
              The address is loading. Pull down on the gig page if it doesn't show.
            </Text>
          </Card>
        ) : null}
        <Button title="Chat with the client" variant="accent" block onPress={() => void openChat()} />
        {jobId ? <Button title="Open the gig" variant="secondary" block onPress={() => router.replace(`/jobs/${jobId}`)} /> : null}
      </Screen>
    );
  }

  return (
    <Screen scroll>
      <Text variant="title">Unlock client contact</Text>
      {j ? (
        <Text variant="body" color="inkMuted">
          {j.title} · {j.area_label}
        </Text>
      ) : null}

      <Card>
        <Text variant="label" color="inkMuted">
          One-time fee
        </Text>
        <Text variant="money">{price != null ? formatRupeesFromPaise(price) : "Shown at checkout"}</Text>
        {WHAT_YOU_GET.map((line) => (
          <Text key={line} variant="caption" color="inkMuted">
            • {line}
          </Text>
        ))}
      </Card>

      {phase === "pending" ? (
        <Card>
          <Text variant="body">
            We haven't had the bank's confirmation yet. If money left your account, the contact
            unlocks by itself within a few minutes, or it is refunded.
          </Text>
          {order ? <Button title="Check again" variant="secondary" block onPress={() => void confirm(order.order_id)} /> : null}
        </Card>
      ) : (
        <Button
          title={
            phase === "confirming"
              ? "Confirming payment…"
              : price != null
                ? `Pay ${formatRupeesFromPaise(price)} to unlock`
                : "Pay to unlock"
          }
          variant="accent"
          block
          loading={phase === "creating" || phase === "checkout" || phase === "confirming"}
          onPress={() => void pay()}
        />
      )}
      {phase === "confirming" ? (
        <Text variant="caption" color="inkMuted">
          Waiting for the bank. Keep this screen open; it updates by itself.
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
});
