import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Printer } from "lucide-react";
import { encode } from "uqr";
import { ApiError, gigssyWebApi, onSecondStepNeeded } from "../api/client";
import type { SecondStepSetup } from "../api/types";

/**
 * The second sign-in step (A5): a code from an authenticator app after the password.
 * The API keeps every staff page closed until then; these screens only lead there.
 */

export function secondStepError(err: unknown): string {
  if (!(err instanceof ApiError)) return "Can't reach the Gigssy API.";
  if (err.code === "SECOND_STEP_WRONG_CODE")
    return "That code is wrong or was used already. Wait for the next one in the app. If it keeps failing, set the phone's clock to automatic.";
  if (err.code === "SECOND_STEP_LOCKED") return "Too many wrong codes. Wait 15 minutes and try again.";
  return `${err.message}.`;
}

/** Six digits (spaces allowed), or a recovery code like ABCDE-23456. */
export function codeLooksRight(text: string): boolean {
  const code = text.replace(/[\s-]/g, "");
  return /^\d{6}$/.test(code) || /^[a-z0-9]{10}$/i.test(code);
}

const stack = { display: "grid", gap: "0.85rem" } as const;

export function CodeForm({
  label,
  button,
  busy,
  error,
  onCode,
  recovery = true,
  children,
}: {
  label: string;
  button: string;
  busy: boolean;
  error: unknown;
  onCode: (code: string) => void;
  /** Also take a recovery code. */
  recovery?: boolean;
  children?: ReactNode;
}) {
  const [code, setCode] = useState("");
  const ready = recovery ? codeLooksRight(code) : /^\d{6}$/.test(code.replace(/\s/g, ""));
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready || busy) return;
    onCode(code.trim());
    setCode(""); // a code works once
  }
  return (
    <form onSubmit={submit} style={{ ...stack, maxWidth: 420 }}>
      <label className="field-label">
        {label}
        <input
          className="mono"
          autoFocus
          autoComplete="one-time-code"
          inputMode={recovery ? "text" : "numeric"}
          maxLength={20}
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
      </label>
      {error != null && (
        <p role="alert" style={{ margin: 0, color: "var(--color-coral-ink)" }}>
          {secondStepError(error)}
        </p>
      )}
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
        <button type="submit" className="btn btn-primary" disabled={!ready || busy}>
          {busy ? "Checking…" : button}
        </button>
        {children}
      </div>
    </form>
  );
}

/** Drawn here in the browser: the key must never go to an outside QR service. */
export function QrCode({ text }: { text: string }) {
  const { path, size } = useMemo(() => {
    const qr = encode(text, { border: 4 });
    const cells = qr.data.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : [])));
    return { path: cells.join(""), size: qr.size };
  }, [text]);
  return (
    <svg role="img" aria-label="QR code for the authenticator app" viewBox={`0 0 ${size} ${size}`} width={220} height={220} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}

/** Scan, then prove it with a first code. ``setup`` is a key the API has just made. */
export function ScanAndConfirm({ setup, onCodes }: { setup: SecondStepSetup; onCodes: (codes: string[]) => void }) {
  const confirm = useMutation({
    mutationFn: (code: string) => gigssyWebApi.confirmSecondStep(code),
    onSuccess: (res) => onCodes(res.recovery_codes),
  });
  return (
    <div style={stack}>
      <p style={{ margin: 0 }}>
        1. Open an authenticator app on your phone (Google Authenticator, Microsoft Authenticator or any other) and scan this:
      </p>
      <QrCode text={setup.link} />
      <p style={{ margin: 0 }}>
        Can&apos;t scan? Type this key into the app:{" "}
        <span className="mono" style={{ overflowWrap: "anywhere" }}>
          {setup.key.match(/.{1,4}/g)?.join(" ")}
        </span>
      </p>
      <p style={{ margin: 0 }}>2. Enter the 6-digit code the app shows now.</p>
      <CodeForm label="Code from the app" button="Turn it on" recovery={false} busy={confirm.isPending} error={confirm.error} onCode={(c) => confirm.mutate(c)} />
    </div>
  );
}

/** Shown once. The way on opens only after the person says they are kept. */
export function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [kept, setKept] = useState(false);
  const [copied, setCopied] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      setCopied("Copied.");
    } catch {
      setCopied("Copying is blocked in this browser. Write them down or print them.");
    }
  }
  return (
    <div style={stack}>
      <p style={{ margin: 0 }}>
        If you lose your phone, each of these codes signs you in once. They are shown only now. Keep them on paper or in a password
        manager, not on the same phone.
      </p>
      <ol className="mono" aria-label="Recovery codes" style={{ margin: 0, paddingLeft: "2rem", columns: 2 }}>
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ol>
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
        <button type="button" className="btn btn-outline" onClick={() => void copy()}>
          <Copy size={16} aria-hidden /> Copy
        </button>
        <button type="button" className="btn btn-outline" onClick={() => window.print()}>
          <Printer size={16} aria-hidden /> Print
        </button>
        <span role="status">{copied}</span>
      </div>
      <label style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
        <input type="checkbox" checked={kept} onChange={(e) => setKept(e.target.checked)} />I have saved these codes
      </label>
      <button type="button" className="btn btn-primary" style={{ justifySelf: "start" }} disabled={!kept} onClick={onDone}>
        Continue
      </button>
    </div>
  );
}

function FirstSetUp({ onDone }: { onDone: () => void }) {
  const [codes, setCodes] = useState<string[] | null>(null);
  const start = useMutation({ mutationFn: () => gigssyWebApi.startSecondStep() });
  if (codes) {
    return (
      <>
        <h1 style={{ margin: 0, fontSize: "1.3rem" }}>Save your recovery codes</h1>
        <RecoveryCodes codes={codes} onDone={onDone} />
      </>
    );
  }
  return (
    <>
      <h1 style={{ margin: 0, fontSize: "1.3rem" }}>Set up your sign-in code</h1>
      <p style={{ margin: 0 }}>
        This console opens people&apos;s ID documents, so a password alone is not enough. From now on you also enter a code from an app
        on your phone.
      </p>
      {start.data ? (
        <ScanAndConfirm setup={start.data} onCodes={setCodes} />
      ) : (
        <>
          {start.isError && <p role="alert">{secondStepError(start.error)}</p>}
          <button type="button" className="btn btn-primary" style={{ justifySelf: "start" }} disabled={start.isPending} onClick={() => start.mutate()}>
            {start.isPending ? "One moment…" : "Start"}
          </button>
        </>
      )}
    </>
  );
}

function EnterCode({ onDone }: { onDone: () => void }) {
  const verify = useMutation({ mutationFn: (code: string) => gigssyWebApi.verifySecondStep(code), onSuccess: onDone });
  return (
    <>
      <h1 style={{ margin: 0, fontSize: "1.3rem" }}>Enter your sign-in code</h1>
      <p style={{ margin: 0 }}>Open the authenticator app on your phone. It shows a new 6-digit code every 30 seconds.</p>
      <CodeForm label="Code from the app, or a recovery code" button="Open the console" busy={verify.isPending} error={verify.error} onCode={(c) => verify.mutate(c)} />
      <p className="muted-line">Lost the phone and the recovery codes? Ask another admin to reset it on the Staff page.</p>
    </>
  );
}

/** Shows ``children`` (the console) once this session has passed the step. */
export function SecondStepGate({
  userId,
  card: Card,
  onLogout,
  children,
}: {
  userId: string;
  card: (props: { children: ReactNode }) => ReactNode;
  onLogout: () => Promise<void>;
  children: ReactNode;
}) {
  const queryClient = useQueryClient();
  const key = useMemo(() => ["second-step", userId], [userId]);
  // Never kept after signing out, and never refreshed by itself: that could close the recovery
  // codes before they are saved.
  const step = useQuery({
    queryKey: key,
    queryFn: () => gigssyWebApi.getSecondStep(),
    gcTime: 0,
    staleTime: Infinity,
    retry: 1,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const again = () => void queryClient.invalidateQueries({ queryKey: key });
  // A page got "enter the code" (12 hours are over): ask again, which brings the code screen.
  useEffect(() => onSecondStepNeeded(() => void queryClient.invalidateQueries({ queryKey: key })), [queryClient, key]);

  if (step.data?.passed) return <>{children}</>;
  return (
    <Card>
      {step.isError ? (
        <>
          <p role="alert" style={{ margin: 0 }}>
            {secondStepError(step.error)}
          </p>
          <button type="button" className="btn btn-primary" onClick={again}>
            Try again
          </button>
        </>
      ) : !step.data ? (
        <p style={{ margin: 0 }}>Checking your session…</p>
      ) : step.data.set_up ? (
        <EnterCode onDone={again} />
      ) : (
        <FirstSetUp onDone={again} />
      )}
      <button type="button" className="btn btn-outline" onClick={() => void onLogout()}>
        Sign out
      </button>
    </Card>
  );
}
