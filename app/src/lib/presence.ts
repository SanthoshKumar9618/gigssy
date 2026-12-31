import type { Presence } from "../api/presence";
import { translate as tr } from "../i18n";
import { clock } from "./format";
import { istDay, shortWhen } from "./notifications";

/** "Online", "Last seen 3:02 pm", "Last seen Yesterday, 3:02 pm" or "Last seen 3 Dec". */
export function presenceText(p: Presence, now: Date = new Date()): string {
  if (p.online) return tr("presence.online");
  const yesterday = istDay(new Date(now.getTime() - 86_400_000).toISOString());
  const at = istDay(p.last_seen_at) === yesterday ? `, ${clock(new Date(p.last_seen_at))}` : "";
  return tr("presence.lastSeen", { when: shortWhen(p.last_seen_at, now) + at });
}
