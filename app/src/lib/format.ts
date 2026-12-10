/** Money is paise (integers) everywhere; only the UI turns it into rupees. */
export function formatRupeesFromPaise(paise: number): string {
  return `₹${(paise / 100).toFixed(paise % 100 === 0 ? 0 : 2)}`;
}

import { type StringKey, translate } from "../i18n";

const PAY_UNIT: Record<string, StringKey> = {
  hour: "payUnit.hour",
  half_day: "payUnit.half_day",
  day: "payUnit.day",
  fixed: "payUnit.fixed",
};

/** What the pay is for: "per hour", "fixed"... An unknown unit from a newer API is shown as is. */
export const payUnitLabel = (unit: string): string => {
  const key = PAY_UNIT[unit];
  return key ? translate(key) : unit.replace(/_/g, " ");
};

/** The API speaks UTC; people in India read IST. */
export function formatUtcToIst(isoUtc: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(isoUtc));
}
