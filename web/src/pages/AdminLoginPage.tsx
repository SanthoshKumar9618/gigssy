import { useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router";
import { Eye, EyeOff, ShieldCheck } from "lucide-react";
import { ApiError } from "../api/client";
import { isStaff, useAuth } from "../auth/AuthContext";
import { toLoginIdentifier } from "./login/logic";

/**
 * Only ever redirect back inside the console. Never trust a path from navigation state
 * blindly: "//evil.com" or "/\evil.com" would leave the site (open redirect).
 */
export function safeAdminRedirect(from: unknown): string {
  if (typeof from !== "string") return "/admin";
  if (!from.startsWith("/admin") || from.includes("//") || from.includes("\\"))
    return "/admin";
  return from;
}

function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === "INVALID_CREDENTIALS")
      return "Wrong mobile number, email or password.";
    if (err.code === "LOGIN_LOCKED")
      return "Too many wrong passwords. Wait 15 minutes, or sign in with a one-time code.";
    if (err.code === "OTP_RATE_LIMITED")
      return "Too many codes requested. Wait 10 minutes and try again.";
    if (err.code === "INVALID_OTP")
      return "That code is wrong or expired. Request a new one.";
    if (err.code === "SMS_CODES_OFF")
      return "Codes by SMS are off for now. Enter your email address instead.";
    if (err.code === "EMAIL_UNAVAILABLE")
      return "The email could not be sent right now. Try again shortly, or use your password.";
    return err.message;
  }
  return "Can't reach the Gigssy API. Is the backend running?";
}

const inputStyle: CSSProperties = {
  padding: "0.6rem",
  borderRadius: "var(--radius-sm)",
  border: "1px solid var(--color-border)",
  width: "100%",
  boxSizing: "border-box",
};
const labelStyle: CSSProperties = { fontSize: "0.85rem", fontWeight: 600 };

type Mode = "password" | "otp";

export function AdminLoginPage() {
  const { state, requestOtp, login, loginWithPassword } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [mode, setMode] = useState<Mode>("password");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // password
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  // one-time code
  const [phone, setPhone] = useState(""); // email or mobile number (codes go by email for now)
  const [sentTo, setSentTo] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"phone" | "code">("phone");

  const from = safeAdminRedirect(
    (location.state as { from?: unknown } | null)?.from,
  );
  if (state.status === "authenticated" && isStaff(state.me))
    return <Navigate to={from} replace />;

  function switchMode(next: Mode) {
    setMode(next);
    setError("");
  }

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action();
      navigate(from, { replace: true }); // the layout shows "not authorised" if not staff
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  function signInWithPassword(e: FormEvent) {
    e.preventDefault();
    const id = toLoginIdentifier(identifier);
    if (!id) {
      setError("Enter a 10-digit mobile number or an email address.");
      return;
    }
    if (!password) {
      setError("Enter your password.");
      return;
    }
    void run(async () => {
      try {
        await loginWithPassword(id, password);
      } finally {
        setPassword(""); // never keep a password around after the attempt
      }
    });
  }

  async function sendCode(e: FormEvent) {
    e.preventDefault();
    const target = toLoginIdentifier(phone);
    if (!target) {
      setError("Enter your email address (or a 10-digit mobile number).");
      return;
    }
    setPhone(target);
    setBusy(true);
    setError("");
    try {
      setSentTo(await requestOtp(target));
      setStep("code");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  function verify(e: FormEvent) {
    e.preventDefault();
    void run(() => login(phone, code));
  }

  return (
    <main className="staff-theme staff-login">
      <div style={{ width: "100%", maxWidth: 440, display: "grid", gap: "1.5rem" }}>
        <div className="staff-brand" style={{ padding: 0 }}>
          <span className="staff-brand-mark" aria-hidden>
            G
          </span>
          <div>
            <div className="staff-brand-name" style={{ fontSize: "1.375rem" }}>
              Gigssy Staff
            </div>
            <div className="mono" style={{ fontSize: "0.69rem", letterSpacing: "0.06em", color: "var(--color-amber-ink)" }}>
              REVIEWERS AND ADMINS ONLY
            </div>
          </div>
        </div>

        <div className="staff-login-card">
          <h1 style={{ margin: 0 }}>Sign in</h1>

          <div role="tablist" aria-label="Sign-in method" className="segmented">
            {(
              [
                ["password", "Password"],
                ["otp", "One-time code"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={mode === value}
                onClick={() => switchMode(value)}
                disabled={busy}
              >
                {label}
              </button>
            ))}
          </div>

          {mode === "password" ? (
            <form
              onSubmit={signInWithPassword}
              style={{ display: "grid", gap: "0.75rem" }}
            >
              <label htmlFor="identifier" style={labelStyle}>
                Mobile number or email
              </label>
              <input
                id="identifier"
                autoComplete="username"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="98765 43210 or you@gigssy.com"
                style={inputStyle}
                autoFocus
              />
              <label htmlFor="password" style={labelStyle}>
                Password
              </label>
              <div style={{ position: "relative" }}>
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  style={{ ...inputStyle, paddingRight: "2.6rem" }}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  style={{
                    position: "absolute",
                    right: 4,
                    top: "50%",
                    transform: "translateY(-50%)",
                    background: "none",
                    border: 0,
                    padding: "0.4rem",
                    cursor: "pointer",
                    color: "var(--color-ink-muted)",
                  }}
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? "Signing in…" : "Sign in"}
              </button>
              <span
                style={{ fontSize: "0.8rem", color: "var(--color-ink-muted)" }}
              >
                Forgot it? Use <strong>One-time code</strong> above, or reset it
                from the Gigssy app.
              </span>
            </form>
          ) : step === "phone" ? (
            <form onSubmit={sendCode} style={{ display: "grid", gap: "0.75rem" }}>
              <label htmlFor="phone" style={labelStyle}>
                Email (or mobile number)
              </label>
              <input
                id="phone"
                type="text"
                inputMode="email"
                autoComplete="username"
                autoCapitalize="none"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="you@gigssy.com"
                style={inputStyle}
              />
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? "Sending…" : "Send code"}
              </button>
            </form>
          ) : (
            <form onSubmit={verify} style={{ display: "grid", gap: "0.75rem" }}>
              <label htmlFor="code" style={labelStyle}>
                6-digit code sent to {sentTo}
              </label>
              <input
                id="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                placeholder="123456"
                className="mono"
                style={{ ...inputStyle, letterSpacing: "0.3em" }}
                autoFocus
              />
              {import.meta.env.VITE_ENV === "local" && (
                <span
                  style={{ fontSize: "0.78rem", color: "var(--color-ink-muted)" }}
                >
                  Local dev: the code is printed as{" "}
                  <span className="mono">[DEV OTP]</span> in the API terminal.
                </span>
              )}
              <button
                type="submit"
                className="btn btn-primary"
                disabled={busy || code.length !== 6}
              >
                {busy ? "Checking…" : "Sign in"}
              </button>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => setStep("phone")}
                disabled={busy}
              >
                Use a different email or number
              </button>
            </form>
          )}

          {error && (
            <div
              role="alert"
              style={{
                color: "var(--color-coral-ink)",
                background: "var(--color-coral-soft)",
                padding: "0.6rem",
                borderRadius: "var(--radius-sm)",
                fontSize: "0.85rem",
              }}
            >
              {error}
            </div>
          )}
          <p style={{ margin: 0, display: "flex", gap: "0.5rem", fontSize: "0.8125rem", color: "var(--color-ink-muted)" }}>
            <ShieldCheck size={16} color="var(--color-teal)" aria-hidden style={{ flex: "none", marginTop: 2 }} />
            Every staff action is written to the audit log. Roles are read when you sign in.
          </p>
        </div>

        <Link to="/" style={{ textAlign: "center", fontSize: "0.875rem", color: "var(--color-ink-muted)" }}>
          ← Public site
        </Link>
      </div>
    </main>
  );
}
