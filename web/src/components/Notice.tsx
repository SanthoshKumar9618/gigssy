import { Link } from "react-router-dom";

export interface NoticeValue {
  tone: "teal" | "coral";
  text: string;
  /** The next thing to do, when there is one. */
  link?: { to: string; label: string };
}

/** Result of a staff action: green for done, red for refused/failed. Screen readers hear it. */
export function Notice({ value, onClose }: { value: NoticeValue; onClose?: () => void }) {
  const teal = value.tone === "teal";
  return (
    <div
      className="card"
      role={teal ? "status" : "alert"}
      style={{
        display: "flex",
        justifyContent: "space-between",
        gap: "1rem",
        borderColor: teal ? "var(--color-teal)" : "var(--color-coral)",
        background: teal ? "var(--color-teal-soft)" : "var(--color-coral-soft)",
      }}
    >
      <span>
        {value.text} {value.link && <Link to={value.link.to}>{value.link.label}</Link>}
      </span>
      {onClose && (
        <button type="button" className="btn btn-outline" onClick={onClose} aria-label="Dismiss message">
          ×
        </button>
      )}
    </div>
  );
}
