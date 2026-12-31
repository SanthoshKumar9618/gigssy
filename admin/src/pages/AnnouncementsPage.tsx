import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Megaphone, RefreshCw } from "lucide-react";
import { gigssyWebApi } from "../api/client";
import type { Announcement } from "../api/types";
import { usePagedList } from "../api/usePagedList";
import { useAuth } from "../auth/AuthContext";
import { LoadMore } from "../components/LoadMore";
import { Notice, type NoticeValue } from "../components/Notice";
import { PageTitle } from "../components/PageTitle";
import { Muted, Section } from "../components/Section";
import { StatusBadge } from "../components/StatusBadge";
import { audienceText, BODY_MAX, describeError, PER_DAY, STATUS, textValid, TITLE_MAX } from "./messages/logic";
import { when } from "./users/logic";

const KEY = ["admin", "announcements"];

/** A9: one admin writes to a city or role, another approves, the worker sends it. */
export function AnnouncementsPage() {
  const { state } = useAuth();
  const me = state.status === "authenticated" ? state.me : null;
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<NoticeValue | null>(null);
  const { query, rows } = usePagedList({
    queryKey: KEY,
    pageSize: 50,
    load: (limit, offset) => gigssyWebApi.listAnnouncements({ limit, offset }),
    rowsOf: (page) => page,
    rowId: (a) => a.announcement_id,
  });
  function done(n: NoticeValue) {
    setNotice(n);
    void queryClient.invalidateQueries({ queryKey: KEY });
    void queryClient.invalidateQueries({ queryKey: ["admin-kpis"] });
  }

  if (me && !me.roles.includes("admin")) return <p role="alert">Only admins can write to people.</p>;

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <PageTitle icon={Megaphone} title="Announcements">
          For an outage, a new city or a changed rule. It lands in the inbox of everyone it is for. Another admin approves it, at most{" "}
          {PER_DAY} a day. To write to one person, open their page.
        </PageTitle>
        <button type="button" className="btn btn-outline" onClick={() => void query.refetch()} disabled={query.isFetching}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>
      {notice && <Notice value={notice} onClose={() => setNotice(null)} />}
      <NewAnnouncement onDone={done} />
      <Section title="Written so far" aside="newest first">
        {query.isError ? (
          <p role="alert" style={{ margin: 0 }}>{describeError(query.error)}</p>
        ) : query.isLoading ? (
          <Muted>Loading…</Muted>
        ) : rows.length === 0 ? (
          <Muted>No announcements yet.</Muted>
        ) : (
          <ul className="trail">
            {rows.map((a) => (
              <Row key={a.announcement_id} a={a} myId={me?.user_id ?? ""} onDone={done} />
            ))}
          </ul>
        )}
        <LoadMore query={query}>{`Showing the newest ${rows.length}`}</LoadMore>
      </Section>
    </div>
  );
}

function NewAnnouncement({ onDone }: { onDone: (n: NoticeValue) => void }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [city, setCity] = useState("");
  const [role, setRole] = useState("");
  const [push, setPush] = useState(false);
  const meta = useQuery({ queryKey: ["meta"], queryFn: gigssyWebApi.getMeta, staleTime: 300_000 });
  const audience = useQuery({
    queryKey: [...KEY, "audience", city, role],
    queryFn: () => gigssyWebApi.getAudience({ city, role }),
  });
  const ask = useMutation({
    mutationFn: () =>
      gigssyWebApi.askAnnouncement({ title: title.trim(), body: body.trim(), city_code: city || null, role: role || null, push }),
    onSuccess: () => {
      setTitle("");
      setBody("");
      onDone({ tone: "teal", text: "Saved. Nothing is sent until another admin approves it below." });
    },
    onError: (err) => onDone({ tone: "coral", text: describeError(err) }),
  });
  const valid = textValid(title, body) && !ask.isPending;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (valid) ask.mutate();
  }

  return (
    <Section title="New announcement">
      <form onSubmit={submit} aria-label="New announcement" style={{ display: "grid", gap: "0.75rem" }}>
        <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap" }}>
          <label className="field-label" style={{ flex: "1 1 200px" }}>
            City
            <select value={city} onChange={(e) => setCity(e.target.value)}>
              <option value="">Every city</option>
              {meta.data?.cities.filter((c) => c.is_live).map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field-label" style={{ flex: "1 1 200px" }}>
            For
            <select value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="">Workers and clients</option>
              <option value="freelancer">Workers</option>
              <option value="client">Clients</option>
            </select>
          </label>
        </div>
        <label className="field-label">
          Title
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={TITLE_MAX} />
        </label>
        <label className="field-label">
          Message
          <textarea rows={4} value={body} onChange={(e) => setBody(e.target.value)} maxLength={BODY_MAX} />
        </label>
        <label style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
          <input type="checkbox" checked={push} onChange={(e) => setPush(e.target.checked)} />
          Also buzz their phones (not in their quiet hours)
        </label>
        {(title.trim() || body.trim()) && (
          <div aria-label="Preview" className="card" style={{ maxWidth: 380, overflowWrap: "anywhere" }}>
            <Muted>How it looks in their inbox</Muted>
            <strong>{title.trim() || "Title"}</strong>
            <div style={{ whiteSpace: "pre-wrap", fontSize: "0.875rem" }}>{body.trim() || "Message"}</div>
          </div>
        )}
        <div style={{ display: "flex", gap: "0.75rem", alignItems: "center", flexWrap: "wrap" }}>
          <button type="submit" className="btn btn-primary" disabled={!valid}>
            {ask.isPending ? "Saving…" : "Ask another admin to approve"}
          </button>
          <Muted>
            {audience.isError
              ? "Can't count the people now."
              : audience.data
                ? `Goes to ${audience.data.people} ${audience.data.people === 1 ? "person" : "people"}.`
                : "Counting…"}
          </Muted>
        </div>
      </form>
    </Section>
  );
}

function Row({ a, myId, onDone }: { a: Announcement; myId: string; onDone: (n: NoticeValue) => void }) {
  const act = useMutation({
    mutationFn: async (what: "approve" | "reject" | "stop") => {
      if (what === "stop") await gigssyWebApi.stopAnnouncement(a.announcement_id);
      else await gigssyWebApi.decideAnnouncement(a.announcement_id, what === "approve");
      return { approve: "Approved. The worker starts sending within a minute.", reject: "Rejected.", stop: "Stopped. Nobody else gets it." }[what];
    },
    onSuccess: (text) => onDone({ tone: "teal", text }),
    onError: (err) => onDone({ tone: "coral", text: describeError(err) }),
  });
  const mine = a.requested_by === myId;
  const s = STATUS[a.status];

  return (
    <li>
      <div className="detail-line">
        <StatusBadge label={s.label} tone={s.tone} />
        <strong style={{ color: "var(--color-ink)" }}>{a.title}</strong>
      </div>
      <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{a.body}</div>
      <small>
        {audienceText(a.role, a.city_name ?? a.city_code)}
        {a.push && " · with a push"} · by {a.requested_by_name ?? "staff"}, {when(a.requested_at)}
        {a.decided_at && ` · decided by ${a.decided_by_name ?? "staff"}, ${when(a.decided_at)}`}
        {["sending", "sent", "stopped"].includes(a.status) && ` · ${a.people} told`}
      </small>
      {a.status === "requested" && (
        <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
          {mine ? (
            <Muted>Another admin has to approve what you wrote.</Muted>
          ) : (
            <button type="button" className="btn btn-primary" disabled={act.isPending} onClick={() => act.mutate("approve")}>
              Approve and send
            </button>
          )}
          <button type="button" className="btn btn-outline" disabled={act.isPending} onClick={() => act.mutate("reject")}>
            {mine ? "Take back" : "Reject"}
          </button>
        </div>
      )}
      {a.status === "sending" && (
        <div>
          <button type="button" className="btn btn-danger-outline" disabled={act.isPending} onClick={() => act.mutate("stop")}>
            Stop sending
          </button>
        </div>
      )}
    </li>
  );
}
