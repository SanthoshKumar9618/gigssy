import { ArrowRight, CheckCircle2, Lock, MapPin, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
import { StatusBadge } from "../components/StatusBadge";

const SAMPLE_TICKETS = [
  {
    id: "0194b1a0-1001",
    title: "Event usher — Koramangala tech meetup",
    category: "event_staff",
    area: "Koramangala 4th Block",
    pay: "₹800 fixed",
    slots: "2 slots",
    urgency: "urgent" as const,
    unlockFee: "₹29 unlock",
  },
  {
    id: "0194b1a0-1002",
    title: "Class 10 Maths home revision (2 hrs)",
    category: "tuition",
    area: "Indiranagar",
    pay: "₹700 fixed",
    slots: "1 slot",
    urgency: "today" as const,
    unlockFee: "₹49 unlock • Police check",
  },
  {
    id: "0194b1a0-1003",
    title: "Evening dog walk near Cubbon Park",
    category: "dog_walking",
    area: "Ashok Nagar",
    pay: "₹350 fixed",
    slots: "1 slot",
    urgency: "normal" as const,
    unlockFee: "₹29 unlock",
  },
];

export function LandingPage() {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "2.5rem" }}>
      <section className="card" style={{ padding: "2.25rem" }}>
        <div style={{ display: "flex", gap: "0.6rem", marginBottom: "0.75rem" }}>
          <StatusBadge label="Bengaluru Pilot" tone="teal" />
          <StatusBadge label="KYC Verified Only" tone="amber" />
        </div>
        <h1 style={{ fontSize: "2.25rem", maxWidth: "24ch" }}>
          Same-day local work, built on trust before contact.
        </h1>
        <p style={{ color: "var(--color-ink-muted)", maxWidth: "62ch", fontSize: "1.02rem" }}>
          Clients post a job ticket in seconds. Nearby verified freelancers apply. Only when a
          client accepts does the freelancer pay a ₹29–₹49 unlock fee to reveal phone, exact
          address, and the 360° entrance view.
        </p>
        <div style={{ display: "flex", gap: "0.75rem", marginTop: "1.25rem", flexWrap: "wrap" }}>
          <Link to="/safety" className="btn btn-primary">
            How Trust &amp; Unlock Works <ArrowRight size={16} />
          </Link>
          <Link to="/admin" className="btn btn-outline">
            Open Staff Ops Console
          </Link>
        </div>
      </section>

      <section>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
          <h2>Nearby Job Tickets (Preview)</h2>
          <span className="mono" style={{ fontSize: "0.78rem", color: "var(--color-ink-muted)" }}>
            Exact address &amp; phone masked until unlock
          </span>
        </div>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))",
            gap: "1rem",
            marginTop: "0.75rem",
          }}
        >
          {SAMPLE_TICKETS.map((job) => (
            <article key={job.id} className="card" style={{ display: "grid", gap: "0.65rem" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <StatusBadge
                  label={job.urgency}
                  tone={job.urgency === "urgent" ? "coral" : job.urgency === "today" ? "amber" : "ink"}
                />
                <span className="mono" style={{ fontSize: "0.78rem", color: "var(--color-ink-muted)" }}>
                  {job.slots}
                </span>
              </div>
              <h3 style={{ fontSize: "1.08rem", margin: 0 }}>{job.title}</h3>
              <div style={{ display: "flex", gap: "0.9rem", fontSize: "0.86rem", color: "var(--color-ink-muted)" }}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
                  <MapPin size={14} /> {job.area}
                </span>
                <span style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
                  <Lock size={14} /> {job.unlockFee}
                </span>
              </div>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  paddingTop: "0.5rem",
                  borderTop: "1px solid var(--color-border)",
                }}
              >
                <strong className="mono">{job.pay}</strong>
                <span style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem", fontSize: "0.8rem", color: "var(--color-teal)" }}>
                  <ShieldCheck size={15} /> Verified client
                </span>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="card">
        <h2>Core Loop Invariants</h2>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "1rem", marginTop: "0.75rem" }}>
          {[
            "Both sides pass ID + live selfie KYC before posting or applying.",
            "In-home, driving, and tuition categories require police clearance.",
            "Slot reservation uses database row locks so multi-slot gigs never overbook.",
            "Contact details unlock only after a signature-verified Razorpay/Cashfree webhook.",
          ].map((rule) => (
            <div key={rule} style={{ display: "flex", gap: "0.5rem", alignItems: "flex-start", fontSize: "0.9rem" }}>
              <CheckCircle2 size={18} color="#0d9488" style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{rule}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
