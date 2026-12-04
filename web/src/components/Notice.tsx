export interface NoticeValue {
  tone: "teal" | "coral";
  text: string;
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
      <span>{value.text}</span>
      {onClose && (
        <button type="button" className="btn btn-outline" onClick={onClose} aria-label="Dismiss message">
          ×
        </button>
      )}
    </div>
  );
}
