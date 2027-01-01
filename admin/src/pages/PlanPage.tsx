import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarCheck, Pencil, RefreshCw } from "lucide-react";
import { ApiError, formatPaise, gigssyWebApi } from "../api/client";
import type { PlanSettings } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { Notice, type NoticeValue } from "../components/Notice";
import { PageTitle } from "../components/PageTitle";
import { Section } from "../components/Section";
import { PLAN_NAME, CASHFREE_FEE_BPS, type PlanCode, type PlanForm, formFrom, percentToBps, planChange, perMonth, planFormProblem, pricesLine, youKeep } from "./plan/logic";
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
  ["with_access", "Workers who can apply"],
  ["paying", "On a paid plan"],
  ["autopay_active", "Auto-pay on"],
  ["autopay_halted", "Auto-pay stopped, payment failing"],
  ["revenue_30d_paise", "Plan sales, last 30 days", true],
  ["paid_30d", "Plans sold, last 30 days"],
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
        <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
          {isAdmin && s && !editing && (
            <button type="button" className="btn btn-teal" onClick={() => setEditing(true)}>
              <Pencil size={16} /> Change prices or GST
            </button>
          )}
          <button type="button" className="btn btn-outline" onClick={() => void plan.refetch()} disabled={plan.isFetching}>
            <RefreshCw size={16} /> Refresh
          </button>
        </div>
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

          {!isAdmin && <p className="muted-line">You can read the plans. Only admins can change them.</p>}

          <div className="plan-cards">
            {s.options.map((o) => (
              <PlanCard key={o.code} option={o} options={s.options} gstBps={s.gst_bps} />
            ))}
          </div>
          <p className="muted-line">
            Cashfree&apos;s fee is an estimate, about {CASHFREE_FEE_BPS / 100}%. Your settlement report has the exact fee.
          </p>

          <Section title="GST and free days" aside={s.updated_at ? `last changed ${when(s.updated_at)}` : undefined}>
            <dl className="facts">
              <div>
                <dt>GST</dt>
                <dd>
                  {s.gst_bps / 100}%<small>inside every price</small>
                </dd>
              </div>
              <div>
                <dt>GST number</dt>
                <dd>
                  {s.gstin ? <span className="mono">{s.gstin}</span> : "Not set"}
                  <small>{s.gstin ? "shown on receipts" : "receipts don't show one"}</small>
                </dd>
              </div>
              <div>
                <dt>New account</dt>
                <dd>
                  {s.welcome_days} free days<small>before the first payment</small>
                </dd>
              </div>
              <div>
                <dt>Referral</dt>
                <dd>
                  {s.referral_days} free days<small>for each of the two people</small>
                </dd>
              </div>
            </dl>
          </Section>

          <section aria-label="Right now" style={{ display: "grid", gap: "0.75rem" }}>
            <h2 style={{ margin: 0, fontSize: "1.1rem" }}>Right now</h2>
            <dl className="kpi-grid" style={{ margin: 0 }}>
              {STAT_LABELS.map(([key, label, money]) => {
                const value = s.stats[key] ?? 0;
                const failing = key === "autopay_halted" && value > 0;
                return (
                  <div key={key} className="kpi-tile" style={failing ? { borderColor: "var(--color-coral)" } : undefined}>
                    <dt className="kpi-tile-head">{label}</dt>
                    <dd className="kpi-value" style={{ margin: 0, color: failing ? "var(--color-coral-ink)" : undefined }}>
                      {money ? formatPaise(value) : value}
                    </dd>
                    {money && <dd className="kpi-hint" style={{ margin: 0 }}>GST included</dd>}
                  </div>
                );
              })}
            </dl>
          </section>
        </>
      )}
    </div>
  );
}

/** One plan: its price, what it comes to per month, and where the money goes. */
function PlanCard({ option: o, options, gstBps }: { option: PlanSettings["options"][number]; options: PlanSettings["options"]; gstBps: number }) {
  const { monthly, saves } = perMonth(o, options);
  const keep = youKeep(o.price_paise, gstBps);
  return (
    <section className="card plan-card" aria-label={PLAN_NAME[o.code]}>
      <div className="plan-card-head">
        <h2>{PLAN_NAME[o.code]}</h2>
        <span>{o.period_days} days</span>
      </div>
      <p className="plan-price">{formatPaise(o.price_paise)}</p>
      <p className="muted-line plan-line">
        <span>GST included{o.code !== "month" && ` · about ${formatPaise(monthly)} a month`}</span>
        {saves > 0 && <strong className="plan-saves">{saves}% cheaper</strong>}
      </p>
      <dl>
        <div>
          <dt>GST</dt>
          <dd>− {formatPaise(o.gst_paise)}</dd>
        </div>
        <div>
          <dt>Cashfree&apos;s fee</dt>
          <dd>− {formatPaise(o.price_paise - o.gst_paise - keep)}</dd>
        </div>
        <div className="plan-keep">
          <dt>You keep</dt>
          <dd>{formatPaise(keep)}</dd>
        </div>
      </dl>
    </section>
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
    <label className="field-label">
      {label}
      <input inputMode={mode} value={form[key]} onChange={(e) => set({ [key]: e.target.value })} />
      <span style={{ fontWeight: 400 }}>{hint}</span>
    </label>
  );

  return (
    <form onSubmit={submit} aria-label="Change plans and GST" className="card" style={{ display: "grid", gap: "0.75rem", borderColor: "var(--color-teal)" }}>
      <h2 style={{ margin: 0, fontSize: "1.1rem" }}>Change prices, GST or free days</h2>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", alignItems: "start", gap: "0.75rem" }}>
        {field("1 month, in rupees", "month", keeps("month"))}
        {field("6 months, in rupees", "half_year", keeps("half_year"))}
        {field("1 year, in rupees", "year", keeps("year"))}
        {field("GST %", "gstPercent", "Inside the price; 0 to 28")}
        {field("GST number", "gstin", "Shown on receipts; empty = none", "text")}
        {field("Free days for a new account", "welcomeDays", "0 to 366")}
        {field("Free days per referral", "referralDays", "For each of the two people; 0 to 366")}
      </div>
      <label className="field-label">
        Why? (audit log)
        <input value={form.reason} onChange={(e) => set({ reason: e.target.value })} maxLength={300} />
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
