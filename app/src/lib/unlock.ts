import { isApiError } from "../api/client";
import { CheckoutUnavailable } from "../payments/checkout";

/**
 * Unlock screen rules, kept apart from the screen so they're unit-tested.
 * The price shown before paying comes from /v1/meta (the category's unlock_paise); the
 * server's order amount is what is actually charged and replaces it once the order exists.
 */
export function unlockPriceFor(
  categories: { code: string; unlock_paise: number }[] | undefined,
  category: string | undefined,
): number | null {
  if (!categories || !category) return null;
  return categories.find((c) => c.code === category)?.unlock_paise ?? null;
}

/**
 * What the person sees when paying fails. Null = it actually worked (already unlocked);
 * "" = not a known case: the screen falls back to the generic friendlyMessage.
 */
export function unlockErrorMessage(err: unknown): string | null {
  if (err instanceof CheckoutUnavailable) {
    return "Online payment isn't switched on yet: it needs the Razorpay account and the Gigssy app build. Nothing was charged.";
  }
  if (isApiError(err, "ALREADY_UNLOCKED")) return null;
  if (isApiError(err, "PAYMENT_UNAVAILABLE")) return "Payments are busy right now. Nothing was charged; try again in a minute.";
  if (isApiError(err, "NOT_ACCEPTED")) return "You can unlock only after the client accepts you.";
  if (isApiError(err, "PRICE_NOT_SET")) return "Unlocking isn't priced for this kind of gig yet. Nothing was charged.";
  return "";
}

/** The application is already unlocked (coming back to the screen, or from the inbox). */
export function alreadyUnlocked(job: { my_application_status?: string | null; address_revealed?: boolean } | undefined) {
  return !!job && (job.my_application_status === "unlocked" || job.address_revealed === true);
}
