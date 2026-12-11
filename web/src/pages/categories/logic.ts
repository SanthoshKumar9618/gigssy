import type { CategoryCreate } from "../../api/types";
import { rupeesToPaise } from "../payments/logic";

/**
 * Category form rules, kept apart from the page so they're unit-tested. The server checks
 * everything again (payments/application/categories.py); these only stop an admin sending
 * something it will refuse.
 */
export const CODE_RE = /^[a-z_]{2,32}$/;
export const MIN_PAISE = 100; // ₹1
export const MAX_PAISE = 100_000; // ₹1,000

/** "Lifeguard (swimming pools)" -> "lifeguard_swimming_pools" (the admin can edit it). */
export function suggestCode(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32)
    .replace(/_+$/, "");
}

export interface CategoryForm {
  name: string;
  code: string;
  police: boolean;
  sortOrder: string;
  /** rupees; "" = the default (₹49 with a police check, else ₹29) */
  unlock: string;
  /** rupees; "" = ₹49 */
  urgent: string;
  /** rupees; "" = ₹29 */
  wide: string;
  reason: string;
}

export const emptyForm = (): CategoryForm => ({
  name: "",
  code: "",
  police: false,
  sortOrder: "80",
  unlock: "",
  urgent: "",
  wide: "",
  reason: "",
});

export const defaultUnlockRupees = (police: boolean) => (police ? 49 : 29);

function priceProblem(raw: string, label: string): string | null {
  if (raw.trim() === "") return null;
  const p = rupeesToPaise(raw);
  if (p === null || p < MIN_PAISE || p > MAX_PAISE) return `${label}: enter ₹1 to ₹1,000, e.g. 39.`;
  return null;
}

/** First problem with the form, or null when the server should accept it. */
export function categoryFormProblem(f: CategoryForm): string | null {
  const name = f.name.trim();
  if (name.length < 2 || name.length > 60) return "Name: 2 to 60 characters.";
  if (!CODE_RE.test(f.code)) return "Code: 2 to 32 lower-case letters or _ (it can't be changed later).";
  const order = Number(f.sortOrder);
  if (!/^\d+$/.test(f.sortOrder.trim()) || order > 1000) return "Order: a whole number from 0 to 1000.";
  return (
    priceProblem(f.unlock, "Unlock price") ??
    priceProblem(f.urgent, "URGENT boost") ??
    priceProblem(f.wide, "Wider reach boost") ??
    (f.reason.trim().length < 5 || f.reason.trim().length > 300 ? "Why: 5 to 300 characters (audit log)." : null)
  );
}

/** The exact request body; empty prices are left out so the server uses its defaults. */
export function createRequest(f: CategoryForm): CategoryCreate {
  const body: CategoryCreate = {
    code: f.code,
    name: f.name.trim().replace(/\s+/g, " "),
    requires_police_check: f.police,
    sort_order: Number(f.sortOrder),
    reason: f.reason.trim(),
  };
  const unlock = f.unlock.trim() ? rupeesToPaise(f.unlock) : null;
  const urgent = f.urgent.trim() ? rupeesToPaise(f.urgent) : null;
  const wide = f.wide.trim() ? rupeesToPaise(f.wide) : null;
  if (unlock !== null) body.unlock_paise = unlock;
  if (urgent !== null) body.boost_urgent_paise = urgent;
  if (wide !== null) body.boost_wide_paise = wide;
  return body;
}
