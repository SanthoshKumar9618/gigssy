import type { Schemas } from "../api/types";

export type UnlockOrder = Schemas["UnlockOut"];
/** Unlocks and boosts pay the same way: an order the server created. */
export type CheckoutOrder = Pick<UnlockOrder, "order_id" | "gateway" | "gateway_order_id" | "amount_paise" | "currency">;

export class CheckoutUnavailable extends Error {
  constructor() {
    super("CHECKOUT_UNAVAILABLE");
  }
}

/**
 * Opens the payment gateway's checkout for an order the SERVER created.
 *
 * The app never decides that a payment succeeded: after checkout it polls
 * GET /v1/unlocks/{order_id} (or /v1/boosts/{order_id}), which turns `unlocked` only when the gateway's signed webhook
 * reaches the backend (doc 3, BR-12).
 *
 * Razorpay's checkout is a native module (`react-native-razorpay`). Expo Go can't load native
 * modules, so this needs the EAS development/production build (F0-A step 5) and live Razorpay
 * keys on the server. Until then it refuses honestly instead of pretending to pay.
 */
export async function openCheckout(_order: CheckoutOrder): Promise<void> {
  throw new CheckoutUnavailable();
}
