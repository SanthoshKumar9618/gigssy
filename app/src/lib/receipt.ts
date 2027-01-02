import type { Href } from "expo-router";
import { api } from "../api/instance";

/**
 * Where "See the receipt" goes: straight to the payment that was just made.
 * The list has no order number, so the newest payment of that kind is opened and its reference
 * compared. Anything unsure, or no internet, ends at the list of fees: never at a wrong receipt.
 */
export async function receiptHref(kind: "boost" | "subscription", gatewayOrderId: string): Promise<Href> {
  try {
    const { items } = await api.get("/v1/me/payments", {});
    const line = items.find((l) => l.kind === kind && !l.refund_id); // newest first
    if (line) {
      const payment = await api.get("/v1/me/payments/{payment_id}", { path: { payment_id: line.payment_id } });
      if (payment.reference === gatewayOrderId) return `/money/${line.payment_id}` as Href;
    }
  } catch {
    // the list shows its own error and "Try again"
  }
  return "/money?tab=fees" as Href;
}
