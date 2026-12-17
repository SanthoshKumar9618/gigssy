import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarCheck, RefreshCw } from "lucide-react";
import { ApiError, formatPaise, gigssyWebApi } from "../api/client";
import type { PlanSettings, UnlockModel } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { Notice, type NoticeValue } from "../components/Notice";
import { PageTitle } from "../components/PageTitle";
import { StatusBadge } from "../components/StatusBadge";
import { MODEL_TEXT, type PlanForm, formFrom, formPriceLine, planChange, planFormProblem, priceLine } from "./plan/logic";
import { when } from "./users/logic";

const KEY = ["admin", "plan"] as const;

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 403) return "Only admins can change the plan.";
    return err.message || err.code;
  }
  return "Can't reach the Gigssy API.";
}

const STAT_LABELS: [key: string, label: string, money?: boolean][] = [
  ["with_access", "Workers with access now"],
  ["paying", "On a paid month now"],
  ["autopay_active", "Auto-pay on"],
  ["autopay_halted", "Auto-pay halted (payment failing)"],
  ["paid_30d", "Months paid, last 30 days"],
  ["revenue_30d_paise", "Plan revenue, last 30 days (GST incl.)", true],
  ["referral_grants_30d", "Referral rewards, last 30 days"],
];

/**
 * Worker plan (12 Dec 2026): ₹49 + GST a month instead of a fee per contact. Admins set the
 * price, GST, length and free days, or switch back to the fee per unlock. Audited.
 */
export function PlanPage() {
  const { state } = useAuth();
  const isAdmin = state.status === "authenticated" && state.me.roles.includes("admin");
  const [notice, setNotice] = useState<NoticeValue | null>(null);
  const [editing, setEditing] = useState(false);
  const plan = useQuery({ queryKey: KEY, queryFn: () => gigssyWebApi.getPlan() });
  const s = plan.data;

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <PageTitle icon={CalendarCheck} title="Worker plan">
          What workers pay to unlock client contacts. New accounts get free days first; a referral that counts gives both
          people more. Changes apply to new payments; a running auto-pay keeps the amount it was set up with.
        </PageTitle>
        <button type="button" className="btn btn-outline" onClick={() => void plan.refetch()} disabled={plan.isFetching}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>

      {notice && <Notice value={notice} onClose={() => setNotice(null)} />}

      {plan.isError ? (
        <p role="alert" className="card" style={{ margin: 0 }}>
          {describeError(plan.error)}
        </p>
      ) : plan.isLoading || !s ? (
        <p className="card" style={{ margin: 0 }}>
          Loading the plan…
        </p>
      ) : (
        <>
          <div className="card" style={{ display: "grid", gap: "0.5rem" }}>
            <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
              <StatusBadge label={MODEL_TEXT[s.unlock_model as UnlockModel]?.label ?? s.unlock_model} tone={s.unlock_model === "plan" ? "teal" : "amber"} />
              <span style={{ color: "var(--color-ink-muted)" }}>{MODEL_TEXT[s.unlock_model as UnlockModel]?.what}</span>
            </div>
            <p style={{ margin: 0, fontSize: "1.2rem" }} className="mono">
              {priceLine(s.base_paise, s.gst_bps, s.period_days)}
            </p>
            <p style={{ margin: 0 }}>
              Free days for a new account: <strong>{s.welcome_days}</strong> · per referral (each person): <strong>{s.referral_days}</strong>
            </p>
            {s.updated_at && <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>Last changed {when(s.updated_at)}</p>}
            {!isAdmin && <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>You can read the plan. Only admins can change it.</p>}
            {isAdmin && !editing && (
              <div>
                <button type="button" className="btn btn-teal" onClick={() => setEditing(true)}>
                  Change the plan…
                </button>
              </div>
            )}
          </div>

          {isAdmin && editing && (
            <ChangeForm
              current={s}
              onCancel={() => setEditing(false)}
              onDone={(saved) => {
                setEditing(false);
                setNotice({ tone: "teal", text: `Saved. Workers now see ${priceLine(saved.base_paise, saved.gst_bps, saved.period_days)}.` });
                void plan.refetch();
              }}
              onError={(err) => setNotice({ tone: "coral", text: describeError(err) })}
            />
          )}

          <div className="card">
            <h2 style={{ marginTop: 0, fontSize: "1.1rem" }}>Right now</h2>
            <dl style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: "0.75rem", margin: 0 }}>
              {STAT_LABELS.map(([key, label, money]) => (
                <div key={key}>
                  <dt style={{ color: "var(--color-ink-muted)", fontSize: "0.85rem" }}>{label}</dt>
                  <dd style={{ margin: 0, fontSize: "1.3rem" }} className="mono">
                    {money ? formatPaise(s.stats[key] ?? 0) : (s.stats[key] ?? 0)}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </>
      )}
    </div>
  );
}

function ChangeForm({
  current,
  onCancel,
  onDone,
  onError,
}: {
  current: PlanSettings;
  onCancel: () => void;
  onDone: (saved: PlanSettings) => void;
  onError: (err: unknown) => void;
}) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<PlanForm>(() => formFrom(current));
  const [touched, setTouched] = useState(false);
  const problem = planFormProblem(form);
  const change = planChange(form, current);
  const save = useMutation({
    mutationFn: () => gigssyWebApi.changePlan(change!),
    onSuccess: (saved) => {
      queryClient.setQueryData(KEY, saved);
      onDone(saved);
    },
    onError,
  });
  const set = (patch: Partial<PlanForm>) => setForm((f) => ({ ...f, ...patch }));
  const line = formPriceLine(form);
  const switchingOff = current.unlock_model === "plan" && form.unlockModel === "per_unlock";

  function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (change) save.mutate();
  }

  const field = (label: string, key: keyof PlanForm, hint?: string) => (
    <label style={{ display: "grid", gap: "0.3rem" }}>
      {label}
      <input inputMode="decimal" value={form[key]} onChange={(e) => set({ [key]: e.target.value })} style={{ padding: "0.5rem" }} />
      {hint && <span style={{ color: "var(--color-ink-muted)", fontSize: "0.85rem" }}>{hint}</span>}
    </label>
  );

  return (
    <form onSubmit={submit} aria-label="Change the plan" className="card" style={{ display: "grid", gap: "0.75rem", borderColor: "var(--color-teal)" }}>
      <h2 style={{ margin: 0, fontSize: "1.1rem" }}>Change the worker plan</h2>
      <fieldset style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: "0.3rem" }}>
        <legend style={{ marginBottom: "0.3rem" }}>How workers pay</legend>
        {(Object.keys(MODEL_TEXT) as UnlockModel[]).map((m) => (
          <label key={m}>
            <input type="radio" name="model" checked={form.unlockModel === m} onChange={() => set({ unlockModel: m })} />{" "}
            <strong>{MODEL_TEXT[m].label}</strong> — {MODEL_TEXT[m].what}
          </label>
        ))}
      </fieldset>
      {switchingOff && (
        <p role="note" style={{ margin: 0, color: "var(--color-coral)" }}>
          Switching off: no new plan payments are taken and every unlock costs the category price again, even for workers who
          still have paid days. Running auto-pay is not cancelled at the gateway; tell those workers first.
        </p>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: "0.75rem" }}>
        {field("Plan price in rupees, before GST", "base", "₹1 to ₹1,000")}
        {field("GST %", "gstPercent", "Added on top; 0 to 28")}
        {field("Days one payment buys", "periodDays", "7 to 366")}
        {field("Free days for a new account", "welcomeDays", "0 to 366")}
        {field("Free days per referral (each person)", "referralDays", "0 to 366")}
      </div>
      <label style={{ display: "grid", gap: "0.3rem" }}>
        Why? (audit log)
        <input value={form.reason} onChange={(e) => set({ reason: e.target.value })} maxLength={300} style={{ padding: "0.5rem" }} />
      </label>
      {problem && touched ? (
        <p role="alert" style={{ margin: 0, color: "var(--color-coral)" }}>
          {problem}
        </p>
      ) : !problem && !change ? (
        <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>Nothing has changed yet.</p>
      ) : line ? (
        <p style={{ margin: 0 }} className="mono">
          Workers will be charged {line}
        </p>
      ) : null}
      <div style={{ display: "flex", gap: "0.75rem" }}>
        <button type="submit" className="btn btn-teal" disabled={save.isPending || (!problem && !change)}>
          {save.isPending ? "Saving…" : "Save the plan"}
        </button>
        <button type="button" className="btn btn-outline" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
