import { NativeModules } from "react-native";
import type { Schemas } from "../api/types";
import { APP_ENV } from "../config/env";

/** Plans and boosts pay the same way: an order the server created. */
export type CheckoutOrder = Pick<Schemas["PlanOrderOut"], "order_id" | "gateway" | "gateway_order_id" | "payment_session_id" | "amount_paise" | "currency">;

/** This build or this server can't take payments. Nothing was charged. */
export class CheckoutUnavailable extends Error {
  constructor() {
    super("CHECKOUT_UNAVAILABLE");
  }
}

/**
 * The person closed the checkout, or the payment failed there. Never say "nothing was charged":
 * a UPI app can still finish a payment after its page was closed.
 */
export class CheckoutNotFinished extends Error {
  constructor() {
    super("CHECKOUT_NOT_FINISHED");
  }
}

type Sdk = typeof import("react-native-cashfree-pg-sdk");

/** Cashfree's native part, or null in Expo Go and in builds made before it was added. */
function cashfree(): Sdk["CFPaymentGatewayService"] | null {
  if (NativeModules.CashfreePgApi == null) return null;
  // On iPhone the package asks for native code in its first lines, so load it only after asking.
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- see above
  return (require("react-native-cashfree-pg-sdk") as Sdk).CFPaymentGatewayService;
}

/** Only the store app takes real money; test builds talk to servers on Cashfree's sandbox. */
const ENVIRONMENT = APP_ENV === "production" ? "PRODUCTION" : "SANDBOX";

/**
 * Opens Cashfree's checkout (UPI, cards, net banking) for an order the SERVER created, and
 * returns when its page closes.
 *
 * Returning does not mean "paid". The app never decides that: the screen then polls
 * GET /v1/plan/orders/{order_id} (or the boost's), which changes only when Cashfree's signed
 * webhook reaches the backend (doc 3, BR-12).
 */
export async function openCheckout(order: CheckoutOrder): Promise<void> {
  if (order.gateway !== "cashfree") throw new CheckoutUnavailable();
  const session = order.payment_session_id;
  if (!session) return; // already paid at Cashfree, the webhook is on its way: go and poll
  const gateway = cashfree();
  if (!gateway) throw new CheckoutUnavailable();

  gateway.removeCallback(); // left over from a checkout that never answered
  try {
    await new Promise<void>((resolve, reject) => {
      gateway.setCallback({
        onVerify: () => resolve(),
        onError: () => reject(new CheckoutNotFinished()),
      });
      gateway.doWebPayment({
        payment_session_id: session,
        orderID: order.gateway_order_id,
        environment: ENVIRONMENT,
      });
    });
  } finally {
    gateway.removeCallback();
  }
}
