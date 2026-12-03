import React, { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { friendlyMessage, isApiError, makeIdempotencyKey } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys } from "../../src/api/queries";
import { formatRupeesFromPaise } from "../../src/lib/format";
import { CheckoutUnavailable, openCheckout, type UnlockOrder } from "../../src/payments/checkout";
import { Button, Card, Screen, Text } from "../../src/ui";

type Phase = "idle" | "creating" | "checkout" | "confirming" | "unlocked" | "pending" | "error";

const POLL_MS = 2_000;
const POLL_FOR_MS = 30_000;

export default function UnlockScreen() {
  const { applicationId, jobId } = useLocalSearchParams<{ applicationId: string; jobId?: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const orderKey = useRef(makeIdempotencyKey()); // one order per visit, even if "Pay" is retried
  const [order, setOrder] = useState<UnlockOrder | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    []
  );

  async function confirm(orderId: string) {
    setPhase("confirming");
    const until = Date.now() + POLL_FOR_MS;
    while (alive.current && Date.now() < until) {
      try {
        const o = await api.get("/v1/unlocks/{order_id}", { path: { order_id: orderId } });
        if (o.unlocked) {
          setPhase("unlocked");
          void queryClient.invalidateQueries({ queryKey: queryKeys.myApplications });
          if (jobId) void queryClient.invalidateQueries({ queryKey: queryKeys.job(jobId) });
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
        setPhase("unlocked");
        return;
      }
      setPhase("checkout");
      await openCheckout(o);
      await confirm(o.order_id);
    } catch (err) {
      setPhase("error");
      if (err instanceof CheckoutUnavailable) {
        setMessage("Online payment isn't available in this version of the app yet. Nothing was charged.");
      } else if (isApiError(err, "ALREADY_UNLOCKED")) {
        setPhase("unlocked");
      } else {
        setMessage(friendlyMessage(err));
      }
    }
  }

  return (
    <Screen scroll>
      <Text variant="title">Unlock client contact</Text>
      <Text variant="body" color="inkMuted">
        Pay a small one-time fee to see the client's phone number, exact address and entrance
        photo. If the client cancels the gig, you get it back automatically.
      </Text>

      {order ? (
        <Card>
          <Text variant="label" color="inkMuted">
            Amount
          </Text>
          <Text variant="money">{formatRupeesFromPaise(order.amount_paise)}</Text>
        </Card>
      ) : null}

      {phase === "unlocked" ? (
        <>
          <Card>
            <Text variant="bodyStrong" color="tealInk">
              Contact unlocked.
            </Text>
          </Card>
          {jobId ? (
            <Button title="See address & chat" variant="accent" block onPress={() => router.replace(`/jobs/${jobId}`)} />
          ) : null}
        </>
      ) : phase === "pending" ? (
        <Card>
          <Text variant="body">
            We haven't had the bank's confirmation yet. If money left your account, the contact
            unlocks by itself within a few minutes, or it is refunded.
          </Text>
          {order ? (
            <Button title="Check again" variant="secondary" block onPress={() => void confirm(order.order_id)} />
          ) : null}
        </Card>
      ) : (
        <Button
          title={
            phase === "confirming"
              ? "Confirming payment…"
              : order
                ? `Pay ${formatRupeesFromPaise(order.amount_paise)}`
                : "Continue to payment"
          }
          variant="accent"
          block
          loading={phase === "creating" || phase === "checkout" || phase === "confirming"}
          onPress={() => void pay()}
        />
      )}

      {message ? (
        <Card>
          <Text variant="caption" color="coralInk">
            {message}
          </Text>
        </Card>
      ) : null}
    </Screen>
  );
}
