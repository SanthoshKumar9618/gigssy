import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { gigssyWebApi } from "../../api/client";
import { Notice, type NoticeValue } from "../../components/Notice";
import { Muted, Section } from "../../components/Section";
import { BODY_MAX, describeError, textValid, TITLE_MAX } from "../messages/logic";
import { when } from "./logic";

/** Admins only (A9): write to this one person. It lands in their inbox in the app. */
export function MessageSection({ userId, name }: { userId: string; name: string }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [notice, setNotice] = useState<NoticeValue | null>(null);
  const key = ["admin", "user", userId, "messages"];
  const sent = useQuery({ queryKey: key, queryFn: () => gigssyWebApi.listMessagesTo(userId) });

  const send = useMutation({
    mutationFn: () => gigssyWebApi.writeTo(userId, { title: title.trim(), body: body.trim() }),
    onSuccess: () => {
      setOpen(false);
      setTitle("");
      setBody("");
      setNotice({ tone: "teal", text: `Sent to ${name}.` });
    },
    onError: (err) => setNotice({ tone: "coral", text: describeError(err) }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: key }),
  });
  const valid = textValid(title, body) && !send.isPending;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (valid) send.mutate();
  }

  return (
    <Section title="Messages from Gigssy">
      {notice && <Notice value={notice} onClose={() => setNotice(null)} />}
      {sent.isError ? (
        <p role="alert" style={{ margin: 0 }}>{describeError(sent.error)}</p>
      ) : !sent.data ? (
        <Muted>Loading…</Muted>
      ) : sent.data.length === 0 ? (
        <Muted>None yet.</Muted>
      ) : (
        <ul className="trail">
          {sent.data.map((m) => (
            <li key={m.message_id}>
              <strong>{m.title}</strong>
              <div style={{ whiteSpace: "pre-wrap" }}>{m.body}</div>
              <small>
                {when(m.created_at)} · {m.read_at ? `read ${when(m.read_at)}` : "not read yet"}
              </small>
            </li>
          ))}
        </ul>
      )}
      {!open ? (
        <div>
          <button type="button" className="btn btn-outline" onClick={() => setOpen(true)}>
            Write to them…
          </button>
        </div>
      ) : (
        <form onSubmit={submit} aria-label="Write to this person" style={{ display: "grid", gap: "0.6rem" }}>
          <Muted>They can&apos;t answer here, so say what to do next. For a question about a gig, use its case in Disputes.</Muted>
          <label className="field-label">
            Title
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={TITLE_MAX} />
          </label>
          <label className="field-label">
            Message
            <textarea rows={4} value={body} onChange={(e) => setBody(e.target.value)} maxLength={BODY_MAX} />
          </label>
          <div style={{ display: "flex", gap: "0.5rem" }}>
            <button type="submit" className="btn btn-primary" disabled={!valid}>
              {send.isPending ? "Sending…" : "Send"}
            </button>
            <button type="button" className="btn btn-outline" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </Section>
  );
}
