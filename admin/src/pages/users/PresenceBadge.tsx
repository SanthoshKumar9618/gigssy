import type { PresenceAnswer } from "./usePresence";
import { lastSeen, when } from "./logic";

/** Green "Online" or red "Offline" with the last time; the word says it too, not only the colour. */
export function PresenceBadge({ userId, presence }: { userId: string; presence: PresenceAnswer }) {
  if (!presence.people) return <span title={presence.failed ? "Could not be read" : undefined}>{presence.failed ? "—" : "…"}</span>;
  const p = presence.people.get(userId);
  const hides = p?.hidden && (
    <span className="presence-note" title="Other people in the app don't see this">
      hidden in the app
    </span>
  );
  if (p && p.online === null) return <span className="presence">{hides}</span>; // a reviewer isn't told more
  return (
    <span className="presence">
      <span className={p?.online ? "presence-pill on" : "presence-pill off"}>{p?.online ? "Online" : "Offline"}</span>
      {!p?.online && (
        <span className="presence-note" title={p?.last_seen_at ? when(p.last_seen_at) : undefined}>
          {p?.last_seen_at ? `last seen ${lastSeen(p.last_seen_at)}` : "not seen yet"}
        </span>
      )}
      {hides}
    </span>
  );
}
