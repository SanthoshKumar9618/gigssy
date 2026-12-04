import { ArrowRight, CheckCircle2, Lock, MapPin, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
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
    text: "Clients post a job ticket; freelancers nearby see the area and pay, never the address.",
  },
  {
    icon: Lock,
    title: "3. Unlock after acceptance",
    text: "Only when the client accepts does the freelancer pay a small unlock fee to see the phone, exact address and entrance photo.",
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
          client accepts does the freelancer pay a small unlock fee to reveal phone, exact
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
              <Icon size={22} color="#0d9488" />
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
