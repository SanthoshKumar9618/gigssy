import { Link, NavLink, Outlet } from "react-router-dom";
import { ShieldCheck } from "lucide-react";

export function PublicLayout() {
  return (
    <div>
      <header style={{ borderBottom: "1px solid var(--color-border)", background: "var(--color-surface)" }}>
        <div
          className="container"
          style={{ display: "flex", alignItems: "center", justifyContent: "space-between", height: 64 }}
        >
          <Link to="/" style={{ display: "flex", alignItems: "center", gap: "0.55rem", fontWeight: 700 }}>
            <ShieldCheck size={22} color="#0d9488" />
            <span style={{ fontFamily: "var(--font-display)", fontSize: "1.15rem" }}>GIGSSY</span>
            <span className="mono" style={{ fontSize: "0.72rem", color: "var(--color-ink-muted)" }}>
              BLR PILOT
            </span>
          </Link>
          <nav style={{ display: "flex", gap: "1.2rem", alignItems: "center", fontSize: "0.9rem" }}>
            <NavLink to="/">Marketplace</NavLink>
            <NavLink to="/safety">Safety &amp; DPDP</NavLink>
            <NavLink to="/admin" className="btn btn-outline">
              Staff Console
            </NavLink>
          </nav>
        </div>
      </header>
      <main className="container" style={{ paddingTop: "2rem", paddingBottom: "4rem" }}>
        <Outlet />
      </main>
    </div>
  );
}

export function AdminLayout() {
  const navItems = [
    { to: "/admin", label: "KPIs & Ops", end: true },
    { to: "/admin/kyc", label: "KYC Queue" },
    { to: "/admin/reports", label: "Reports & Safety" },
    { to: "/admin/payments", label: "Orders, Refunds & DLQ" },
  ];

  return (
    <div style={{ minHeight: "100vh", display: "grid", gridTemplateColumns: "230px 1fr" }}>
      <aside
        style={{
          background: "var(--color-ink)",
          color: "var(--color-paper)",
          padding: "1.25rem",
          display: "flex",
          flexDirection: "column",
          gap: "1.25rem",
        }}
      >
        <div>
          <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: "1.1rem" }}>
            GIGSSY ADMIN
          </div>
          <div className="mono" style={{ fontSize: "0.72rem", color: "#a8a499" }}>
            AUDITED • STAFF 2FA
          </div>
        </div>
        <nav style={{ display: "flex", flexDirection: "column", gap: "0.45rem" }}>
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              style={({ isActive }) => ({
                padding: "0.55rem 0.7rem",
                borderRadius: "var(--radius-sm)",
                fontSize: "0.875rem",
                background: isActive ? "rgba(255,255,255,0.12)" : "transparent",
                color: isActive ? "#ffffff" : "#d6d1c4",
              })}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div style={{ marginTop: "auto", fontSize: "0.78rem", color: "#a8a499" }}>
          <Link to="/">← Public Web</Link>
        </div>
      </aside>
      <main style={{ padding: "2rem" }}>
        <Outlet />
      </main>
    </div>
  );
}
