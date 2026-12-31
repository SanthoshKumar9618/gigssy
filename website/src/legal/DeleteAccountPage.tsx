import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { gigssyWebApi } from "../api/client";
import { deletionErrorMessage, normaliseTarget } from "./logic";

type Step =
  | { kind: "phone" }
  | { kind: "code"; target: string; sentTo: string }
  | { kind: "done"; eraseAfter: string };

/**
 * Google Play: people must be able to ask for account deletion WITHOUT the app. A code sent
 * to the account's email (or, once SMS is on, its mobile) proves it is theirs; then it is the
 * same 7-day request as in the app.
 */
export function DeleteAccountPage() {
  const [step, setStep] = useState<Step>({ kind: "phone" });
  const [phoneInput, setPhoneInput] = useState("");
  const [code, setCode] = useState("");
  const [understood, setUnderstood] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function sendCode(e: FormEvent) {
    e.preventDefault();
    const target = normaliseTarget(phoneInput);
    if (!target) {
      setError("Enter the email address of your account (or its 10-digit mobile number).");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const sentTo = target.includes("@")
        ? (await gigssyWebApi.requestEmailCode(target)).email_masked
        : `••••${(await gigssyWebApi.requestOtp(target)).phone_last4}`;
      setStep({ kind: "code", target, sentTo });
    } catch (err) {
      setError(deletionErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirm(e: FormEvent) {
    e.preventDefault();
    if (step.kind !== "code") return;
    if (!/^\d{6}$/.test(code)) {
      setError("Enter the 6-digit code we sent you.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await gigssyWebApi.requestDeletionOnWeb(step.target, code);
      setStep({ kind: "done", eraseAfter: res.erase_after });
    } catch (err) {
      setError(deletionErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="card" style={{ display: "grid", gap: "0.85rem", maxWidth: 640 }}>
      <h1 style={{ margin: 0 }}>Delete your Gigssy account</h1>
      <p style={{ margin: 0 }}>
        You can also do this in the app: <strong>Profile &gt; Privacy &gt; Delete account</strong>. This page is for
        when you no longer have the app.
      </p>
      <div>
        <strong>What is erased</strong> (after a 7-day undo window): your name, phone number, email, password,
        photos, bio, skills, devices and gig addresses. Open gigs are cancelled and open applications withdrawn.
      </div>
      <div>
        <strong>What is kept without your name or phone</strong>: gig and application records, payment and tax
        records the law requires, ratings and our staff audit log. If a report or case about you is still open, or the law
        requires it, erasing waits until that is over. Details in the{" "}
        <Link to="/privacy">Privacy policy</Link>.
      </div>

      {step.kind === "phone" && (
        <form onSubmit={sendCode} style={{ display: "grid", gap: "0.6rem" }} noValidate>
          <label htmlFor="del-phone">Email of the account (or its mobile number)</label>
          <input
            id="del-phone"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            placeholder="you@example.com"
            value={phoneInput}
            onChange={(e) => setPhoneInput(e.target.value)}
          />
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Sending…" : "Send me a code"}
          </button>
        </form>
      )}

      {step.kind === "code" && (
        <form onSubmit={confirm} style={{ display: "grid", gap: "0.6rem" }} noValidate>
          <label htmlFor="del-code">6-digit code sent to {step.sentTo}</label>
          <input
            id="del-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
          />
          <label style={{ display: "flex", gap: "0.5rem", alignItems: "flex-start" }}>
            <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} />
            <span>I understand my account will be deleted after 7 days unless I sign in and keep it.</span>
          </label>
          <button type="submit" className="btn btn-coral" disabled={busy || !understood}>
            {busy ? "Asking…" : "Delete my account"}
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => {
              setStep({ kind: "phone" });
              setCode("");
              setError(null);
            }}
          >
            Use another email or number
          </button>
        </form>
      )}

      {step.kind === "done" && (
        <div role="status" style={{ display: "grid", gap: "0.4rem" }}>
          <strong>Your deletion request is in.</strong>
          <span>
            Your account will be erased after{" "}
            {new Date(step.eraseAfter).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}. Changed
            your mind? Sign in to the app before then and tap <strong>Undo: keep my account</strong> in Profile &gt; Privacy.
          </span>
        </div>
      )}

      {error && (
        <p role="alert" style={{ margin: 0, color: "var(--color-coral)" }}>
          {error}
        </p>
      )}
    </article>
  );
}
