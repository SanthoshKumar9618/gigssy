import { translate as tr } from "../i18n";
import { formatRupeesFromPaise, formatStart, payUnitLabel } from "./format";

/** What the share sheet sends for a gig: only what everyone in the feed sees. Never the address. */
export function gigText(j: { title: string; area_label: string; starts_at: string; pay_paise: number; pay_unit: string }): string {
  return tr("share.gig", {
    title: j.title,
    area: j.area_label,
    when: formatStart(j.starts_at),
    pay: `${formatRupeesFromPaise(j.pay_paise)} ${payUnitLabel(j.pay_unit)}`,
  });
}

/** Your own public page, in words. Other people's pages can't be shared: that is theirs to do. */
export function myProfileText(p: { display_name: string; jobs_done: number; rating_avg?: number | null }, city: string | null): string {
  const lines = [tr("share.me", { name: p.display_name, place: city ? `, ${city}` : "" })];
  if (p.jobs_done > 0) lines.push(tr("share.meGigs", { n: p.jobs_done }));
  if (p.rating_avg != null) lines.push(tr("share.meRating", { rating: p.rating_avg.toFixed(1) }));
  return [...lines, tr("share.app")].join("\n");
}
