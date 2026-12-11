import { useState, type ReactNode } from "react";
import { Link, Navigate, NavLink, Outlet, useLocation } from "react-router";
import { Menu, ShieldCheck, X } from "lucide-react";
import { isStaff, useAuth } from "../auth/AuthContext";

export function PublicLayout() {
  return (
    <div>
      <header style={{ borderBottom: "1px solid var(--color-border)", background: "var(--color-surface)" }}>
        <div className="container public-header">
          <Link to="/" style={{ display: "flex", alignItems: "center", gap: "0.55rem", fontWeight: 700 }}>
            <ShieldCheck size={22} color="#0d9488" />
            <span style={{ fontFamily: "var(--font-display)", fontSize: "1.15rem" }}>GIGSSY</span>
            <span className="mono public-tag" style={{ fontSize: "0.72rem", color: "var(--color-ink-muted)" }}>
              BLR PILOT
            </span>
          </Link>
          <nav className="public-nav">
            <NavLink to="/">Marketplace</NavLink>
            <NavLink to="/safety">Safety &amp; DPDP</NavLink>
            <NavLink to="/admin" className="btn btn-outline">
              Staff Console
            </NavLink>
          </nav>
        </div>
      </header>
      <main className="container" style={{ paddingTop: "2rem", paddingBottom: "2rem" }}>
        <Outlet />
      </main>
      <footer className="container" style={{ paddingBottom: "3rem", display: "flex", gap: "1.25rem", flexWrap: "wrap" }}>
        <Link to="/terms">Terms of use</Link>
        <Link to="/privacy">Privacy policy</Link>
        <Link to="/delete-account">Delete your account</Link>
      </footer>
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
    { to: "/admin/metrics", label: "Weekly metrics" },
    { to: "/admin/kyc", label: "KYC Queue" },
    { to: "/admin/police-checks", label: "Police checks" },
    { to: "/admin/users", label: "Users" },
    { to: "/admin/jobs", label: "Jobs" },
    { to: "/admin/reports", label: "Reports & Safety" },
    { to: "/admin/no-shows", label: "No-shows" },
    { to: "/admin/deletions", label: "Deletions" },
    { to: "/admin/orders", label: "Orders" },
    { to: "/admin/payments", label: "Refunds" },
    { to: "/admin/categories", label: "Categories" },
    { to: "/admin/prices", label: "Prices" },
    { to: "/admin/webhooks", label: "Webhook log" },
    { to: "/admin/dead-letters", label: "Dead letters" },
  ];

  // Phones, tablets and narrow windows (CSS, under 900 px): the sidebar becomes a top bar and
  // this flag opens the menu. On wider screens the menu is always shown and the flag is unused.
  const [menuOpen, setMenuOpen] = useState(false);
  const close = () => setMenuOpen(false);

  return (
    <div className="admin-shell">
      <aside className="admin-side" data-open={menuOpen ? "true" : "false"}>
        <div className="admin-side-top">
          <div>
            <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: "1.1rem" }}>
              GIGSSY ADMIN
            </div>
            <div className="mono" style={{ fontSize: "0.72rem", color: "#a8a499" }}>
              STAFF DECISIONS AUDITED
            </div>
          </div>
          <button
            type="button"
            className="admin-menu-btn"
            aria-expanded={menuOpen}
            aria-controls="admin-menu"
            onClick={() => setMenuOpen((open) => !open)}
          >
            {menuOpen ? <X size={18} aria-hidden /> : <Menu size={18} aria-hidden />}
            {menuOpen ? "Close" : "Menu"}
          </button>
        </div>
        <nav id="admin-menu" className="admin-nav" aria-label="Staff console">
          {navItems.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end} onClick={close}>
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="admin-account">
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
      <main className="admin-main">
        <Outlet />
      </main>
    </div>
  );
}
