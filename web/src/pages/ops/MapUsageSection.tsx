import { useQuery } from "@tanstack/react-query";
import { Coins, MapPin, Route, Search, type LucideIcon } from "lucide-react";
import { gigssyWebApi } from "../../api/client";
import type { Tone } from "./logic";

const KINDS: Record<string, { label: string; icon: LucideIcon }> = {
  search: { label: "Address searches", icon: Search },
  reverse: { label: "Addresses at a pin", icon: MapPin },
  route: { label: "Routes to a gig", icon: Route },
};

/** Searches stop at 70 % of the day's credits and routes at 95 % (backend maps/infra/allowance.py). */
function creditTone(used: number, limit: number): Tone {
  const share = used / limit;
  return share >= 0.95 ? "coral" : share >= 0.7 ? "amber" : "teal";
}

function Tile({ label, value, note, tone, icon: Icon }: { label: string; value: string; note?: string; tone: Tone; icon: LucideIcon }) {
  const border = tone === "amber" ? "var(--color-amber)" : tone === "coral" ? "var(--color-coral)" : "transparent";
  return (
    <div className="kpi-tile" style={{ borderColor: border }} role="group" aria-label={label}>
      <div className="kpi-tile-head">
        {label}
        <span className={tone === "ink" ? "icon-tile" : `icon-tile ${tone}`} aria-hidden>
          <Icon size={18} />
        </span>
      </div>
      <div className="kpi-value">{value}</div>
      {note && <div style={{ fontSize: "0.8125rem", color: "var(--color-ink-muted)" }}>{note}</div>}
    </div>
  );
}

/** Today's calls to the map provider and what is left of the plan. */
export function MapUsageSection() {
  const { data, isError } = useQuery({
    queryKey: ["admin-map-usage"],
    queryFn: gigssyWebApi.getMapUsage,
    retry: false,
    refetchInterval: 60_000,
  });

  let note = "";
  if (isError) note = "The map numbers can't be loaded. Trying again every minute.";
  else if (!data) note = "Loading…";
  else if (!data.search_on && !data.routes_on) note = "The map provider is not switched on. The app uses the phone's own address search.";
  else if (!data.counted) note = "Calls are not counted or limited: this API has no working Redis (REDIS_URL).";

  return (
    <section aria-label="Maps" style={{ display: "grid", gap: "0.75rem" }}>
      <h2 style={{ margin: 0, fontSize: "1rem" }}>Maps (since 5:30 am IST)</h2>
      {note || !data ? (
        <p style={{ margin: 0, fontSize: "0.875rem", color: "var(--color-ink-muted)" }}>{note}</p>
      ) : (
        <div className="kpi-grid">
          {data.credits_used !== null && data.credits_limit !== null && (
            <Tile
              label="Map credits used"
              value={`${data.credits_used} of ${data.credits_limit}`}
              note="Address search stops at 70%, routes at 95%"
              tone={creditTone(data.credits_used, data.credits_limit)}
              icon={Coins}
            />
          )}
          {data.calls.map((c) => (
            <Tile
              key={c.kind}
              label={KINDS[c.kind]?.label ?? c.kind}
              value={String(c.ok)}
              note={`${c.busy} refused (limit) · ${c.failed} failed`}
              tone={c.failed > 0 || c.busy > 0 ? "amber" : "teal"}
              icon={KINDS[c.kind]?.icon ?? MapPin}
            />
          ))}
        </div>
      )}
    </section>
  );
}
