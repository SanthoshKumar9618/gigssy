import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Scale } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { ApiError, gigssyWebApi } from "../api/client";
import { changePages, usePagedList } from "../api/usePagedList";
import type { StaffDispute, StaffDisputeDetail } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { ListTabs } from "../components/ListTabs";
import { LoadMore } from "../components/LoadMore";
import { Notice, type NoticeValue } from "../components/Notice";
import { PageTitle } from "../components/PageTitle";
import { neighbour } from "../components/shortcuts";
import { StatusBadge } from "../components/StatusBadge";
import {
  ABOUT_OPTIONS,
  ANSWERS,
  type Answer,
  answerValid,
  canCountClient,
  DISPUTE_TABS,
  KIND_LABEL,
  nextStep,
  otherRole,
  parseAbout,
  parseDisputeStatus,
  personName,
  whatHappened,
} from "./disputes/logic";
import { formatAge, minutesSince } from "./ops/logic";
import { isActiveSuspension, when } from "./users/logic";

const KEY = ["admin", "disputes"] as const;
const PAGE = 100;
const MAX = 1000;
const disputeId = (d: StaffDispute) => d.dispute_id;
const caseNumber = (d: StaffDispute) => `GIG-${d.case_no}`;

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 409) return `${err.message}. Another admin may have handled it; the list was refreshed.`;
    if (err.status === 403) return `${err.message}.`;
    return `${err.code}: ${err.message}`;
  }
  return "Can't reach the Gigssy API.";
}

interface AnswerInput {
  dispute: StaffDispute;
  answer: Answer;
  message: string;
  otherMessage: string | null;
  clientNoShow: boolean;
}

/** Help cases, about a gig (redesign 6.2) or about an account (A2): the list on the left, one case and its answer on the right. */
export function DisputesPage() {
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<NoticeValue | null>(null);
  const { state } = useAuth();
  const me = state.status === "authenticated" ? state.me : null;
  const isAdmin = me?.roles.includes("admin") ?? false;
  const [params, setParams] = useSearchParams();
  const status = parseDisputeStatus(params.get("status"));
  const userId = params.get("user") ?? undefined;
  const about = parseAbout(params.get("about"));

  const listKey = [...KEY, "list", status, userId ?? "all", about ?? "all"];
  const list = listKey.join("/");
  const [picked, setPicked] = useState<{ list: string; dispute: StaffDispute } | null>(null);
  const pick = (dispute: StaffDispute | null) => setPicked(dispute && { list, dispute });

  const { query: disputes, rows, count } = usePagedList({
    queryKey: listKey,
    pageSize: PAGE,
    load: (limit, offset) => gigssyWebApi.getDisputes({ status, about, userId, limit, offset }),
    rowsOf: (page) => page,
    rowId: disputeId,
    refetchInterval: 60_000,
  });
  // As on Reports: a poll must never swap another case in under a half-written answer.
  const mine = picked?.list === list ? picked.dispute : null;
  const current = mine ? (rows.find((d) => d.dispute_id === mine.dispute_id) ?? mine) : (rows[0] ?? null);

  const one = useQuery({
    queryKey: [...KEY, "one", current?.dispute_id],
    queryFn: () => gigssyWebApi.getDispute(current!.dispute_id),
    enabled: current !== null,
    refetchInterval: 60_000,
  });

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: KEY });
    void queryClient.invalidateQueries({ queryKey: ["admin-kpis"] }); // the count in the menu
  }

  /** The case moved to another tab: take it off this list and show the one after it. */
  function leave(d: StaffDispute) {
    pick(neighbour(rows, d.dispute_id, disputeId));
    changePages<StaffDispute[]>(queryClient, listKey, (page) => page.filter((x) => x.dispute_id !== d.dispute_id));
    refresh();
  }

  const answer = useMutation({
    mutationFn: (v: AnswerInput) =>
      v.answer === "ask"
        ? gigssyWebApi.replyDispute(v.dispute.dispute_id, v.message)
        : gigssyWebApi.resolveDispute(v.dispute.dispute_id, {
            outcome: v.answer,
            message: v.message,
            other_message: v.otherMessage,
            client_no_show: v.clientNoShow,
          }),
    onSuccess: (_, v) => {
      const next = v.answer === "upheld" ? nextStep(v.dispute) : undefined;
      setNotice({
        tone: "teal",
        text:
          v.answer === "ask"
            ? `${caseNumber(v.dispute)}: question sent.`
            : `${caseNumber(v.dispute)} is decided and the person was told.${next ? " The decision changes nothing else by itself: do that next." : ""}`,
        link: next,
      });
      if (v.answer === "ask" && status === "waiting") refresh(); // it stays on this tab
      else leave(v.dispute);
    },
    onError: (err, v) => {
      setNotice({ tone: "coral", text: describeError(err) });
      if (err instanceof ApiError && err.status === 409) leave(v.dispute);
    },
  });

  const assign = useMutation({
    mutationFn: (d: StaffDispute) => gigssyWebApi.assignDispute(d.dispute_id),
    onSuccess: refresh,
    onError: (err) => {
      setNotice({ tone: "coral", text: describeError(err) });
      refresh();
    },
  });

  function show(nextStatus: string, user?: string, nextAbout: string | undefined = about) {
    setParams({
      ...(nextStatus !== "open" ? { status: nextStatus } : {}),
      ...(nextAbout ? { about: nextAbout } : {}),
      ...(user ? { user } : {}),
    });
  }

  const busy = answer.isPending || assign.isPending;
  // Never show one case's messages under another one's name while the next one loads.
  const detail = one.data?.dispute_id === current?.dispute_id ? one.data : undefined;

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <PageTitle icon={Scale} title="Disputes">
          Problems people report about a gig or their account, longest wait first. Every answer is logged. Reviewers read; admins answer and decide.
        </PageTitle>
        <button type="button" className="btn btn-outline" onClick={refresh}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>

      {!isAdmin && (
        <p style={{ margin: 0, color: "var(--color-ink-muted)" }}>You can read cases. Only admins can answer them.</p>
      )}
      {notice && <Notice value={notice} onClose={() => setNotice(null)} />}

      <div className="panel">
        <ListTabs
          tabs={DISPUTE_TABS}
          value={status}
          count={count}
          onChange={(next) => show(next, userId)}
          userId={userId}
          onShowEveryone={() => show(status)}
        />
        <div className="panel-bar audit-filters">
          <label>
            Show
            <select value={about ?? ""} onChange={(e) => show(status, userId, e.target.value)}>
              {ABOUT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {disputes.isError && (
          <p role="alert" className="panel-line">
            {describeError(disputes.error)}
          </p>
        )}
        {disputes.isLoading ? (
          <p className="panel-line">Loading cases…</p>
        ) : current ? (
          <div className="split">
            <section className="split-list" aria-label="Cases">
              <div className="split-rows">
                {rows.map((d) => (
                  <button
                    key={d.dispute_id}
                    type="button"
                    className="split-row"
                    aria-current={d.dispute_id === current.dispute_id ? "true" : undefined}
                    disabled={busy}
                    onClick={() => pick(d)}
                  >
                    <span className="split-row-top">
                      <strong>{KIND_LABEL[d.kind]}</strong>
                      <span className="mono age">{formatAge(minutesSince(d.waiting_since ?? d.decided_at ?? d.updated_at))}</span>
                    </span>
                    <span className="split-row-sub">
                      {caseNumber(d)} · {personName(d.opened_by_name)}
                      {d.against_id && ` vs ${personName(d.against_name)}`}
                    </span>
                  </button>
                ))}
              </div>
              <LoadMore query={disputes}>{`Showing the first ${rows.length}`}</LoadMore>
            </section>

            <section className="split-detail" aria-label="Case" onFocusCapture={() => !mine && pick(current)}>
              <CaseHead dispute={current} myId={me?.user_id} />
              {detail ? (
                <CaseBody dispute={detail} />
              ) : one.isError ? (
                <p role="alert" style={{ margin: 0 }}>
                  {describeError(one.error)}
                </p>
              ) : (
                <p style={{ margin: 0 }}>Loading the case…</p>
              )}
              {detail && isAdmin && current.status !== "resolved" && (
                <AnswerForm
                  key={current.dispute_id}
                  dispute={current}
                  saving={busy}
                  onAssign={current.assigned_to === me?.user_id ? undefined : () => assign.mutate(current)}
                  onSubmit={(a, message, otherMessage, clientNoShow) =>
                    answer.mutate({ dispute: current, answer: a, message, otherMessage, clientNoShow })
                  }
                />
              )}
            </section>
          </div>
        ) : disputes.data ? (
          <p className="panel-line">{DISPUTE_TABS.find((t) => t.value === status)!.empty}</p>
        ) : null}
      </div>
    </div>
  );
}

function CaseHead({ dispute: d, myId }: { dispute: StaffDispute; myId?: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
      <div>
        <h2 style={{ margin: 0, fontSize: "1.25rem" }}>{KIND_LABEL[d.kind]}</h2>
        <div className="split-meta">
          <span className="mono">{caseNumber(d)}</span>
          <span>
            opened by <Link to={`/admin/users/${d.opened_by}`}>{personName(d.opened_by_name)}</Link>
            {d.opened_as && ` (${d.opened_as})`}
          </span>
          {d.against_id && (
            <span>
              about <Link to={`/admin/users/${d.against_id}`}>{personName(d.against_name)}</Link> ({otherRole(d)})
            </span>
          )}
        </div>
      </div>
      <div className="split-meta">
        {d.waiting_since && (
          <StatusBadge
            label={`waiting ${formatAge(minutesSince(d.waiting_since))}`}
            tone={minutesSince(d.waiting_since) > 1440 ? "coral" : "amber"}
          />
        )}
        {d.outcome && (
          <StatusBadge label={d.outcome === "upheld" ? "agreed" : "rejected"} tone={d.outcome === "upheld" ? "teal" : "ink"} />
        )}
        {d.assigned_to && d.status !== "resolved" && (
          <StatusBadge label={d.assigned_to === myId ? "yours" : "another admin has it"} />
        )}
      </div>
    </div>
  );
}

function CaseBody({ dispute: d }: { dispute: StaffDisputeDetail }) {
  const job = useQuery({
    queryKey: ["admin", "job", d.job_id],
    queryFn: () => gigssyWebApi.getAdminJob(d.job_id!),
    enabled: d.job_id !== null,
  });
  return (
    <>
      <dl className="case-facts">
        {d.job_id ? (
          <div>
            <dt>Gig</dt>
            <dd>
              <Link to={`/admin/jobs/${d.job_id}`}>{d.job_title ?? "Open the gig"}</Link>
            </dd>
          </div>
        ) : (
          <div>
            <dt>Account</dt>
            <dd>
              <Link to={`/admin/users/${d.opened_by}`}>ID check, plan and history</Link>
            </dd>
          </div>
        )}
        <div>
          <dt>Orders</dt>
          <dd>
            <Link to={`/admin/orders?user=${d.opened_by}`}>Payments by {personName(d.opened_by_name)}</Link>
          </dd>
        </div>
        <div>
          <dt>Other cases</dt>
          <dd>
            <Link to={`/admin/disputes?user=${d.opened_by}`}>{d.opener_other_cases}</Link>
            {d.against_id && (
              <>
                {" and "}
                <Link to={`/admin/disputes?user=${d.against_id}`}>{d.against_other_cases}</Link>
              </>
            )}
          </dd>
        </div>
      </dl>

      {d.kind === "appeal" && <WhySuspended userId={d.opened_by} />}

      <div className="split-quote" role="group" aria-label="What happened">
        <strong>What happened</strong>
        {job.isError && (
          <span role="alert" className="split-row-sub">
            The gig&apos;s history didn&apos;t load. {describeError(job.error)}
          </span>
        )}
        <ol className="trail">
          {whatHappened(d, job.data).map((m, i) => (
            <li key={`${m.at}-${i}`}>
              {m.text}
              <small>{when(m.at)}</small>
            </li>
          ))}
        </ol>
      </div>

      <ol className="case-thread" aria-label="Messages">
        {d.messages.map((m) => (
          <li key={m.message_id} data-author={m.author}>
            <small>
              {m.author === "staff" ? "Gigssy support" : personName(d.opened_by_name)} · {when(m.created_at)}
            </small>
            <p>{m.body}</p>
          </li>
        ))}
      </ol>
    </>
  );
}

/** For an appeal: the staff note behind the suspension. The person never sees it, because it can
 * name who reported them; the admin explains it in their own words. */
function WhySuspended({ userId }: { userId: string }) {
  const suspensions = useQuery({
    queryKey: ["admin", "user", userId, "suspensions"],
    queryFn: () => gigssyWebApi.getUserSuspensions(userId),
  });
  const active = suspensions.data?.filter((s) => isActiveSuspension(s)) ?? [];
  return (
    <div className="split-quote" role="group" aria-label="Why they are suspended">
      <strong>Why they are suspended (only staff see this)</strong>
      {suspensions.isError ? (
        <span role="alert">{describeError(suspensions.error)}</span>
      ) : suspensions.isPending ? (
        <span>Loading…</span>
      ) : active.length === 0 ? (
        <span>Not suspended now. A pause after two no-shows is on their page.</span>
      ) : (
        active.map((s) => (
          <span key={s.id}>
            {s.reason}{" "}
            <small>
              since {when(s.starts_at)}, {s.ends_at ? `until ${when(s.ends_at)}` : "until lifted"}
              {s.source === "auto" && ", automatic"}
            </small>
          </span>
        ))
      )}
    </div>
  );
}

function AnswerForm({
  dispute,
  saving,
  onAssign,
  onSubmit,
}: {
  dispute: StaffDispute;
  saving: boolean;
  /** Left out when the case is already this admin's. */
  onAssign?: () => void;
  onSubmit: (answer: Answer, message: string, otherMessage: string | null, clientNoShow: boolean) => void;
}) {
  const [answer, setAnswer] = useState<Answer>("ask");
  const [message, setMessage] = useState("");
  const [tellOther, setTellOther] = useState(false);
  const [otherMessage, setOtherMessage] = useState("");
  const [clientMissed, setClientMissed] = useState(false);
  const deciding = answer !== "ask";
  const mayCount = canCountClient(dispute, answer);
  const valid = answerValid(answer, message, tellOther, otherMessage);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (valid && !saving) onSubmit(answer, message.trim(), deciding && tellOther ? otherMessage.trim() : null, mayCount && clientMissed);
  }

  return (
    <form onSubmit={submit} style={{ display: "grid", gap: "0.85rem" }} aria-label="Answer the case">
      <fieldset className="choice-cards" disabled={saving}>
        <legend>Answer</legend>
        {ANSWERS.map((a) => (
          <label key={a.value}>
            <input type="radio" name="answer" value={a.value} checked={answer === a.value} onChange={() => setAnswer(a.value)} />
            <span>
              <strong>{a.label}</strong>
              <br />
              <span style={{ color: "var(--color-ink-muted)" }}>{a.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <label className="field-label">
        Message to {personName(dispute.opened_by_name)}
        <textarea value={message} onChange={(e) => setMessage(e.target.value)} maxLength={MAX} rows={3} required disabled={saving} />
      </label>
      {mayCount && (
        <label style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
          <input type="checkbox" checked={clientMissed} onChange={(e) => setClientMissed(e.target.checked)} disabled={saving} />
          {personName(dispute.against_name)} (the client) didn&apos;t come: count it as a no-show. They are told.
        </label>
      )}
      {deciding && dispute.against_id && (
        <label style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
          <input type="checkbox" checked={tellOther} onChange={(e) => setTellOther(e.target.checked)} disabled={saving} />
          Also write to {personName(dispute.against_name)}. They don&apos;t know about this case yet.
        </label>
      )}
      {deciding && dispute.against_id && tellOther && (
        <label className="field-label">
          Message to {personName(dispute.against_name)}
          <textarea value={otherMessage} onChange={(e) => setOtherMessage(e.target.value)} maxLength={MAX} rows={2} disabled={saving} />
        </label>
      )}
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
        <button type="submit" className="btn btn-primary" disabled={!valid || saving}>
          {saving ? "Sending…" : deciding ? "Decide and send" : "Send question"}
        </button>
        {onAssign && (
          <button type="button" className="btn btn-outline" onClick={onAssign} disabled={saving}>
            {dispute.assigned_to ? "Take it over" : "Assign to me"}
          </button>
        )}
      </div>
    </form>
  );
}
