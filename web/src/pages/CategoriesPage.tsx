import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { ApiError, formatPaise, gigssyWebApi } from "../api/client";
import type { AdminCategory } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { Notice, type NoticeValue } from "../components/Notice";
import { StatusBadge } from "../components/StatusBadge";
import {
  type CategoryForm,
  categoryFormProblem,
  createRequest,
  defaultUnlockRupees,
  emptyForm,
  suggestCode,
} from "./categories/logic";

const KEY = ["admin", "categories"] as const;

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 403) return "Only admins can change categories.";
    if (err.status === 404) return "That category no longer exists. The list was refreshed.";
    return err.message || err.code;
  }
  return "Can't reach the Gigssy API.";
}

const price = (p: number | null) => (p === null ? <StatusBadge label="Not priced" tone="coral" /> : formatPaise(p));

/**
 * Categories people can post gigs in. A new one is created with its unlock and boost prices,
 * so the app never shows a category nobody can pay in. Off = hidden in the app and no new
 * gigs; gigs already running continue. Every change is audited with its reason.
 */
export function CategoriesPage() {
  const queryClient = useQueryClient();
  const { state } = useAuth();
  const isAdmin = state.status === "authenticated" && state.me.roles.includes("admin");
  const [notice, setNotice] = useState<NoticeValue | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<AdminCategory | null>(null);
  const list = useQuery({ queryKey: KEY, queryFn: () => gigssyWebApi.getCategories() });

  function done(text: string) {
    setNotice({ tone: "teal", text });
    setAdding(false);
    setEditing(null);
    void queryClient.invalidateQueries({ queryKey: KEY });
    void queryClient.invalidateQueries({ queryKey: ["meta"] });
    void queryClient.invalidateQueries({ queryKey: ["admin", "prices"] });
  }
  function failed(err: unknown) {
    setNotice({ tone: "coral", text: describeError(err) });
    void queryClient.invalidateQueries({ queryKey: KEY });
  }

  const rows = list.data ?? [];
  const on = rows.filter((c) => c.is_active).length;

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <div>
          <h1 style={{ marginBottom: "0.25rem" }}>Categories</h1>
          <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>
            What people can post gigs in. A new category gets its prices at once; change prices later on the Prices
            page. Turning one off hides it in the app and stops new gigs; running gigs continue.
          </p>
        </div>
        <button type="button" className="btn btn-outline" onClick={() => void list.refetch()} disabled={list.isFetching}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>
      {!isAdmin && <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>You can read categories. Only admins can change them.</p>}
      {notice && <Notice value={notice} onClose={() => setNotice(null)} />}

      {isAdmin && adding && <AddForm onCancel={() => setAdding(false)} onDone={done} onError={failed} />}
      {isAdmin && editing && (
        <EditForm key={editing.code} category={editing} onCancel={() => setEditing(null)} onDone={done} onError={failed} />
      )}

      <div className="card" style={{ overflowX: "auto", display: "grid", gap: "0.75rem" }}>
        {isAdmin && !adding && (
          <div>
            <button
              type="button"
              className="btn btn-teal"
              onClick={() => {
                setEditing(null);
                setAdding(true);
              }}
            >
              Add a category…
            </button>
          </div>
        )}
        {list.isError ? (
          <p role="alert" style={{ margin: 0 }}>
            {describeError(list.error)}
          </p>
        ) : list.isLoading ? (
          <p style={{ margin: 0 }}>Loading categories…</p>
        ) : rows.length === 0 ? (
          <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>No categories yet.</p>
        ) : (
          <>
            <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>
              {on} on, {rows.length - on} off. Shown in the app in this order.
            </p>
            <table className="table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th>Police check</th>
                  <th>Status</th>
                  <th>Unlock</th>
                  <th>URGENT</th>
                  <th>Wider reach</th>
                  <th>Running gigs</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.code}>
                    <td>
                      {c.name}
                      <div className="mono" style={{ color: "var(--color-ink-muted)", fontSize: "0.8rem" }}>
                        {c.code} · order {c.sort_order}
                      </div>
                    </td>
                    <td>{c.requires_police_check ? <StatusBadge label="Required" tone="amber" /> : "—"}</td>
                    <td>{c.is_active ? <StatusBadge label="On" tone="teal" /> : <StatusBadge label="Off" tone="ink" />}</td>
                    <td className="mono">{price(c.unlock_paise)}</td>
                    <td className="mono">{price(c.boost_urgent_paise)}</td>
                    <td className="mono">{price(c.boost_wide_paise)}</td>
                    <td>{c.open_jobs}</td>
                    <td style={{ textAlign: "right" }}>
                      {isAdmin && (
                        <button
                          type="button"
                          className="btn btn-outline"
                          aria-label={`Edit ${c.name}`}
                          onClick={() => {
                            setAdding(false);
                            setEditing(c);
                          }}
                        >
                          Edit…
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>
    </div>
  );
}

const field = { display: "grid", gap: "0.3rem" } as const;
const input = { padding: "0.5rem" } as const;

function AddForm({
  onCancel,
  onDone,
  onError,
}: {
  onCancel: () => void;
  onDone: (text: string) => void;
  onError: (err: unknown) => void;
}) {
  const [form, setForm] = useState<CategoryForm>(emptyForm());
  const [codeEdited, setCodeEdited] = useState(false);
  const [touched, setTouched] = useState(false);
  const problem = categoryFormProblem(form);
  const save = useMutation({
    mutationFn: () => gigssyWebApi.createCategory(createRequest(form)),
    onSuccess: (c) => onDone(`${c.name} was added and is on in the app now.`),
    onError,
  });
  const set = (patch: Partial<CategoryForm>) => setForm((f) => ({ ...f, ...patch }));

  function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!problem) save.mutate();
  }

  return (
    <form onSubmit={submit} aria-label="Add category" className="card" style={{ display: "grid", gap: "0.75rem", borderColor: "var(--color-teal)" }}>
      <h2 style={{ margin: 0, fontSize: "1.1rem" }}>Add a category</h2>
      <label style={field}>
        Name (what people see)
        <input
          value={form.name}
          maxLength={60}
          onChange={(e) => set({ name: e.target.value, ...(codeEdited ? {} : { code: suggestCode(e.target.value) }) })}
          placeholder="Lifeguard (swimming pools)"
          style={input}
        />
      </label>
      <label style={field}>
        Code (can't be changed later)
        <input
          className="mono"
          value={form.code}
          maxLength={32}
          onChange={(e) => {
            setCodeEdited(true);
            set({ code: e.target.value });
          }}
          style={input}
        />
      </label>
      <label>
        <input type="checkbox" checked={form.police} onChange={(e) => set({ police: e.target.checked })} /> Workers need a police
        check (they enter homes or guard people or property)
      </label>
      <label style={field}>
        Order in the app (lower first; Other is 99)
        <input inputMode="numeric" value={form.sortOrder} onChange={(e) => set({ sortOrder: e.target.value })} style={input} />
      </label>
      <fieldset style={{ border: 0, padding: 0, margin: 0, display: "flex", gap: "1rem", flexWrap: "wrap" }}>
        <legend style={{ marginBottom: "0.3rem" }}>Prices in rupees (empty = the usual price)</legend>
        <label style={field}>
          Unlock
          <input inputMode="decimal" value={form.unlock} onChange={(e) => set({ unlock: e.target.value })} placeholder={String(defaultUnlockRupees(form.police))} style={input} />
        </label>
        <label style={field}>
          URGENT boost
          <input inputMode="decimal" value={form.urgent} onChange={(e) => set({ urgent: e.target.value })} placeholder="49" style={input} />
        </label>
        <label style={field}>
          Wider reach boost
          <input inputMode="decimal" value={form.wide} onChange={(e) => set({ wide: e.target.value })} placeholder="29" style={input} />
        </label>
      </fieldset>
      <label style={field}>
        Why? (audit log)
        <input value={form.reason} onChange={(e) => set({ reason: e.target.value })} maxLength={300} style={input} />
      </label>
      {problem && touched && (
        <p role="alert" style={{ margin: 0, color: "var(--color-coral)" }}>
          {problem}
        </p>
      )}
      <div style={{ display: "flex", gap: "0.75rem" }}>
        <button type="submit" className="btn btn-teal" disabled={save.isPending}>
          {save.isPending ? "Adding…" : "Add category"}
        </button>
        <button type="button" className="btn btn-outline" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function EditForm({
  category,
  onCancel,
  onDone,
  onError,
}: {
  category: AdminCategory;
  onCancel: () => void;
  onDone: (text: string) => void;
  onError: (err: unknown) => void;
}) {
  const [name, setName] = useState(category.name);
  const [police, setPolice] = useState(category.requires_police_check);
  const [active, setActive] = useState(category.is_active);
  const [order, setOrder] = useState(String(category.sort_order));
  const [reason, setReason] = useState("");
  const isFallback = category.code === "other";

  const changes = {
    ...(name.trim() !== category.name ? { name: name.trim() } : {}),
    ...(police !== category.requires_police_check ? { requires_police_check: police } : {}),
    ...(active !== category.is_active ? { is_active: active } : {}),
    ...(order.trim() !== String(category.sort_order) ? { sort_order: Number(order) } : {}),
  };
  const problem =
    name.trim().length < 2 || name.trim().length > 60
      ? "Name: 2 to 60 characters."
      : !/^\d+$/.test(order.trim()) || Number(order) > 1000
        ? "Order: a whole number from 0 to 1000."
        : Object.keys(changes).length === 0
          ? "Nothing changed yet."
          : reason.trim().length < 5 || reason.trim().length > 300
            ? "Why: 5 to 300 characters (audit log)."
            : null;

  const save = useMutation({
    mutationFn: () => gigssyWebApi.updateCategory(category.code, { ...changes, reason: reason.trim() }),
    onSuccess: (c) => onDone(`${c.name} was saved${c.is_active ? "" : " and is off: hidden in the app, no new gigs"}.`),
    onError,
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!problem) save.mutate();
      }}
      aria-label="Edit category"
      className="card"
      style={{ display: "grid", gap: "0.75rem", borderColor: "var(--color-amber)" }}
    >
      <h2 style={{ margin: 0, fontSize: "1.1rem" }}>
        Edit {category.name} <span className="mono">({category.code})</span>
      </h2>
      <label style={field}>
        Name
        <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} style={input} />
      </label>
      <label>
        <input type="checkbox" checked={police} onChange={(e) => setPolice(e.target.checked)} /> Workers need a police check
      </label>
      <label>
        <input type="checkbox" checked={active} disabled={isFallback} onChange={(e) => setActive(e.target.checked)} /> On in the app
        {isFallback ? " (Other always stays on)" : ""}
      </label>
      {!active && category.is_active && category.open_jobs > 0 && (
        <p style={{ margin: 0 }}>
          {category.open_jobs} running gig{category.open_jobs === 1 ? "" : "s"} in this category will continue; only new gigs stop.
        </p>
      )}
      <label style={field}>
        Order in the app
        <input inputMode="numeric" value={order} onChange={(e) => setOrder(e.target.value)} style={input} />
      </label>
      <label style={field}>
        Why? (audit log)
        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} style={input} />
      </label>
      {problem && Object.keys(changes).length > 0 && (
        <p role="alert" style={{ margin: 0, color: "var(--color-coral)" }}>
          {problem}
        </p>
      )}
      <div style={{ display: "flex", gap: "0.75rem" }}>
        <button type="submit" className="btn btn-teal" disabled={!!problem || save.isPending}>
          {save.isPending ? "Saving…" : "Save"}
        </button>
        <button type="button" className="btn btn-outline" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
