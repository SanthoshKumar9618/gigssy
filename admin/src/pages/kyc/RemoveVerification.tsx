import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { gigssyWebApi } from "../../api/client";
import type { KycRejectReason } from "../../api/types";
import { HOSTED_REJECT_REASONS, REJECT_REASONS } from "./logic";

const REASONS = [
  ...REJECT_REASONS.filter((r) => r.value !== "other"),
  ...HOSTED_REJECT_REASONS.filter((r) => !REJECT_REASONS.some((x) => x.value === r.value)),
  { value: "other" as const, label: "Other" },
];

/** Undo an approval: made by mistake, fraud found later, or the person needs a new name. */
export function RemoveVerification({
  id,
  name,
  describeError,
  onRemoved,
}: {
  id: string;
  name: string;
  describeError: (err: unknown) => string;
  onRemoved: (text: string) => void;
}) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState<KycRejectReason | "">("");
  const [note, setNote] = useState("");
  const remove = useMutation({
    mutationFn: (why: KycRejectReason) => gigssyWebApi.revokeKyc(id, { reason: why, note: note.trim() }),
    onSuccess: () => onRemoved(`Verification of ${name} removed. They are told why and can verify again.`),
  });

  if (!asking) {
    return (
      <button type="button" className="btn btn-outline" aria-label={`Remove verification of ${name}`} onClick={() => setAsking(true)}>
        Remove
      </button>
    );
  }
  return (
    <form
      aria-label={`Remove verification of ${name}`}
      style={{ display: "grid", gap: "0.5rem", minWidth: 220 }}
      onSubmit={(e) => {
        e.preventDefault();
        if (reason) remove.mutate(reason);
      }}
    >
      <label className="field-label">
        Reason the user will see
        <select value={reason} onChange={(e) => setReason(e.target.value as KycRejectReason | "")}>
          <option value="">Choose</option>
          {REASONS.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </select>
      </label>
      <label className="field-label">
        Note for staff
        <textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {remove.isError && <p role="alert" style={{ margin: 0 }}>{describeError(remove.error)}</p>}
      <div style={{ display: "flex", gap: "0.5rem" }}>
        <button type="submit" className="btn btn-danger-outline" disabled={!reason || note.trim().length < 5 || remove.isPending}>
          {remove.isPending ? "Removing…" : "Remove verification"}
        </button>
        <button type="button" className="btn btn-outline" onClick={() => setAsking(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
