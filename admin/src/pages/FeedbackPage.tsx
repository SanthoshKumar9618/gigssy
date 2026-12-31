import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MessageSquareWarning, RefreshCw } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { ApiError, gigssyWebApi } from "../api/client";
import { usePagedList } from "../api/usePagedList";
import type { Feedback } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { ListTabs } from "../components/ListTabs";
import { LoadMore } from "../components/LoadMore";
import { Notice, type NoticeValue } from "../components/Notice";
import { PageTitle } from "../components/PageTitle";
import { StatusBadge } from "../components/StatusBadge";
import { DECISIONS, decidedText, FEEDBACK_TABS, FLAGS, parseFeedbackTab, stars, type Decision } from "./insights/logic";
import { noteValid } from "./safety/logic";
import { day, label, when } from "./users/logic";

const KEY = ["admin", "feedback"] as const;
const PAGE = 100;

function describeError(err: unknown): string {
  if (err instanceof ApiError) return err.status === 403 ? `${err.message}.` : `${err.code}: ${err.message}`;
  return "Can't reach the Gigssy API.";
}

/** Redesign 6.10: ratings the filters flagged. Staff hide or keep; nobody edits the words. */
export function FeedbackPage() {
  const { state } = useAuth();
  const isAdmin = state.status === "authenticated" && state.me.roles.includes("admin");
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [notice, setNotice] = useState<NoticeValue | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const tab = parseFeedbackTab(params.get("tab"));
  const userId = params.get("user") ?? undefined;

  const { query: list, rows, count } = usePagedList({
    queryKey: [...KEY, tab, userId ?? "all"],
    pageSize: PAGE,
    load: (limit, offset) => gigssyWebApi.getFeedback(tab, userId, limit, offset),
    rowsOf: (page) => page,
    rowId: (r) => r.rating_id,
  });

  const decide = useMutation({
    mutationFn: ({ r, decision, note }: { r: Feedback; decision: Decision; note: string }) =>
      gigssyWebApi.moderateRating(r.rating_id, { decision, note }),
    onSuccess: (_, { r, decision }) => {
      setOpenId(null);
      setNotice({ tone: "teal", text: decidedText(decision, r.ratee_name) });
      void queryClient.invalidateQueries({ queryKey: KEY });
    },
    onError: (err) => setNotice({ tone: "coral", text: describeError(err) }),
  });

  function show(next: string, user?: string) {
    setOpenId(null);
    setParams({ ...(next !== "flagged" ? { tab: next } : {}), ...(user ? { user } : {}) });
  }

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <PageTitle icon={MessageSquareWarning} title="Feedback moderation">
          Ratings our filters flagged. Hide only what breaks the rules; the words are never edited.
        </PageTitle>
        <button type="button" className="btn btn-outline" onClick={() => void list.refetch()} disabled={list.isFetching}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>
      {!isAdmin && <p className="muted-line">You can read ratings. Only admins can hide or keep one.</p>}
      {notice && <Notice value={notice} onClose={() => setNotice(null)} />}

      <div className="panel">
        <ListTabs
          tabs={FEEDBACK_TABS}
          value={tab}
          count={count}
          onChange={(next) => show(next, userId)}
          userId={userId}
          onShowEveryone={() => show(tab)}
        />
        {list.isError ? (
          <p role="alert" className="panel-line">
            {describeError(list.error)}
          </p>
        ) : list.isLoading ? (
          <p className="panel-line">Loading ratings…</p>
        ) : rows.length === 0 ? (
          <p className="panel-line">{FEEDBACK_TABS.find((t) => t.value === tab)?.empty}</p>
        ) : (
          <ul className="feedback-list">
            {rows.map((r) => (
              <li key={r.rating_id}>
                <button
                  type="button"
                  className="feedback-row"
                  aria-expanded={openId === r.rating_id}
                  onClick={() => setOpenId(openId === r.rating_id ? null : r.rating_id)}
                >
                  <span className="feedback-who">
                    <strong>
                      {r.rater_name} → {r.ratee_name}
                    </strong>
                    <span className="split-row-sub">
                      {r.job_title} · {day(r.created_at)}
                    </span>
                  </span>
                  <span className="mono" role="img" aria-label={`${r.stars} of 5 stars`}>
                    {stars(r.stars)}
                  </span>
                  <span className="feedback-flags">
                    {r.flags.map((f) => (
                      <StatusBadge key={f} label={FLAGS[f].short} tone="amber" />
                    ))}
                    {r.moderation && (
                      <StatusBadge label={label(r.moderation)} tone={r.moderation === "kept" ? "teal" : "coral"} />
                    )}
                  </span>
                </button>
                {openId === r.rating_id && (
                  <Detail
                    r={r}
                    canDecide={isAdmin}
                    busy={decide.isPending}
                    onDecide={(decision, note) => decide.mutate({ r, decision, note })}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
        <LoadMore query={list}>{`Showing the newest ${rows.length}`}</LoadMore>
      </div>
      <p className="muted-line">
        The filters know phone numbers, links, a short list of swear words (English, and Hindi or Kannada in English letters), and low
        ratings soon after a report. They miss things: look through All ratings now and then.
      </p>
    </div>
  );
}

function Detail({
  r,
  canDecide,
  busy,
  onDecide,
}: {
  r: Feedback;
  canDecide: boolean;
  busy: boolean;
  onDecide: (decision: Decision, note: string) => void;
}) {
  const [decision, setDecision] = useState<Decision | "">("");
  const [note, setNote] = useState("");
  const ready = decision !== "" && decision !== r.moderation && noteValid(note) && !busy;
  return (
    <div className="feedback-detail">
      {r.comment ? <blockquote>“{r.comment}”</blockquote> : <p className="muted-line">Stars only, no comment.</p>}
      {r.flags.map((f) => (
        <p key={f} className="muted-line">
          {FLAGS[f].long}.
        </p>
      ))}
      {r.moderation && r.moderated_at && (
        <p className="muted-line">
          {r.moderation === "kept" ? "Kept" : "Hidden"} by {r.moderated_by_name ?? "a former admin"}, {when(r.moderated_at)}.
        </p>
      )}
      <dl className="feedback-facts">
        <div>
          <dt>{r.rater_name}&apos;s no-shows</dt>
          <dd>{r.rater_no_shows_30d} in 30 days</dd>
        </div>
        <div>
          <dt>Ratings {r.rater_name} gave</dt>
          <dd>
            {r.rater_given}, average {r.rater_given_avg}
          </dd>
        </div>
        <div>
          <dt>{r.ratee_name}&apos;s average</dt>
          <dd>{r.ratee_avg === null ? "none shown" : `${r.ratee_avg} from ${r.ratee_count}`}</dd>
        </div>
        <div>
          <dt>Gig</dt>
          <dd>
            <Link to={`/admin/jobs/${r.job_id}`}>{label(r.job_status)}</Link>
          </dd>
        </div>
      </dl>
      <p style={{ margin: 0 }}>
        <Link to={`/admin/users/${r.rater_id}`}>Open {r.rater_name}</Link> · <Link to={`/admin/users/${r.ratee_id}`}>Open {r.ratee_name}</Link>
      </p>
      {canDecide && (
        <form
          style={{ display: "grid", gap: "0.85rem", maxWidth: 560 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) onDecide(decision, note.trim());
          }}
        >
          <fieldset className="choice-cards" disabled={busy}>
            <legend>Decision</legend>
            {DECISIONS.map((d) => (
              <label key={d.value}>
                <input
                  type="radio"
                  name={`decision-${r.rating_id}`}
                  checked={decision === d.value}
                  disabled={d.value === r.moderation}
                  onChange={() => setDecision(d.value)}
                />
                <span>
                  <strong>{d.label}</strong>
                  <br />
                  {d.value === r.moderation ? "This is the decision now." : d.hint}
                </span>
              </label>
            ))}
          </fieldset>
          <label className="field-label">
            Reason, for the audit log
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} disabled={busy} />
          </label>
          <button type="submit" className="btn btn-primary" style={{ justifySelf: "start" }} disabled={!ready}>
            {busy ? "Saving…" : "Confirm"}
          </button>
        </form>
      )}
    </div>
  );
}
