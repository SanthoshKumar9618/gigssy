import { Eye } from "lucide-react";

/** How long private images stay on screen, with a button to hide them sooner. */
export function HideTimer({ remaining, what, onHide }: { remaining: number; what: string; onHide: () => void }) {
  const tone = remaining > 15 ? "teal" : remaining > 0 ? "amber" : "coral";
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
      <span className="hide-timer mono" data-tone={tone}>
        <Eye size={14} aria-hidden />
        {remaining > 0 ? `${what} in ${remaining} s` : "Hidden"}
      </span>
      {remaining > 0 && (
        <button type="button" className="btn btn-outline" onClick={onHide}>
          Hide now
        </button>
      )}
    </div>
  );
}
