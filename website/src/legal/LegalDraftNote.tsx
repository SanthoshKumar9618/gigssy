import { LEGAL_TEXT_REVIEWED, LEGAL_UPDATED, LEGAL_VERSION } from "./logic";

/** Shown until a lawyer has checked the texts. Also used by the Refunds page. */
export function LegalDraftNote() {
  if (LEGAL_TEXT_REVIEWED) return null;
  return (
    <strong role="note" style={{ display: "block", marginTop: "0.5rem", color: "var(--color-coral)" }}>
      Draft: this text has not been reviewed by a lawyer yet.
    </strong>
  );
}

export function LegalMeta() {
  return (
    <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>
      Version {LEGAL_VERSION} · last updated {LEGAL_UPDATED}
      <LegalDraftNote />
    </p>
  );
}
