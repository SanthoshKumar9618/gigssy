import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiError, gigssyWebApi, storageUrl } from "../../api/client";
import type { AdminUserDetail, ProfilePart } from "../../api/types";
import { Notice, type NoticeValue } from "../../components/Notice";
import { Muted, Section } from "../../components/Section";
import { noteValid } from "../safety/logic";
import { PLACEHOLDER_NAME, removableParts } from "./logic";

const NAMES: Record<ProfilePart, string> = { photo: "Photo", name: "Name", bio: "Text about them" };

function describeError(err: unknown): string {
  if (err instanceof ApiError) return err.status === 409 || err.status === 403 ? `${err.message}.` : `${err.code}: ${err.message}`;
  return "Can't reach the Gigssy API.";
}

/** Admins only (A7): what other people see, and taking an offensive part away without a suspension. */
export function PublicProfileSection({ user: u, myId }: { user: AdminUserDetail; myId: string }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [parts, setParts] = useState<ProfilePart[]>([]);
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState<NoticeValue | null>(null);
  const possible = removableParts(u);

  const remove = useMutation({
    mutationFn: () => gigssyWebApi.removeProfileParts(u.user_id, { parts, reason: reason.trim() }),
    onSuccess: () => {
      setOpen(false);
      setParts([]);
      setReason("");
      setNotice({ tone: "teal", text: "Removed. They are told in the app, without the reason." });
    },
    onError: (err) => setNotice({ tone: "coral", text: describeError(err) }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ["admin", "user", u.user_id] }),
  });
  const valid = parts.length > 0 && noteValid(reason) && !remove.isPending;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (valid) remove.mutate();
  }

  return (
    <Section title="What people see">
      {notice && <Notice value={notice} onClose={() => setNotice(null)} />}
      <div style={{ display: "flex", gap: "0.9rem", alignItems: "flex-start" }}>
        {u.avatar_url ? (
          <img
            src={storageUrl(u.avatar_url)}
            alt={`Profile photo of ${u.display_name}`}
            style={{ width: 88, height: 88, borderRadius: 16, objectFit: "cover", flex: "none" }}
          />
        ) : (
          <Muted>No photo</Muted>
        )}
        <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
          <strong>{u.display_name === PLACEHOLDER_NAME ? "No name yet" : u.display_name}</strong>
          <div style={{ whiteSpace: "pre-wrap" }}>{u.bio ?? <Muted>No text about them</Muted>}</div>
        </div>
      </div>
      {possible.length > 0 && u.user_id !== myId && !open && (
        <div>
          <button type="button" className="btn btn-outline" onClick={() => setOpen(true)}>
            Remove…
          </button>
        </div>
      )}
      {open && (
        <form onSubmit={submit} aria-label="Remove from the profile" style={{ display: "grid", gap: "0.6rem" }}>
          <Muted>
            For something offensive. This can&apos;t be undone. The account goes on; without a name or photo the app asks for a new one.
          </Muted>
          {possible.map((p) => (
            <label key={p} style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
              <input
                type="checkbox"
                checked={parts.includes(p)}
                onChange={(e) => setParts(e.target.checked ? [...parts, p] : parts.filter((x) => x !== p))}
              />
              {NAMES[p]}
            </label>
          ))}
          {u.kyc_status === "verified" && <Muted>The name was checked with an ID, so it stays.</Muted>}
          <label className="field-label">
            Why? (audit log, they don&apos;t see it)
            <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
          </label>
          <div style={{ display: "flex", gap: "0.5rem" }}>
            <button type="submit" className="btn btn-coral" disabled={!valid}>
              {remove.isPending ? "Removing…" : "Remove and tell them"}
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
