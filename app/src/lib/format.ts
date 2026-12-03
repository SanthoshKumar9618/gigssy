/** Money is paise (integers) everywhere; only the UI turns it into rupees. */
export function formatRupeesFromPaise(paise: number): string {
  return `₹${(paise / 100).toFixed(paise % 100 === 0 ? 0 : 2)}`;
}

/** The API speaks UTC; people in India read IST. */
export function formatUtcToIst(isoUtc: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(isoUtc));
}
