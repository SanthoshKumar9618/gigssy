import { ArrowRight, CheckCircle2, Lock, MapPin, ShieldCheck } from "lucide-react";
import { Link } from "react-router";
import { StatusBadge } from "../components/StatusBadge";

const STEPS = [
  {
    icon: ShieldCheck,
    title: "1. Everyone is verified",
    text: "Clients and freelancers pass ID + live selfie KYC before they can post or apply.",
  },
  {
    icon: MapPin,
    title: "2. Post or find nearby gigs",
    text: "Clients post a job ticket; freelancers nearby see the area and the pay.",
  },
  {
    icon: Lock,
    title: "3. Contact opens after acceptance",
    text: "When the client accepts, the freelancer opens the contact free: phone numbers in chat and the entrance photo. Applying needs a plan; the first days are free.",
  },
];

export function LandingPage() {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "2.5rem" }}>
      <section className="card" style={{ padding: "2.25rem" }}>
        <div style={{ display: "flex", gap: "0.6rem", marginBottom: "0.75rem" }}>
          <StatusBadge label="Across India" tone="teal" />
          <StatusBadge label="KYC Verified Only" tone="amber" />
        </div>
        <h1 style={{ fontSize: "2.25rem", maxWidth: "24ch" }}>
          Same-day local work, built on trust before contact.
        </h1>
        <p style={{ color: "var(--color-ink-muted)", maxWidth: "62ch", fontSize: "1.02rem" }}>
          Clients post a job ticket in seconds. Nearby verified freelancers apply with a plan
          that starts with free days. Once a client accepts, the contact opens free: phone
          numbers in chat and the 360° entrance view.
        </p>
        <div style={{ display: "flex", gap: "0.75rem", marginTop: "1.25rem", flexWrap: "wrap" }}>
          <Link to="/safety" className="btn btn-primary">
            How Trust Works <ArrowRight size={16} />
          </Link>
          <Link to="/admin" className="btn btn-outline">
            Open Staff Ops Console
          </Link>
        </div>
      </section>

      <section>
        <h2>How Gigssy works</h2>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
            gap: "1rem",
            marginTop: "0.75rem",
          }}
        >
          {STEPS.map(({ icon: Icon, title, text }) => (
            <article key={title} className="card" style={{ display: "grid", gap: "0.5rem" }}>
              <Icon size={22} color="var(--color-teal)" />
              <h3 style={{ fontSize: "1.05rem", margin: 0 }}>{title}</h3>
              <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>{text}</p>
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
            "Plan days are added only after a signature-verified payment webhook.",
          ].map((rule) => (
            <div key={rule} style={{ display: "flex", gap: "0.5rem", alignItems: "flex-start", fontSize: "0.9rem" }}>
              <CheckCircle2 size={18} color="var(--color-teal)" style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{rule}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
