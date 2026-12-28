import type { Schemas } from "../api/types";
import { categoryLabel } from "../components/JobTicketCard";
import { translate as tr } from "../i18n";

type Applicant = Schemas["ApplicantOut"];

/** Side by side on a phone there is room for three. */
export const COMPARE_MAX = 3;

/** Only people still waiting for an answer, longest waiting first. */
export function comparable(list: Applicant[]): Applicant[] {
  return list.filter((a) => a.status === "pending").sort((a, b) => a.applied_at.localeCompare(b.applied_at));
}

export interface CompareRow {
  key: string;
  label: string;
  cells: { text: string; best: boolean }[];
}

/** Green = the highest number in the group. Nobody is best when all are the same, and "New" is not a low rating. */
function numbers(key: string, label: string, values: (number | null)[], show: (n: number) => string): CompareRow {
  const known = values.filter((v): v is number => v != null);
  const top = Math.max(...known);
  const differ = known.length > 0 && values.some((v) => v !== top);
  return {
    key,
    label,
    cells: values.map((v) => ({ text: v == null ? tr("cmp.new") : show(v), best: differ && v === top && v > 0 })),
  };
}

function checks(key: string, label: string, values: boolean[]): CompareRow {
  const differ = values.some(Boolean) && !values.every(Boolean);
  return { key, label, cells: values.map((v) => ({ text: tr(v ? "cmp.yes" : "cmp.no"), best: differ && v })) };
}

/** No no-shows and no distance: neither is shown to other people anywhere in the app. */
export function compareRows(people: Applicant[], category: string): CompareRow[] {
  const whole = (n: number) => String(n);
  return [
    numbers("rating", tr("cmp.rating"), people.map((p) => p.rating_avg ?? null), (n) => n.toFixed(1)),
    numbers("gigs", tr("cmp.gigs"), people.map((p) => p.jobs_done), whole),
    numbers("category", tr("cmp.category", { category: categoryLabel(category) }), people.map((p) => p.category_gigs ?? 0), whole),
    numbers("withYou", tr("cmp.withYou"), people.map((p) => p.gigs_with_me ?? 0), whole),
    checks("id", tr("job.idVerified"), people.map((p) => p.id_verified)),
    checks("police", tr("applicant.policeVerified"), people.map((p) => p.police_cleared)),
  ];
}

/** "Ravi Kumar" -> "Ravi": three columns leave no room for more. */
export const firstName = (name: string): string => name.trim().split(/\s+/)[0] || name;
