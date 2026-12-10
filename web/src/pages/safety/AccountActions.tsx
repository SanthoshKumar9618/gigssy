import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiError, gigssyWebApi } from "../../api/client";
import { Notice, type NoticeValue } from "../../components/Notice";
import { daysValid, noteValid } from "./logic";

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 403) return "Only admins can suspend or reinstate.";
    return err.status === 409 ? `${err.message}. The page was refreshed.` : `${err.code}: ${err.message}`;
  }
  return "Can't reach the Gigssy API.";
}

/** Admins only: suspend an account, or lift every active suspension (automatic hides too). */
export function AccountActions({ userId, suspended }: { userId: string; suspended: boolean }) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState("");
  const [days, setDays] = useState("");
  const [notice, setNotice] = useState<NoticeValue | null>(null);

  const act = useMutation({
    mutationFn: async () => {
      if (suspended) {
        await gigssyWebApi.unsuspendUser(userId, note.trim());
        return "Reinstated";
      }
      await gigssyWebApi.suspendUser(userId, { reason: note.trim(), duration_days: days ? Number(days) : undefined });
      return "Suspended";
    },
    onSuccess: (done) => {
      setNotice({
        tone: "teal",
        text: `${done}. The status at the top follows once the worker has run; refresh to see it.`,
      });
      setNote("");
      setDays("");
    },
    onError: (err) => setNotice({ tone: "coral", text: describeError(err) }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "user", userId] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "reports"] });
    },
  });

  const valid = noteValid(note) && (suspended || daysValid(days));

  function submit(e: FormEvent) {
    e.preventDefault();
    if (valid) act.mutate();
  }

  return (
    <form
      onSubmit={submit}
      aria-label={suspended ? "Reinstate account" : "Suspend account"}
      style={{ display: "grid", gap: "0.6rem" }}
    >
      {notice && <Notice value={notice} onClose={() => setNotice(null)} />}
      <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", alignItems: "flex-end" }}>
        <label style={{ display: "grid", gap: "0.3rem", flex: "1 1 280px" }}>
          {suspended ? "Why reinstate? (audit log)" : "Why suspend? (audit log)"}
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} style={{ padding: "0.5rem" }} />
        </label>
        {!suspended && (
          <label style={{ display: "grid", gap: "0.3rem" }}>
            Days (1-365, empty = until lifted)
            <input
              value={days}
              onChange={(e) => setDays(e.target.value.trim())}
              inputMode="numeric"
              aria-invalid={!daysValid(days)}
              style={{ padding: "0.5rem" }}
            />
          </label>
        )}
        <button type="submit" className={suspended ? "btn btn-teal" : "btn btn-coral"} disabled={!valid || act.isPending}>
          {act.isPending ? "Saving…" : suspended ? "Reinstate account" : "Suspend account"}
        </button>
      </div>
    </form>
  );
}
