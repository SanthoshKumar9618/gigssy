import { StatusBadge } from "../components/StatusBadge";

export function SafetyPrivacyPage() {
  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div className="card">
        <StatusBadge label="DPDP Rules & UIDAI Safe" tone="teal" />
        <h1 style={{ marginTop: "0.5rem" }}>Safety, Privacy &amp; Refund Policy</h1>
        <p style={{ color: "var(--color-ink-muted)" }}>
          Gigssy keeps personal data minimal, encrypted at rest, and erasable on request.
        </p>
      </div>

      <div className="card">
        <h3>1. Aadhaar &amp; KYC Handling</h3>
        <p>
          Full Aadhaar numbers are never stored in Gigssy databases. Reviewers inspect masked
          verification uploads via 60-second signed URLs, and only the ID type, last 4 characters,
          and approval decision are retained. KYC images are scheduled for deletion 30 days after
          review decision.
        </p>
      </div>

      <div className="card">
        <h3>2. DPDP Account Deletion &amp; Data Export</h3>
        <p>
          Users can request a JSON data export or account erasure inside the mobile app. Erasure
          enters a 7-day undo window before anonymising name, phone hash, bio, avatar, and deleting
          KYC media while retaining legally mandated payment ledger entries anonymously.
        </p>
      </div>

      <div className="card">
        <h3>3. Unlock Refunds &amp; Two-Person Approval</h3>
        <p>
          If a client cancels a job after a freelancer paid to unlock contact details, a full
          unlock refund is triggered automatically. Manual refunds require separate requester and
          approver staff accounts.
        </p>
      </div>
    </div>
  );
}
