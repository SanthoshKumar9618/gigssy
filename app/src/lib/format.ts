/** Money is paise (integers) everywhere; only the UI turns it into rupees. */
export function formatRupeesFromPaise(paise: number): string {
  return `₹${(paise / 100).toFixed(paise % 100 === 0 ? 0 : 2)}`;
}

const PAY_UNIT: Record<string, string> = {
  hour: "per hour",
  half_day: "per half day",
  day: "per day",
  fixed: "fixed",
};

/** What the pay is for: "per hour", "fixed"... An unknown unit from a newer API is shown as is. */
export const payUnitLabel = (unit: string): string => PAY_UNIT[unit] ?? unit.replace(/_/g, " ");

/** The API speaks UTC; people in India read IST. */
export function formatUtcToIst(isoUtc: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(isoUtc));
}
