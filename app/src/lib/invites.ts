import { clock, formatStart } from "./format";
import { translate as tr } from "../i18n";

/** Server limits (backend jobs/domain/models.py): the head start, and the time a gig must be public. */
export const MAX_INVITES = 20;
const HEAD_START_MS = 30 * 60_000;
const PUBLIC_AT_LEAST_MS = 30 * 60_000;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** "/jobs/new?invite=id,id". The server checks again that they are favourites. */
export const inviteHref = (ids: string[]): string => `/jobs/new?invite=${ids.slice(0, MAX_INVITES).join(",")}`;

export function parseInvites(param: string | undefined): string[] {
  const ids = (param ?? "").split(",").filter((id) => UUID.test(id));
  return [...new Set(ids)].slice(0, MAX_INVITES);
}

/** Do invited people get their 30 minutes, or does the gig start too soon for that? */
export function hasHeadStart(startsAt: string | null, now: Date = new Date()): boolean {
  return startsAt != null && Date.parse(startsAt) - now.getTime() >= HEAD_START_MS + PUBLIC_AT_LEAST_MS;
}

/** Still only for invited people? The moment is in the server's answer; the page may be older. */
export const isHeld = (publicFrom: string | null | undefined, now: Date = new Date()): publicFrom is string =>
  !!publicFrom && Date.parse(publicFrom) > now.getTime();

/** "3:30 pm" today, with the day when it is another one. */
export function heldUntil(publicFrom: string, now: Date = new Date()): string {
  const at = new Date(publicFrom);
  const today = formatStart(now.toISOString(), now).split(", ")[0];
  const full = formatStart(publicFrom, now);
  return full.startsWith(`${today}, `) ? clock(at) : full;
}

export function workedWithYou(gigs: number): string {
  if (gigs === 1) return tr("fav.once");
  return gigs === 2 ? tr("fav.twice") : tr("fav.times", { n: gigs });
}
