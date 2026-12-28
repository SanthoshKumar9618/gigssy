import { useLayoutEffect, useState, type ReactNode } from "react";
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigationType } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Bell, LogOut, Menu, PanelLeftClose, PanelLeftOpen, ShieldCheck, X } from "lucide-react";
import { gigssyWebApi } from "../api/client";
import { isStaff, useAuth } from "../auth/AuthContext";
import { initials } from "./initials";
import { NAV_GROUPS } from "./navigation";
import { needsAttention } from "../pages/ops/logic";
import { SearchBar } from "./SearchBar";
import { StaffLogo } from "./StaffLogo";

export function PublicLayout() {
  return (
    <div>
      <header style={{ borderBottom: "1px solid var(--color-border)", background: "var(--color-surface)" }}>
        <div className="container public-header">
          <Link to="/" style={{ display: "flex", alignItems: "center", gap: "0.55rem", fontWeight: 700 }}>
            <ShieldCheck size={22} color="var(--color-teal)" />
            <span style={{ fontFamily: "var(--font-display)", fontSize: "1.15rem" }}>GIGSSY</span>
            <span className="mono public-tag" style={{ fontSize: "0.72rem", color: "var(--color-ink-muted)" }}>
              INDIA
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
    <div className="staff-theme" style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: "1rem" }}>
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

const SIDEBAR_KEY = "gigssy.staff.sidebar";

/** Remembered on this computer. Storage can be blocked; then the sidebar just starts wide. */
function savedCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_KEY) === "small";
  } catch {
    return false;
  }
}

function AdminShell({ name, roles, onLogout }: { name: string; roles: string[]; onLogout: () => Promise<void> }) {
  // Same query key as the Overview page, so both share one request a minute. If it fails the
  // menu simply shows no counts.
  const kpis = useQuery({
    queryKey: ["admin-kpis"],
    queryFn: gigssyWebApi.getAdminKpis,
    retry: false,
    refetchInterval: 60_000,
  });

  // The bell opens Overview, where the same list is shown. No numbers = it claims nothing.
  const waiting = kpis.data ? needsAttention(kpis.data).waiting.length : 0;
  const alerts = !kpis.data
    ? "Open Overview"
    : waiting === 0
      ? "Nothing waiting: open Overview"
      : `${waiting} ${waiting === 1 ? "queue needs" : "queues need"} a person: open Overview`;

  // Phones, tablets and narrow windows (CSS, under 900 px): the sidebar becomes a top bar and
  // this flag opens the menu. On wider screens the menu is always shown and the flag is unused.
  const [menuOpen, setMenuOpen] = useState(false);
  const close = () => setMenuOpen(false);

  // Wide screens only: the sidebar shrinks to its icons. Phones always get the full menu.
  const [collapsed, setCollapsed] = useState(savedCollapsed);
  function toggleSidebar() {
    const next = !collapsed;
    setCollapsed(next);
    try {
      localStorage.setItem(SIDEBAR_KEY, next ? "small" : "wide");
    } catch {
      // storage blocked: the choice lasts until the page is reloaded
    }
  }

  // A new page starts at its top. Back and Forward (POP) keep the browser's own position.
  const { pathname } = useLocation();
  const navigation = useNavigationType();
  useLayoutEffect(() => {
    if (navigation !== "POP") document.documentElement.scrollTop = 0;
  }, [pathname, navigation]);

  return (
    <div className="admin-shell staff-theme" data-collapsed={collapsed ? "true" : "false"}>
      <aside className="admin-side" data-open={menuOpen ? "true" : "false"}>
        <div className="admin-side-top">
          <StaffLogo note="All India · audited" />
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
          {NAV_GROUPS.map((group) => (
            <div key={group.title ?? "top"} className="nav-group">
              {group.title && <span className="nav-group-title side-text">{group.title}</span>}
              {group.items.map(({ to, label, icon: Icon, end, count }) => {
                const onPage = count ? (kpis.data?.[count] ?? 0) : 0;
                return (
                  <NavLink key={to} to={to} end={end} onClick={close} title={collapsed ? label : undefined}>
                    <Icon size={18} aria-hidden />
                    <span className="side-text">{label}</span>
                    {onPage > 0 && (
                      <span className="nav-count" title={`${onPage} need someone`}>
                        {onPage}
                      </span>
                    )}
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="admin-account">
          <div className="account-card">
            <span className="avatar" aria-hidden title={collapsed ? name : undefined}>
              {initials(name)}
            </span>
            <div className="side-text" style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
              <div style={{ color: "var(--color-ink)", fontSize: "0.875rem", fontWeight: 600 }}>{name}</div>
              <div className="mono" style={{ fontSize: "0.69rem" }}>
                {roles.filter((r) => r === "reviewer" || r === "admin").join(" · ")}
              </div>
            </div>
            <button type="button" className="icon-btn" aria-label="Sign out" title="Sign out" onClick={() => void onLogout()}>
              <LogOut size={18} aria-hidden />
            </button>
          </div>
          <Link to="/" className="public-link" title={collapsed ? "Public Web" : undefined}>
            <ArrowLeft size={14} aria-hidden />
            <span className="side-text">Public Web</span>
          </Link>
        </div>
      </aside>
      <div className="admin-body">
        <header className="admin-topbar">
          <button
            type="button"
            className="icon-btn sidebar-toggle"
            aria-expanded={!collapsed}
            aria-controls="admin-menu"
            aria-label={collapsed ? "Expand the sidebar" : "Minimise the sidebar"}
            title={collapsed ? "Expand the sidebar" : "Minimise the sidebar"}
            onClick={toggleSidebar}
          >
            {collapsed ? <PanelLeftOpen size={20} aria-hidden /> : <PanelLeftClose size={20} aria-hidden />}
          </button>
          <SearchBar />
          <span className="live-state" data-state={kpis.isError ? "down" : kpis.isSuccess ? "live" : "loading"} role="status">
            {kpis.isError ? "Can't load live numbers" : kpis.isSuccess ? "Live" : "Loading…"}
          </span>
          <Link to="/admin" className="icon-btn alerts-btn" aria-label={alerts} title={alerts}>
            <Bell size={18} aria-hidden />
            {waiting > 0 && <span className="alerts-dot" aria-hidden />}
          </Link>
        </header>
        <main className="admin-main">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
