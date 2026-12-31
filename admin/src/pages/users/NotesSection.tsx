import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { gigssyWebApi } from "../../api/client";
import { Muted, Section } from "../../components/Section";
import { describeError } from "../messages/logic";
import { when } from "./logic";

/** All staff (A10): what the next colleague should know. The person never sees it. */
export function NotesSection({ userId, erased }: { userId: string; erased: boolean }) {
  const queryClient = useQueryClient();
  const [text, setText] = useState("");
  const key = ["admin", "user", userId, "notes"];
  const notes = useQuery({ queryKey: key, queryFn: () => gigssyWebApi.listNotes(userId) });
  const add = useMutation({
    mutationFn: () => gigssyWebApi.addNote(userId, text.trim()),
    onSuccess: () => setText(""),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: key }),
  });
  const valid = text.trim().length >= 3 && !add.isPending;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (valid) add.mutate();
  }

  return (
    <Section title="Staff notes" aside="they never see this">
      {notes.isError ? (
        <p role="alert" style={{ margin: 0 }}>{describeError(notes.error)}</p>
      ) : !notes.data ? (
        <Muted>Loading…</Muted>
      ) : notes.data.length === 0 ? (
        <Muted>No notes yet.</Muted>
      ) : (
        <ul className="trail">
          {notes.data.map((n) => (
            <li key={n.note_id}>
              <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{n.body}</div>
              <small>
                {n.author_name} · {when(n.created_at)}
              </small>
            </li>
          ))}
        </ul>
      )}
      {!erased && (
        <form onSubmit={submit} aria-label="Add a note" style={{ display: "grid", gap: "0.6rem" }}>
          <label className="field-label">
            New note (can&apos;t be changed later)
            <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} />
          </label>
          {add.isError && <p role="alert" style={{ margin: 0 }}>{describeError(add.error)}</p>}
          <div>
            <button type="submit" className="btn btn-outline" disabled={!valid}>
              {add.isPending ? "Saving…" : "Add note"}
            </button>
          </div>
        </form>
      )}
    </Section>
  );
}
