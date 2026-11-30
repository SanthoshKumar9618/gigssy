import { useState } from "react";
import type { FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { ApiError } from "../api/client";
import { isStaff, useAuth } from "../auth/AuthContext";

const PHONE_RE = /^\+91[6-9]\d{9}$/;

/**
 * Only ever redirect back inside the console. Never trust a path from navigation state
 * blindly: "//evil.com" or "/\evil.com" would leave the site (open redirect).
 */
export function safeAdminRedirect(from: unknown): string {
  if (typeof from !== "string") return "/admin";
  if (!from.startsWith("/admin") || from.includes("//") || from.includes("\\")) return "/admin";
  return from;
}

function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === "OTP_RATE_LIMITED") return "Too many codes requested. Wait 10 minutes and try again.";
    if (err.code === "INVALID_OTP") return "That code is wrong or expired. Request a new one.";
    return err.message;
  }
  return "Can't reach the Gigssy API. Is the backend running on port 8080?";
}

export function AdminLoginPage() {
  const { state, requestOtp, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [phone, setPhone] = useState("+91");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const from = safeAdminRedirect((location.state as { from?: unknown } | null)?.from);
  if (state.status === "authenticated" && isStaff(state.me)) return <Navigate to={from} replace />;

  async function sendCode(e: FormEvent) {
    e.preventDefault();
    if (!PHONE_RE.test(phone)) {
      setError("Enter an Indian mobile number like +919876543210.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await requestOtp(phone);
      setStep("code");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await login(phone, code);
      navigate(from, { replace: true }); // the layout shows "not authorised" if not staff
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: "1rem" }}>
      <div className="card" style={{ width: "100%", maxWidth: 400, display: "grid", gap: "1rem" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "0.55rem" }}>
          <ShieldCheck size={22} color="#0d9488" />
          <h1 style={{ margin: 0, fontSize: "1.25rem" }}>Gigssy staff console</h1>
        </div>
        <p style={{ margin: 0, color: "var(--color-ink-muted)", fontSize: "0.9rem" }}>
          Sign in with your phone. Only accounts with the <span className="mono">reviewer</span> or{" "}
          <span className="mono">admin</span> role can open the console. Every action is audited.
        </p>

        {step === "phone" ? (
          <form onSubmit={sendCode} style={{ display: "grid", gap: "0.75rem" }}>
            <label htmlFor="phone" style={{ fontSize: "0.85rem", fontWeight: 600 }}>
              Mobile number
            </label>
            <input
              id="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value.trim())}
              placeholder="+919876543210"
              style={{ padding: "0.6rem", borderRadius: "var(--radius-sm)", border: "1px solid var(--color-border)" }}
            />
            <button type="submit" className="btn btn-teal" disabled={busy}>
              {busy ? "Sending…" : "Send code"}
            </button>
          </form>
        ) : (
          <form onSubmit={verify} style={{ display: "grid", gap: "0.75rem" }}>
            <label htmlFor="code" style={{ fontSize: "0.85rem", fontWeight: 600 }}>
              6-digit code sent to …{phone.slice(-4)}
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
              style={{ padding: "0.6rem", borderRadius: "var(--radius-sm)", border: "1px solid var(--color-border)", letterSpacing: "0.3em" }}
              autoFocus
            />
            {import.meta.env.VITE_ENV === "local" && (
              <span style={{ fontSize: "0.78rem", color: "var(--color-ink-muted)" }}>
                Local dev: the code is printed as <span className="mono">[DEV OTP]</span> in the API terminal.
              </span>
            )}
            <button type="submit" className="btn btn-teal" disabled={busy || code.length !== 6}>
              {busy ? "Checking…" : "Sign in"}
            </button>
            <button type="button" className="btn btn-outline" onClick={() => setStep("phone")} disabled={busy}>
              Use a different number
            </button>
          </form>
        )}

        {error && (
          <div role="alert" style={{ color: "#9f1239", background: "var(--color-coral-soft)", padding: "0.6rem", borderRadius: "var(--radius-sm)", fontSize: "0.85rem" }}>
            {error}
          </div>
        )}
      </div>
    </div>
  );
}
