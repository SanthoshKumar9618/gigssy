import { useState } from "react";
import type { FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { ApiError, gigssyWebApi } from "../api/client";
import type { ReportAction, SafetyReportItem } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { Notice, type NoticeValue } from "../components/Notice";
import { StatusBadge } from "../components/StatusBadge";
import {
  AUTO_HIDE_AT,
  daysValid as checkDays,
  noteValid,
  parseStatus,
  REPORT_TABS,
  resolvedMessage,
  suspensionLabel,
} from "./safety/logic";
import { when } from "./users/logic";

const KEY = ["admin", "reports"] as const;
const LIMIT = 100;

const ACTIONS: Array<{ value: ReportAction; label: string; hint: string }> = [
  { value: "dismiss", label: "Dismiss", hint: "Nothing wrong found." },
  { value: "warn", label: "Warn", hint: "The user gets a warning notification." },
  { value: "suspend", label: "Suspend", hint: "Blocks the account. Leave days empty = until lifted." },
];

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 409) return `${err.message}. Another admin may have handled it; the queue was refreshed.`;
    if (err.status === 403) return "Only admins can resolve reports.";
    return `${err.code}: ${err.message}`;
  }
  return "Can't reach the Gigssy API.";
}

export function ReportsModerationPage() {
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<NoticeValue | null>(null);
  const [open, setOpen] = useState<SafetyReportItem | null>(null);

  const { state } = useAuth();
  const isAdmin = state.status === "authenticated" && state.me.roles.includes("admin");
  // In the address bar, so a list can be linked (the user page links here) and survives reload.
  const [params, setParams] = useSearchParams();
  const status = parseStatus(params.get("status"));
  const userId = params.get("user") ?? undefined;

  const reports = useQuery({
    queryKey: [...KEY, status, userId ?? "all"],
    queryFn: () => gigssyWebApi.getReports({ status, userId, limit: LIMIT }),
    refetchInterval: 60_000,
  });

  const rows = reports.data ?? [];
  const tab = REPORT_TABS.find((t) => t.value === status)!;

  function show(nextStatus: string, user?: string) {
    setOpen(null);
    setParams({ ...(nextStatus !== "open" ? { status: nextStatus } : {}), ...(user ? { user } : {}) });
  }

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <div>
          <h1 style={{ marginBottom: "0.25rem" }}>Safety reports</h1>
          <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>
            Open reports are oldest first, decided ones newest first. An account reported by {AUTO_HIDE_AT} different people in 24 hours
            is hidden automatically until an admin decides (BR-20).
          </p>
        </div>
        <button type="button" className="btn btn-outline" onClick={() => void reports.refetch()}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>

      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
        {REPORT_TABS.map((t) => (
          <button
            key={t.value}
            type="button"
            className={t.value === status ? "btn btn-primary" : "btn btn-outline"}
            aria-pressed={t.value === status}
            onClick={() => show(t.value, userId)}
          >
            {t.label}
          </button>
        ))}
        {userId && (
          <span>
            Only about{" "}
            <Link to={`/admin/users/${encodeURIComponent(userId)}`} className="mono">
              {userId.slice(0, 8)}…
            </Link>{" "}
            <button type="button" className="btn btn-outline" onClick={() => show(status)}>
              Show everyone
            </button>
          </span>
        )}
      </div>
      {!isAdmin && (
        <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>You can read reports. Only admins can decide them.</p>
      )}

      {notice && <Notice value={notice} onClose={() => setNotice(null)} />}

      {open && (
        <ResolveForm
          key={open.report_id}
          report={open}
          onCancel={() => setOpen(null)}
          onDone={(text, stillHidden) => {
            setNotice({
              tone: "teal",
              text,
              link: stillHidden ? { to: `/admin/users/${open.reported_user_id}`, label: "Open the user" } : undefined,
            });
            setOpen(null);
            void queryClient.invalidateQueries({ queryKey: KEY });
            void queryClient.invalidateQueries({ queryKey: ["admin", "user", open.reported_user_id] });
          }}
          onError={(err) => {
            setNotice({ tone: "coral", text: describeError(err) });
            if (err instanceof ApiError && err.status === 409) {
              setOpen(null);
              void queryClient.invalidateQueries({ queryKey: KEY });
            }
          }}
        />
      )}

      <div className="card" style={{ overflowX: "auto" }}>
        {reports.isError ? (
          <p role="alert" style={{ margin: 0 }}>
            {describeError(reports.error)}
          </p>
        ) : reports.isLoading ? (
          <p style={{ margin: 0 }}>Loading reports…</p>
        ) : rows.length === 0 ? (
          <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>{tab.empty}</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Reported</th>
                <th>User</th>
                <th>Reason</th>
                <th>Details</th>
                <th>Reporters (24 h)</th>
                {status !== "open" ? <th>Decided</th> : isAdmin ? <th aria-label="Actions" /> : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.report_id}>
                  <td>{when(r.created_at)}</td>
                  <td>
                    {r.reported_name ?? <em style={{ color: "var(--color-ink-muted)" }}>hidden</em>}
                    <div className="mono" style={{ fontSize: "0.8rem" }} title={r.reported_user_id}>
                      <Link to={`/admin/users/${r.reported_user_id}`}>{r.reported_user_id.slice(0, 8)}…</Link>
                    </div>
                    {r.suspended_by && <StatusBadge label={suspensionLabel(r.suspended_by) ?? ""} tone="coral" />}
                    {!userId && r.open_reports > 1 && (
                      <div style={{ fontSize: "0.8rem" }}>
                        <Link to={`/admin/reports?user=${r.reported_user_id}`}>{r.open_reports} open reports</Link>
                      </div>
                    )}
                  </td>
                  <td>
                    <StatusBadge label={r.reason.replace(/_/g, " ")} tone="amber" />
                  </td>
                  <td style={{ maxWidth: 360 }}>
                    {r.details || "—"}
                    <div style={{ fontSize: "0.8rem", display: "flex", gap: "0.75rem" }}>
                      {r.job_id && <Link to={`/admin/jobs/${r.job_id}`}>Gig</Link>}
                      <Link to={`/admin/users/${r.reporter_id}`}>Reporter</Link>
                    </div>
                  </td>
                  <td className="mono">
                    <StatusBadge
                      label={String(r.reporters_24h)}
                      tone={r.reporters_24h >= AUTO_HIDE_AT ? "coral" : "ink"}
                    />
                  </td>
                  {status !== "open" ? (
                    <td>{when(r.resolved_at)}</td>
                  ) : isAdmin ? (
                    <td>
                      <button type="button" className="btn btn-primary" onClick={() => setOpen(r)}>
                        Review
                      </button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {rows.length === LIMIT && (
          <p style={{ color: "var(--color-ink-muted)" }}>
            Showing the {status === "open" ? "oldest" : "newest"} {LIMIT}.
          </p>
        )}
      </div>
    </div>
  );
}

function ResolveForm({
  report,
  onCancel,
  onDone,
  onError,
}: {
  report: SafetyReportItem;
  onCancel: () => void;
  onDone: (text: string, stillHidden: boolean) => void;
  onError: (err: unknown) => void;
}) {
  const [action, setAction] = useState<ReportAction>("dismiss");
  const [note, setNote] = useState("");
  const [days, setDays] = useState("");

  const resolve = useMutation({
    mutationFn: () =>
      gigssyWebApi.resolveReport(report.report_id, {
        action,
        note: note.trim(),
        duration_days: action === "suspend" && days ? Number(days) : null,
      }),
    onSuccess: (res) => onDone(resolvedMessage(action, res.user_suspended), action !== "suspend" && res.user_suspended),
    onError,
  });

  const daysValid = checkDays(days);
  const valid = noteValid(note) && (action !== "suspend" || daysValid);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (valid) resolve.mutate();
  }

  return (
    <form className="card" onSubmit={submit} style={{ display: "grid", gap: "0.85rem" }} aria-label="Resolve report">
      <h3 style={{ margin: 0 }}>
        Resolve report on {report.reported_name ?? "hidden user"} · {report.reason.replace(/_/g, " ")}
      </h3>
      {report.details && <p style={{ margin: 0 }}>“{report.details}”</p>}

      <fieldset style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: "0.4rem" }}>
        <legend style={{ fontWeight: 600, marginBottom: "0.3rem" }}>Action</legend>
        {ACTIONS.map((a) => (
          <label key={a.value} style={{ display: "flex", gap: "0.5rem", alignItems: "baseline" }}>
            <input
              type="radio"
              name="action"
              value={a.value}
              checked={action === a.value}
              onChange={() => setAction(a.value)}
            />
            <span>
              <strong>{a.label}</strong> <span style={{ color: "var(--color-ink-muted)" }}>{a.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {action === "suspend" && (
        <label style={{ display: "grid", gap: "0.3rem", maxWidth: 220 }}>
          Days (1-365, empty = until lifted)
          <input
            value={days}
            onChange={(e) => setDays(e.target.value.trim())}
            inputMode="numeric"
            aria-invalid={!daysValid}
            style={{ padding: "0.5rem" }}
          />
        </label>
      )}

      <label style={{ display: "grid", gap: "0.3rem" }}>
        Note for the audit log (required)
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={300}
          rows={3}
          required
          style={{ padding: "0.5rem", font: "inherit" }}
        />
      </label>

      <div style={{ display: "flex", gap: "0.5rem" }}>
        <button
          type="submit"
          className={action === "suspend" ? "btn btn-coral" : "btn btn-primary"}
          disabled={!valid || resolve.isPending}
        >
          {resolve.isPending ? "Saving…" : `Confirm: ${ACTIONS.find((a) => a.value === action)?.label}`}
        </button>
        <button type="button" className="btn btn-outline" onClick={onCancel} disabled={resolve.isPending}>
          Cancel
        </button>
      </div>
    </form>
  );
}
