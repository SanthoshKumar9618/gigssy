import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, gigssyWebApi } from "../../api/client";
import type { LegalHold } from "../../api/types";
import { Notice, type NoticeValue } from "../../components/Notice";
import { Muted, Section } from "../../components/Section";
import { StatusBadge } from "../../components/StatusBadge";
import { noteValid } from "../safety/logic";
import { when } from "./logic";

export const MAX_HOLD_DAYS = 180; // the server's limit

function describeError(err: unknown): string {
  if (err instanceof ApiError) return err.status === 409 || err.status === 403 ? `${err.message}.` : `${err.code}: ${err.message}`;
  return "Can't reach the Gigssy API.";
}

/** Admins only (A3): keep this account's data although the person deletes the account. */
export function HoldSection({ userId, myId, erased }: { userId: string; myId: string; erased: boolean }) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [days, setDays] = useState("30");
  const [notice, setNotice] = useState<NoticeValue | null>(null);
  const key = ["admin", "user", userId, "holds"];
  const holds = useQuery({ queryKey: key, queryFn: () => gigssyWebApi.getHolds(userId) });

  const place = useMutation({
    mutationFn: () => gigssyWebApi.placeHold(userId, { reason: reason.trim(), days: Number(days) }),
    onSuccess: () => {
      setReason("");
      setNotice({ tone: "teal", text: "Held. This account won't be erased until the hold ends." });
    },
    onError: (err) => setNotice({ tone: "coral", text: describeError(err) }),
    onSettled: refresh,
  });

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: key });
    void queryClient.invalidateQueries({ queryKey: ["admin", "deletions"] });
  }

  const daysOk = /^\d{1,3}$/.test(days) && Number(days) >= 1 && Number(days) <= MAX_HOLD_DAYS;
  const valid = reason.trim().length >= 10 && daysOk;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (valid && !place.isPending) place.mutate();
  }

  return (
    <Section title="Keep from being erased">
      {notice && <Notice value={notice} onClose={() => setNotice(null)} />}
      {holds.isError ? (
        <p role="alert" style={{ margin: 0 }}>{describeError(holds.error)}</p>
      ) : !holds.data ? (
        <Muted>Loading…</Muted>
      ) : (
        <>
          {holds.data.evidence && (
            <Muted>
              Kept for now because {holds.data.evidence === "report" ? "a serious report" : "a case"} about them is open. This ends
              when it is decided.
            </Muted>
          )}
          {holds.data.holds.length > 0 && (
            <ul className="trail">
              {holds.data.holds.map((h) => (
                <HoldRow
                  key={h.hold_id}
                  hold={h}
                  mine={h.placed_by === myId}
                  onDone={(n) => {
                    setNotice(n);
                    refresh();
                  }}
                />
              ))}
            </ul>
          )}
          {!erased && userId !== myId && (
            <form onSubmit={submit} aria-label="Place a hold" style={{ display: "grid", gap: "0.6rem" }}>
              <Muted>
                If they delete their account, everything is erased after 7 days. A hold stops that, for example for a police request.
                They aren't told. Another admin can release it.
              </Muted>
              <label className="field-label">
                Why? (at least 10 characters, staff only)
                <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
              </label>
              <label className="field-label" style={{ maxWidth: 200 }}>
                Days (1-{MAX_HOLD_DAYS})
                <input value={days} onChange={(e) => setDays(e.target.value.trim())} inputMode="numeric" aria-invalid={!daysOk} />
              </label>
              <div>
                <button type="submit" className="btn btn-outline" disabled={!valid || place.isPending}>
                  {place.isPending ? "Saving…" : "Place hold"}
                </button>
              </div>
            </form>
          )}
        </>
      )}
    </Section>
  );
}

function HoldRow({ hold: h, mine, onDone }: { hold: LegalHold; mine: boolean; onDone: (n: NoticeValue) => void }) {
  const [note, setNote] = useState<string | null>(null); // null = the form is closed
  const release = useMutation({
    mutationFn: () => gigssyWebApi.releaseHold(h.hold_id, (note ?? "").trim()),
    onSuccess: () => onDone({ tone: "teal", text: "Hold released. A deletion that was waiting starts within the hour." }),
    onError: (err) => onDone({ tone: "coral", text: describeError(err) }),
  });

  return (
    <li>
      {h.active ? (
        <StatusBadge label={`held until ${when(h.until)}`} tone="amber" />
      ) : (
        <strong>{h.released_at ? `Released ${when(h.released_at)}` : `Ended ${when(h.until)}`}</strong>
      )}
      <div>{h.reason}</div>
      <small>
        placed {when(h.placed_at)} by {h.placed_by_name}
        {h.released_at && ` · released by ${h.released_by_name}: ${h.release_note}`}
        {h.active && mine && " · only another admin can release it"}
      </small>
      {h.active && !mine && note === null && (
        <div>
          <button type="button" className="btn btn-outline" onClick={() => setNote("")}>
            Release…
          </button>
        </div>
      )}
      {h.active && !mine && note !== null && (
        <form
          aria-label="Release the hold"
          style={{ display: "grid", gap: "0.5rem" }}
          onSubmit={(e) => {
            e.preventDefault();
            if (noteValid(note) && !release.isPending) release.mutate();
          }}
        >
          <label className="field-label">
            Why release it? (audit log)
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
          </label>
          <div style={{ display: "flex", gap: "0.5rem" }}>
            <button type="submit" className="btn btn-coral" disabled={!noteValid(note) || release.isPending}>
              {release.isPending ? "Saving…" : "Release hold"}
            </button>
            <button type="button" className="btn btn-outline" onClick={() => setNote(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </li>
  );
}
