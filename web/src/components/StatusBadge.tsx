import type { CSSProperties } from "react";

interface StatusBadgeProps {
  label: string;
  tone?: "amber" | "teal" | "coral" | "ink";
}

const TONES: Record<NonNullable<StatusBadgeProps["tone"]>, CSSProperties> = {
  amber: { background: "var(--color-amber-soft)", color: "var(--color-amber-ink, #92400e)" },
  teal: { background: "var(--color-teal-soft)", color: "var(--color-teal-ink, #115e59)" },
  coral: { background: "var(--color-coral-soft)", color: "var(--color-coral-ink, #9f1239)" },
  ink: { background: "var(--color-neutral-soft, #ede9df)", color: "var(--color-neutral-ink, var(--color-ink))" },
};

export function StatusBadge({ label, tone = "ink" }: StatusBadgeProps) {
  return (
    <span
      className="mono status-badge"
      style={{
        ...TONES[tone],
        display: "inline-block",
        fontSize: "0.72rem",
        fontWeight: 600,
        padding: "0.18rem 0.55rem",
        borderRadius: "999px",
        textTransform: "uppercase",
      }}
    >
      {label}
    </span>
  );
}
