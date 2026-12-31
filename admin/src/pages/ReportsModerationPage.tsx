import { useState } from "react";
import type { FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Flag, RefreshCw } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { ApiError, gigssyWebApi } from "../api/client";
import { changePages, usePagedList } from "../api/usePagedList";
import type { ReportAction, SafetyReportItem } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { ExcelLink } from "../components/ExcelLink";
import { initials } from "../components/initials";
import { ListTabs } from "../components/ListTabs";
import { LoadMore } from "../components/LoadMore";
import { Notice, type NoticeValue } from "../components/Notice";
import { PageTitle } from "../components/PageTitle";
import { neighbour } from "../components/shortcuts";
import { StatusBadge } from "../components/StatusBadge";
import { ReportChat } from "./safety/ReportChat";
import {
  AUTO_HIDE_AT,
  daysValid as checkDays,
  noteValid,
  parseStatus,
  REPORT_TABS,
  reportersLabel,
  resolvedMessage,
  SERIOUS_REASONS,
  suspensionLabel,
} from "./safety/logic";
import { formatAge, minutesSince } from "./ops/logic";
import { when } from "./users/logic";

const KEY = ["admin", "reports"] as const;
const PAGE = 100;

const ACTIONS: Array<{ value: ReportAction; label: string; hint: string }> = [
  { value: "dismiss", label: "Dismiss", hint: "Nothing wrong found." },
  { value: "warn", label: "Warn", hint: "The user gets a warning notification." },
  { value: "suspend", label: "Suspend", hint: "Blocks the account. Leave days empty = until lifted." },
];

const reportId = (r: SafetyReportItem) => r.report_id;
const reasonText = (r: SafetyReportItem) => r.reason.replace(/_/g, " ");

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 409) return `${err.message}. Another admin may have handled it; the queue was refreshed.`;
    if (err.status === 403) return "Only admins can resolve reports.";
    return `${err.code}: ${err.message}`;
  }
  return "Can't reach the Gigssy API.";
}

/** Safety reports: the list on the left, one report and its decision on the right. */
export function ReportsModerationPage() {
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<NoticeValue | null>(null);

  const { state } = useAuth();
  const isAdmin = state.status === "authenticated" && state.me.roles.includes("admin");
  // In the address bar, so a list can be linked (the user page links here) and survives reload.
  const [params, setParams] = useSearchParams();
  const status = parseStatus(params.get("status"));
  const userId = params.get("user") ?? undefined;

  const listKey = [...KEY, status, userId ?? "all"];
  const list = listKey.join("/");
  // Remembers its list, so the browser's Back button can't carry a report into another tab.
  const [picked, setPicked] = useState<{ list: string; report: SafetyReportItem } | null>(null);
  const pick = (report: SafetyReportItem | null) => setPicked(report && { list, report });

  const { query: reports, rows, count } = usePagedList({
    queryKey: listKey,
    pageSize: PAGE,
    load: (limit, offset) => gigssyWebApi.getReports({ status, userId, limit, offset }),
    rowsOf: (page) => page,
    rowId: reportId,
    refetchInterval: 60_000,
  });
  const tab = REPORT_TABS.find((t) => t.value === status)!;

  // A picked report stays on screen even when a poll drops it (another admin decided it): never
  // swap another person in under a half-written note. Deciding it then answers 409.
  const mine = picked?.list === list ? picked.report : null;
  const current = mine ? (rows.find((r) => r.report_id === mine.report_id) ?? mine) : (rows[0] ?? null);

  /** Takes a decided report off the list at once and moves to the one after it. */
  function leave(report: SafetyReportItem) {
    pick(neighbour(rows, report.report_id, reportId));
    changePages<SafetyReportItem[]>(queryClient, listKey, (page) => page.filter((r) => r.report_id !== report.report_id));
    void queryClient.invalidateQueries({ queryKey: KEY });
    void queryClient.invalidateQueries({ queryKey: ["admin", "user", report.reported_user_id] });
    void queryClient.invalidateQueries({ queryKey: ["admin-kpis"] }); // the count in the menu
  }

  const resolve = useMutation({
    mutationFn: (v: { report: SafetyReportItem; action: ReportAction; note: string; days: number | null }) =>
      gigssyWebApi.resolveReport(v.report.report_id, { action: v.action, note: v.note, duration_days: v.days }),
    onSuccess: (res, v) => {
      const stillHidden = v.action !== "suspend" && res.user_suspended;
      setNotice({
        tone: "teal",
        text: resolvedMessage(v.action, res.user_suspended),
        link: stillHidden ? { to: `/admin/users/${v.report.reported_user_id}`, label: "Open the user" } : undefined,
      });
      leave(v.report);
    },
    onError: (err, v) => {
      setNotice({ tone: "coral", text: describeError(err) });
      if (err instanceof ApiError && err.status === 409) leave(v.report);
    },
  });

  function show(nextStatus: string, user?: string) {
    setParams({ ...(nextStatus !== "open" ? { status: nextStatus } : {}), ...(user ? { user } : {}) });
  }

  /** The next report without deciding this one; after the last, back to the first. */
  function skip() {
    const i = rows.findIndex((r) => r.report_id === current?.report_id);
    pick(rows[i + 1] ?? rows[0] ?? null);
  }

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <PageTitle icon={Flag} title="Reports">
          Open reports are oldest first, decided ones newest first. An account reported by {AUTO_HIDE_AT} different people in 24 hours
          is hidden automatically until an admin decides (BR-20). Reviewers read; admins decide.
        </PageTitle>
        {isAdmin && <ExcelLink report="reports" />}
        <button type="button" className="btn btn-outline" onClick={() => void reports.refetch()}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>

      {!isAdmin && (
        <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>You can read reports. Only admins can decide them.</p>
      )}

      {notice && <Notice value={notice} onClose={() => setNotice(null)} />}

      <div className="panel">
        <ListTabs
          tabs={REPORT_TABS}
          value={status}
          count={count}
          onChange={(next) => show(next, userId)}
          userId={userId}
          onShowEveryone={() => show(status)}
        />

        {reports.isError && (
          <p role="alert" className="panel-line">
            {describeError(reports.error)}
          </p>
        )}

        {reports.isLoading ? (
          <p className="panel-line">Loading reports…</p>
        ) : current ? (
          <div className="split">
            <section className="split-list" aria-label="Reports">
              <div className="split-rows">
                {rows.map((r) => (
                  <button
                    key={r.report_id}
                    type="button"
                    className="split-row"
                    aria-current={r.report_id === current.report_id ? "true" : undefined}
                    disabled={resolve.isPending}
                    onClick={() => pick(r)}
                  >
                    <span className="split-row-top">
                      <strong>{r.reported_name ?? <em>Hidden user</em>}</strong>
                      <span className="mono age" title={when(r.created_at)}>
                        {formatAge(minutesSince(r.created_at))}
                      </span>
                    </span>
                    <span className="split-reason">{reasonText(r)}</span>
                    <span className="split-row-sub">
                      {reportersLabel(r.reporters_24h)}
                      {r.suspended_by && <> · {suspensionLabel(r.suspended_by)}</>}
                    </span>
                  </button>
                ))}
              </div>
              <LoadMore query={reports}>{`Showing the ${status === "open" ? "oldest" : "newest"} ${rows.length}`}</LoadMore>
            </section>

            {/* Touching the form picks this report, so a refresh can't move on to another one. */}
            <section className="split-detail" aria-label="Report" onFocusCapture={() => !mine && pick(current)}>
              <ReportDetail report={current} onlyThisUser={userId !== undefined} />
              {isAdmin && current.job_id && <ReportChat key={`chat-${current.report_id}`} report={current} />}
              {status === "open" && isAdmin && (
                <ResolveForm
                  key={current.report_id}
                  holdsErasure={SERIOUS_REASONS.includes(current.reason)}
                  userId={current.reported_user_id}
                  saving={resolve.isPending}
                  onSkip={rows.length > 1 ? skip : undefined}
                  onSubmit={(action, note, days) => resolve.mutate({ report: current, action, note, days })}
                />
              )}
            </section>
          </div>
        ) : reports.data ? (
          <p className="panel-line">{tab.empty}</p>
        ) : null}
      </div>
    </div>
  );
}

function ReportDetail({ report: r, onlyThisUser }: { report: SafetyReportItem; onlyThisUser: boolean }) {
  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
        <div style={{ display: "flex", gap: "0.75rem", alignItems: "center" }}>
          <span className="avatar" aria-hidden>
            {r.reported_name ? initials(r.reported_name) : "?"}
          </span>
          <div>
            <h2 style={{ margin: 0, fontSize: "1.125rem" }}>{r.reported_name ?? "Hidden user"}</h2>
            <div className="split-meta">
              <span className="mono" title={r.reported_user_id}>
                {r.reported_user_id.slice(0, 8)}…
              </span>
              {r.suspended_by && <StatusBadge label={suspensionLabel(r.suspended_by) ?? ""} tone="coral" />}
              {!onlyThisUser && r.open_reports > 1 && (
                <Link to={`/admin/reports?user=${r.reported_user_id}`}>{r.open_reports} open reports</Link>
              )}
            </div>
          </div>
        </div>
        <Link to={`/admin/users/${r.reported_user_id}`}>Open user →</Link>
      </div>

      <div className="split-quote">
        <span className="split-row-sub">
          Reported {formatAge(minutesSince(r.created_at))} ago, {when(r.created_at)}
          {r.resolved_at && ` · decided ${when(r.resolved_at)}`}
        </span>
        <strong className="split-reason">{reasonText(r)}</strong>
        <p style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
          {r.details ? `“${r.details}”` : "No details were given."}
        </p>
        <div className="split-meta">
          <StatusBadge label={reportersLabel(r.reporters_24h)} tone={r.reporters_24h >= AUTO_HIDE_AT ? "coral" : "ink"} />
          {r.job_id && <Link to={`/admin/jobs/${r.job_id}`}>Gig</Link>}
          <Link to={`/admin/users/${r.reporter_id}`}>Reporter</Link>
        </div>
      </div>
    </>
  );
}

function ResolveForm({
  holdsErasure,
  userId,
  saving,
  onSkip,
  onSubmit,
}: {
  holdsErasure: boolean;
  userId: string;
  saving: boolean;
  onSkip?: () => void;
  onSubmit: (action: ReportAction, note: string, days: number | null) => void;
}) {
  const [action, setAction] = useState<ReportAction>("dismiss");
  const [note, setNote] = useState("");
  const [days, setDays] = useState("");

  const daysValid = checkDays(days);
  const valid = noteValid(note) && (action !== "suspend" || daysValid);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (valid && !saving) onSubmit(action, note.trim(), action === "suspend" && days ? Number(days) : null);
  }

  return (
    <form onSubmit={submit} style={{ display: "grid", gap: "0.85rem" }} aria-label="Resolve report">
      <fieldset className="choice-cards" disabled={saving}>
        <legend>Decision</legend>
        {ACTIONS.map((a) => (
          <label key={a.value}>
            <input
              type="radio"
              name="action"
              value={a.value}
              checked={action === a.value}
              onChange={() => setAction(a.value)}
            />
            <span>
              <strong>{a.label}</strong>
              <br />
              <span style={{ color: "var(--color-ink-muted)" }}>{a.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {action === "suspend" && (
        <label className="field-label" style={{ maxWidth: 260 }}>
          Days (1-365, empty = until lifted)
          <input
            value={days}
            onChange={(e) => setDays(e.target.value.trim())}
            inputMode="numeric"
            aria-invalid={!daysValid}
            disabled={saving}
          />
        </label>
      )}

      <label className="field-label">
        Note for the audit log (required)
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={300}
          rows={2}
          required
          disabled={saving}
        />
      </label>

      {holdsErasure && (
        <small>
          While this report is open, the account can't be erased. After your decision a waiting deletion goes on. Need the data
          longer? First place a hold on <Link to={`/admin/users/${userId}`}>their page</Link>.
        </small>
      )}

      <div style={{ display: "flex", gap: "0.5rem" }}>
        <button
          type="submit"
          className={action === "suspend" ? "btn btn-coral" : "btn btn-primary"}
          disabled={!valid || saving}
        >
          {saving ? "Saving…" : `Confirm: ${ACTIONS.find((a) => a.value === action)?.label}`}
        </button>
        {onSkip && (
          <button type="button" className="btn btn-outline" onClick={onSkip} disabled={saving}>
            Skip
          </button>
        )}
      </div>
    </form>
  );
}
