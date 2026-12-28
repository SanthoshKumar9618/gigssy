import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarCheck, RefreshCw } from "lucide-react";
import { ApiError, formatPaise, gigssyWebApi } from "../api/client";
import type { PlanSettings } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { Notice, type NoticeValue } from "../components/Notice";
import { PageTitle } from "../components/PageTitle";
import { PLAN_NAME, type PlanCode, type PlanForm, formFrom, percentToBps, planChange, planFormProblem, pricesLine, youKeep } from "./plan/logic";
import { rupeesToPaise } from "./payments/logic";
import { when } from "./users/logic";

const KEY = ["admin", "plan"] as const;

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 403) return "Only admins can change the plans.";
    return err.message || err.code;
  }
  return "Can't reach the Gigssy API.";
}

const STAT_LABELS: [key: string, label: string, money?: boolean][] = [
  ["with_access", "Workers with access now"],
  ["paying", "On a paid plan now"],
  ["autopay_active", "Auto-pay on"],
  ["autopay_halted", "Auto-pay halted (payment failing)"],
  ["paid_30d", "Plans paid, last 30 days"],
  ["revenue_30d_paise", "Plan revenue, last 30 days (GST incl.)", true],
  ["referral_grants_30d", "Referral rewards, last 30 days"],
];

/**
 * Plans and GST: the three worker plans (1 month, 6 months, 1 year). Admins set the prices, the
 * GST inside them, the GST number on receipts and the free days. Audited.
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
        <PageTitle icon={CalendarCheck} title="Plans and GST">
          What workers pay to apply to gigs; contacts are free once a client accepts them. New accounts get free days
          first, and a referral gives both people more when the new person&apos;s ID is approved. Changes apply to new
          payments; a running auto-pay keeps the amount it was set up with.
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
          Loading the plans…
        </p>
      ) : (
        <>
          <div className="card" style={{ display: "grid", gap: "0.5rem" }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Plan</th>
                  <th>Price (GST included)</th>
                  <th>GST in it</th>
                  <th>You keep</th>
                </tr>
              </thead>
              <tbody>
                {s.options.map((o) => (
                  <tr key={o.code}>
                    <td>
                      {PLAN_NAME[o.code]} <span style={{ color: "var(--color-ink-muted)" }}>({o.period_days} days)</span>
                    </td>
                    <td className="mono">{formatPaise(o.price_paise)}</td>
                    <td className="mono">{formatPaise(o.gst_paise)}</td>
                    <td className="mono">{formatPaise(youKeep(o.price_paise, s.gst_bps))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p style={{ margin: 0, color: "var(--color-ink-muted)", fontSize: "0.85rem" }}>
              You keep: after GST and Cashfree&apos;s fee, about 1.95%. Your settlement report has the exact fee.
            </p>
            <p style={{ margin: 0 }}>
              GST <strong>{s.gst_bps / 100}%</strong> · GST number:{" "}
              <strong className="mono">{s.gstin ?? "not set (receipts don't show one)"}</strong>
            </p>
            <p style={{ margin: 0 }}>
              Free days for a new account: <strong>{s.welcome_days}</strong> · per referral (each person): <strong>{s.referral_days}</strong>
            </p>
            {s.updated_at && <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>Last changed {when(s.updated_at)}</p>}
            {!isAdmin && <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>You can read the plans. Only admins can change them.</p>}
            {isAdmin && !editing && (
              <div>
                <button type="button" className="btn btn-teal" onClick={() => setEditing(true)}>
                  Change prices or GST…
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
                setNotice({ tone: "teal", text: `Saved. Workers now see ${pricesLine(saved)}.` });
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
  /** Under each price: what is left of it, as the admin types. */
  const keeps = (code: PlanCode) => {
    const paise = rupeesToPaise(form[code]);
    const bps = percentToBps(form.gstPercent);
    return paise === null || bps === null ? "₹1 to ₹10,000" : `You keep about ${formatPaise(youKeep(paise, bps))}`;
  };

  function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (change) save.mutate();
  }

  const field = (label: string, key: keyof PlanForm, hint: string, mode: "decimal" | "text" = "decimal") => (
    <label style={{ display: "grid", gap: "0.3rem" }}>
      {label}
      <input inputMode={mode} value={form[key]} onChange={(e) => set({ [key]: e.target.value })} style={{ padding: "0.5rem" }} />
      <span style={{ color: "var(--color-ink-muted)", fontSize: "0.85rem" }}>{hint}</span>
    </label>
  );

  return (
    <form onSubmit={submit} aria-label="Change plans and GST" className="card" style={{ display: "grid", gap: "0.75rem", borderColor: "var(--color-teal)" }}>
      <h2 style={{ margin: 0, fontSize: "1.1rem" }}>Change prices, GST or free days</h2>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: "0.75rem" }}>
        {field("1 month, in rupees", "month", keeps("month"))}
        {field("6 months, in rupees", "half_year", keeps("half_year"))}
        {field("1 year, in rupees", "year", keeps("year"))}
        {field("GST %", "gstPercent", "Inside the price; 0 to 28")}
        {field("GST number", "gstin", "Shown on receipts; empty = none", "text")}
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
      ) : null}
      <div style={{ display: "flex", gap: "0.75rem" }}>
        <button type="submit" className="btn btn-teal" disabled={save.isPending || (!problem && !change)}>
          {save.isPending ? "Saving…" : "Save changes"}
        </button>
        <button type="button" className="btn btn-outline" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
