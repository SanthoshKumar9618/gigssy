import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { ApiError, gigssyWebApi } from "../../api/client";
import type { ContactChange } from "../../api/types";
import type { NoticeValue } from "../../components/Notice";
import { StatusBadge } from "../../components/StatusBadge";
import { noteValid } from "../safety/logic";
import { when } from "./logic";

const WHAT: Record<ContactChange["kind"], string> = {
  phone: "New mobile number",
  email: "New email address",
  phone_removed: "Mobile number removed",
};
const TONE = { requested: "amber", applied: "teal", rejected: "ink" } as const;
const STATUS = { requested: "waiting", applied: "done", rejected: "rejected" } as const;

export function contactError(err: unknown): string {
  if (err instanceof ApiError) return err.status === 409 || err.status === 403 ? `${err.message}.` : `${err.code}: ${err.message}`;
  return "Can't reach the Gigssy API.";
}

function who(c: ContactChange): string {
  if (c.source === "self") return `changed in the app ${when(c.decided_at)}`;
  if (c.source === "proved") return `${when(c.decided_at)}: another person proved with a code that the number is theirs`;
  const asked = `asked ${when(c.requested_at)} by ${c.requested_by_name}`;
  return c.decided_at ? `${asked} · ${STATUS[c.status]} ${when(c.decided_at)} by ${c.decided_by_name}: ${c.decision_note}` : asked;
}

/** One change of a phone or email (A4). Two admins: the one who asked can only withdraw it. */
export function ContactChangeRow({
  change: c,
  myId,
  onDone,
}: {
  change: ContactChange;
  myId: string | null;
  onDone: (n: NoticeValue) => void;
}) {
  const [note, setNote] = useState("");
  const [open, setOpen] = useState(false);
  const mine = c.requested_by === myId;
  const decide = useMutation({
    mutationFn: (approve: boolean) => gigssyWebApi.decideContactChange(c.change_id, approve, note.trim()),
    onSuccess: (_, approve) =>
      onDone({
        tone: "teal",
        text: !approve
          ? "Not changed."
          : c.kind === "email"
            ? "Changed, and signed out everywhere. They can now use “Forgot password” with the new email, then add their number in the app."
            : "Number removed. They sign in with their email from now on.",
      }),
    onError: (err) => onDone({ tone: "coral", text: contactError(err) }),
  });

  function submit(e: FormEvent) {
    e.preventDefault(); // Enter in the note never decides
  }

  return (
    <>
      <div>
        <strong>{WHAT[c.kind]}</strong> <StatusBadge label={STATUS[c.status]} tone={TONE[c.status]} />
      </div>
      <div className="mono">
        {c.old ?? "none"} → {c.new ?? "none"}
      </div>
      {c.reason && <div>{c.reason}</div>}
      <small>{who(c)}</small>
      {c.status === "requested" && c.user_id !== myId && !open && (
        <div>
          <button type="button" className="btn btn-outline" onClick={() => setOpen(true)}>
            {mine ? "Withdraw…" : "Decide…"}
          </button>
          {mine && <small> A different admin has to approve it.</small>}
        </div>
      )}
      {open && c.status === "requested" && (
        <form onSubmit={submit} aria-label={`Decide: ${WHAT[c.kind]}`} style={{ display: "grid", gap: "0.5rem" }}>
          {!mine && c.kind === "email" && (
            <small>
              Approve only if you compared the person with the approved ID yourself. The old number and password are taken off, and every phone is signed out.
            </small>
          )}
          <label className="field-label">
            What did you check? (audit log)
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
          </label>
          <div style={{ display: "flex", gap: "0.5rem" }}>
            {!mine && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={!noteValid(note) || decide.isPending}
                onClick={() => decide.mutate(true)}
              >
                Approve
              </button>
            )}
            <button
              type="button"
              className="btn btn-danger-outline"
              disabled={!noteValid(note) || decide.isPending}
              onClick={() => decide.mutate(false)}
            >
              {mine ? "Withdraw" : "Reject"}
            </button>
            <button type="button" className="btn btn-outline" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </>
  );
}
