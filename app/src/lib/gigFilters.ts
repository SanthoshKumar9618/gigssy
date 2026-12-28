/** What a person looks for on Find work, the same for the list and the map (redesign 6.5). */
export type StartsWhen = "soon" | "today" | "tomorrow" | "week";

export interface GigFilters {
  /** Empty = every kind of work. */
  categories: string[];
  radiusKm: number;
  starts: StartsWhen | null;
  /** Rupees for the whole gig; null = any. */
  minPay: number | null;
}

export const STARTS: readonly StartsWhen[] = ["soon", "today", "tomorrow", "week"];
export const MIN_PAYS = [300, 500, 1000, 2000] as const;

/** How many kinds of filter are on: the number on the filter button. */
export function filterCount(f: GigFilters, usualRadiusKm: number): number {
  return [f.categories.length > 0, f.starts !== null, f.minPay !== null, f.radiusKm !== usualRadiusKm].filter(Boolean).length;
}

/** The part of the API's query that the list and the map share. */
export function filterQuery(f: { categories: string[] | null; starts: StartsWhen | null; minPay: number | null }) {
  return {
    ...(f.categories?.length ? { category: [...f.categories].sort().join(",") } : {}),
    ...(f.starts ? { starts: f.starts } : {}),
    ...(f.minPay ? { min_pay_paise: f.minPay * 100 } : {}),
  };
}
