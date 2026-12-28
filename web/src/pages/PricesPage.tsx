import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Tag } from "lucide-react";
import { ApiError, formatPaise, gigssyWebApi } from "../api/client";
import type { PriceKind } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { Notice, type NoticeValue } from "../components/Notice";
import { PageTitle } from "../components/PageTitle";
import { StatusBadge } from "../components/StatusBadge";
import {
  PRICE_KINDS,
  type PriceForm,
  type PriceRow,
  changedMessage,
  kindLabel,
  priceFormProblem,
  priceRequest,
  priceSummary,
  rowsFor,
} from "./prices/logic";
import { day, when } from "./users/logic";

const KEY = ["admin", "prices"] as const;

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === "PRICE_CHANGE_PENDING") return `${err.message}. Cancel the scheduled change first.`;
    if (err.status === 403) return "Only admins can change prices.";
    if (err.status === 404) return "That category or scheduled change no longer exists. The list was refreshed.";
    return err.message || err.code;
  }
  return "Can't reach the Gigssy API.";
}

/**
 * F5.2: boost prices (worker plans have their own page). Admins change one category or all, now or on a date; every
 * change is audited with its reason, and orders already made keep the price they were charged.
 */
export function PricesPage() {
  const queryClient = useQueryClient();
  const { state } = useAuth();
  const isAdmin = state.status === "authenticated" && state.me.roles.includes("admin");
  const [kind, setKind] = useState<PriceKind>("boost_urgent");
  const [notice, setNotice] = useState<NoticeValue | null>(null);
  const [editing, setEditing] = useState<{ category: string } | null>(null);
  const [cancelling, setCancelling] = useState<PriceRow | null>(null);

  const prices = useQuery({ queryKey: KEY, queryFn: () => gigssyWebApi.getPrices() });
  const meta = useQuery({ queryKey: ["meta"], queryFn: () => gigssyWebApi.getMeta(), staleTime: 300_000 });
  const categories = meta.data?.categories ?? [];
  const rows = rowsFor(kind, prices.data ?? [], categories);
  const nameOf = (code: string) => categories.find((c) => c.code === code)?.name ?? code;
  const kindInfo = PRICE_KINDS.find((k) => k.value === kind)!;

  function refreshed(text: string) {
    setNotice({ tone: "teal", text });
    setEditing(null);
    setCancelling(null);
    void queryClient.invalidateQueries({ queryKey: KEY });
  }
  function failed(err: unknown) {
    setNotice({ tone: "coral", text: describeError(err) });
    void queryClient.invalidateQueries({ queryKey: KEY });
  }

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <PageTitle icon={Tag} title="Prices">
          What clients pay to boost a gig. A change starts now or on a date you pick (up to 90
          days ahead). Orders already made keep the price they were charged.
        </PageTitle>
        <button type="button" className="btn btn-outline" onClick={() => void prices.refetch()} disabled={prices.isFetching}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem 1rem", flexWrap: "wrap" }}>
        <div className="segmented three" role="tablist" aria-label="Price kind">
          {PRICE_KINDS.map((k) => (
            <button
              key={k.value}
              type="button"
              role="tab"
              aria-selected={k.value === kind}
              onClick={() => {
                setKind(k.value);
                setEditing(null);
                setCancelling(null);
              }}
            >
              {k.label}
            </button>
          ))}
        </div>
        {isAdmin && !editing && (
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => {
              setCancelling(null);
              setEditing({ category: "" });
            }}
          >
            Change for every category…
          </button>
        )}
      </div>
      <p className="muted-line">
        {kindInfo.what}
        {!isAdmin && " You can read prices. Only admins can change them."}
      </p>

      {notice && <Notice value={notice} onClose={() => setNotice(null)} />}

      {isAdmin && editing && (
        <ChangeForm
          key={`${kind}-${editing.category}`}
          kind={kind}
          initialCategory={editing.category}
          categories={categories}
          nameOf={nameOf}
          onCancel={() => setEditing(null)}
          onDone={(t) => refreshed(t)}
          onError={failed}
        />
      )}
      {isAdmin && cancelling && (
        <CancelForm
          key={`${kind}-${cancelling.category}`}
          kind={kind}
          row={cancelling}
          onCancel={() => setCancelling(null)}
          onDone={() => refreshed(`The scheduled change for ${cancelling.name} was cancelled. The current price runs on.`)}
          onError={failed}
        />
      )}

      <div className="panel">
        {prices.isError ? (
          <p role="alert" className="panel-line">
            {describeError(prices.error)}
          </p>
        ) : prices.isLoading ? (
          <p className="panel-line">Loading prices…</p>
        ) : rows.length === 0 ? (
          <p className="panel-line">No categories yet.</p>
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th>Police check</th>
                  <th className="num">Price now</th>
                  <th>Since</th>
                  <th>Scheduled change</th>
                  {isAdmin && <th aria-label="Actions" />}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const cur = r.item?.current ?? null;
                  const next = r.item?.scheduled ?? null;
                  const police = categories.find((c) => c.code === r.category)?.requires_police_check;
                  return (
                    <tr key={r.category}>
                      <td style={{ fontWeight: 600 }}>{r.name}</td>
                      <td>
                        {police ? (
                          <StatusBadge label="needed" tone="amber" />
                        ) : (
                          <span className="split-row-sub">{police === undefined ? "—" : "not needed"}</span>
                        )}
                      </td>
                      <td className="num mono" style={{ fontWeight: 600 }}>
                        {cur ? formatPaise(cur.amount_paise) : <StatusBadge label="Not priced" tone="coral" />}
                      </td>
                      <td className="mono" title={cur ? when(cur.valid_from) : undefined}>
                        {cur ? day(cur.valid_from) : "—"}
                      </td>
                      <td>
                        {next ? (
                          <span style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem" }}>
                            <StatusBadge label={`${formatPaise(next.amount_paise)} from ${when(next.valid_from)}`} tone="amber" />
                            {isAdmin && (
                              <button
                                type="button"
                                className="btn btn-outline"
                                aria-label={`Cancel the scheduled change for ${r.name}`}
                                onClick={() => {
                                  setEditing(null);
                                  setCancelling(r);
                                }}
                              >
                                Cancel…
                              </button>
                            )}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      {isAdmin && (
                        <td className="num">
                          <button
                            type="button"
                            className="btn btn-outline"
                            aria-label={`Change the price for ${r.name}`}
                            disabled={!!next}
                            title={next ? "Cancel the scheduled change first" : undefined}
                            onClick={() => {
                              setCancelling(null);
                              setEditing({ category: r.category });
                            }}
                          >
                            Change…
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function ChangeForm({
  kind,
  initialCategory,
  categories,
  nameOf,
  onCancel,
  onDone,
  onError,
}: {
  kind: PriceKind;
  initialCategory: string;
  categories: { code: string; name: string }[];
  nameOf: (code: string) => string;
  onCancel: () => void;
  onDone: (text: string) => void;
  onError: (err: unknown) => void;
}) {
  const [form, setForm] = useState<PriceForm>({ kind, category: initialCategory, amount: "", when: "now", startsAt: "", reason: "" });
  const [touched, setTouched] = useState(false);
  const problem = priceFormProblem(form);
  const save = useMutation({
    mutationFn: () => gigssyWebApi.changePrice(priceRequest(form)!),
    onSuccess: (r) => onDone(changedMessage(r)),
    onError,
  });
  const set = (patch: Partial<PriceForm>) => setForm((f) => ({ ...f, ...patch }));

  function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!problem) save.mutate();
  }

  return (
    <form onSubmit={submit} aria-label="Change price" className="card" style={{ display: "grid", gap: "0.75rem", borderColor: "var(--color-teal)" }}>
      <h2 style={{ margin: 0, fontSize: "1.1rem" }}>Change the {kindLabel(kind)} price</h2>
      <label className="field-label">
        Category
        <select value={form.category} onChange={(e) => set({ category: e.target.value })}>
          <option value="">Every category</option>
          {categories.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label className="field-label">
        New price in rupees (₹1 to ₹1,000)
        <input inputMode="decimal" value={form.amount} onChange={(e) => set({ amount: e.target.value })} placeholder="39" />
      </label>
      <fieldset style={{ border: 0, padding: 0, margin: 0, display: "flex", gap: "1rem", flexWrap: "wrap", alignItems: "center" }}>
        <legend style={{ marginBottom: "0.3rem" }}>Starts</legend>
        <label>
          <input type="radio" name="when" checked={form.when === "now"} onChange={() => set({ when: "now" })} /> Now
        </label>
        <label>
          <input type="radio" name="when" checked={form.when === "later"} onChange={() => set({ when: "later" })} /> On a date
        </label>
        {form.when === "later" && (
          <input
            type="datetime-local"
            aria-label="Start date and time"
            value={form.startsAt}
            onChange={(e) => set({ startsAt: e.target.value })}
          />
        )}
      </fieldset>
      <label className="field-label">
        Why? (audit log)
        <input value={form.reason} onChange={(e) => set({ reason: e.target.value })} maxLength={300} />
      </label>
      {problem && touched ? (
        <p role="alert" style={{ margin: 0, color: "var(--color-coral-ink)" }}>
          {problem}
        </p>
      ) : !problem ? (
        <p style={{ margin: 0 }}>{priceSummary(form, nameOf)}</p>
      ) : null}
      <div style={{ display: "flex", gap: "0.75rem" }}>
        <button type="submit" className="btn btn-teal" disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save price"}
        </button>
        <button type="button" className="btn btn-outline" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function CancelForm({
  kind,
  row,
  onCancel,
  onDone,
  onError,
}: {
  kind: PriceKind;
  row: PriceRow;
  onCancel: () => void;
  onDone: () => void;
  onError: (err: unknown) => void;
}) {
  const [reason, setReason] = useState("");
  const ok = reason.trim().length >= 5 && reason.trim().length <= 300;
  const act = useMutation({
    mutationFn: () => gigssyWebApi.cancelScheduledPrice({ kind, category_code: row.category, reason: reason.trim() }),
    onSuccess: onDone,
    onError,
  });
  const next = row.item?.scheduled;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) act.mutate();
      }}
      aria-label="Cancel scheduled price"
      className="card"
      style={{ display: "grid", gap: "0.75rem", borderColor: "var(--color-amber)" }}
    >
      <h2 style={{ margin: 0, fontSize: "1.1rem" }}>
        Cancel {next ? `${formatPaise(next.amount_paise)} from ${when(next.valid_from)}` : "the scheduled change"} for {row.name}
      </h2>
      <label className="field-label">
        Why? (audit log, 5 to 300 characters)
        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
      </label>
      <div style={{ display: "flex", gap: "0.75rem" }}>
        <button type="submit" className="btn btn-coral" disabled={!ok || act.isPending}>
          {act.isPending ? "Cancelling…" : "Cancel the change"}
        </button>
        <button type="button" className="btn btn-outline" onClick={onCancel}>
          Keep it
        </button>
      </div>
    </form>
  );
}
