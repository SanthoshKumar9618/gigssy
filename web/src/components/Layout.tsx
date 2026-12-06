import type { ReactNode } from "react";
import { Link, Navigate, NavLink, Outlet, useLocation } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { isStaff, useAuth } from "../auth/AuthContext";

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

function CenteredCard({ children }: { children: ReactNode }) {
  return (
    <div style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: "1rem" }}>
      <div className="card" style={{ maxWidth: 460, display: "grid", gap: "0.75rem" }}>
        {children}
      </div>
    </div>
  );
}

/** Staff-only shell: login required, then the reviewer/admin role (the API enforces it too). */
export function AdminLayout() {
  const { state, logout } = useAuth();
  const location = useLocation();

  if (state.status === "loading") {
    return <CenteredCard>Checking your session…</CenteredCard>;
  }
  if (state.status === "anonymous") {
    return <Navigate to="/admin/login" replace state={{ from: location.pathname }} />;
  }
  if (!isStaff(state.me)) {
    return (
      <CenteredCard>
        <h1 style={{ margin: 0, fontSize: "1.2rem" }}>Not authorised</h1>
        <p style={{ margin: 0 }}>
          You're signed in as <strong>{state.me.display_name}</strong>, but this account has no{" "}
          <span className="mono">reviewer</span> or <span className="mono">admin</span> role.
        </p>
        <p style={{ margin: 0, fontSize: "0.85rem", color: "var(--color-ink-muted)" }}>
          Ask an admin to grant the role, then sign in again (roles are read at login).
        </p>
        <button type="button" className="btn btn-outline" onClick={() => void logout()}>
          Sign out
        </button>
      </CenteredCard>
    );
  }
  return <AdminShell name={state.me.display_name} roles={state.me.roles} onLogout={logout} />;
}

function AdminShell({ name, roles, onLogout }: { name: string; roles: string[]; onLogout: () => Promise<void> }) {
  const navItems = [
    { to: "/admin", label: "KPIs & Ops", end: true },
    { to: "/admin/kyc", label: "KYC Queue" },
    { to: "/admin/police-checks", label: "Police checks" },
    { to: "/admin/users", label: "Users" },
    { to: "/admin/jobs", label: "Jobs" },
    { to: "/admin/reports", label: "Reports & Safety" },
    { to: "/admin/orders", label: "Orders" },
    { to: "/admin/payments", label: "Refunds" },
    { to: "/admin/webhooks", label: "Webhook log" },
    { to: "/admin/dead-letters", label: "Dead letters" },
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
            STAFF DECISIONS AUDITED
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
        <div style={{ marginTop: "auto", display: "grid", gap: "0.5rem", fontSize: "0.78rem", color: "#a8a499" }}>
          <div>
            <div style={{ color: "#ffffff", fontWeight: 600 }}>{name}</div>
            <div className="mono">{roles.filter((r) => r === "reviewer" || r === "admin").join(" · ")}</div>
          </div>
          <button
            type="button"
            onClick={() => void onLogout()}
            style={{ background: "transparent", border: "1px solid #5b574d", color: "#d6d1c4", padding: "0.35rem", borderRadius: "var(--radius-sm)", cursor: "pointer" }}
          >
            Sign out
          </button>
          <Link to="/">← Public Web</Link>
        </div>
      </aside>
      <main style={{ padding: "2rem" }}>
        <Outlet />
      </main>
    </div>
  );
}
