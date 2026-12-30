import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, gigssyWebApi } from "../../api/client";
import { Muted, Section } from "../../components/Section";
import { StatusBadge } from "../../components/StatusBadge";
import { when } from "../users/logic";
import { SOURCE_LABEL, grantProblem } from "./logic";

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 403) return "Only admins can give plan days.";
    return err.message || err.code;
  }
  return "Can't reach the Gigssy API.";
}

/** User detail: worker plan access, why each day was given, and (admins) give free days. */
export function UserPlanSection({ userId, isAdmin }: { userId: string; isAdmin: boolean }) {
  const queryClient = useQueryClient();
  const key = ["admin", "user", userId, "plan"];
  const plan = useQuery({ queryKey: key, queryFn: () => gigssyWebApi.getUserPlan(userId) });
  const [days, setDays] = useState("7");
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const problem = grantProblem(days, reason);
  const grant = useMutation({
    mutationFn: () => gigssyWebApi.grantPlanDays(userId, Number(days), reason.trim()),
    onSuccess: (p) => {
      queryClient.setQueryData(key, p);
      setMessage({ ok: true, text: `Gave ${days} days. Access now runs to ${when(p.access_until)}.` });
      setReason("");
      setTouched(false);
    },
    onError: (err) => setMessage({ ok: false, text: describeError(err) }),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!problem) grant.mutate();
  }

  const p = plan.data;
  return (
    <Section title="Worker plan">
      {plan.isError ? (
        <p role="alert" style={{ margin: 0 }}>
          {describeError(plan.error)}
        </p>
      ) : plan.isLoading || !p ? (
        <Muted>Loading…</Muted>
      ) : (
        <>
          <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
            <StatusBadge label={p.active ? (p.in_free_period ? "Free days" : "Paid") : "No access"} tone={p.active ? "teal" : "coral"} />
            <span>
              {p.active ? `Until ${when(p.access_until)} (${p.days_left} days left)` : `Ended ${when(p.access_until)}`}
            </span>
            <StatusBadge label={`Auto-pay: ${p.autopay_status}`} tone={p.autopay_status === "active" ? "teal" : p.autopay_status === "halted" ? "coral" : "amber"} />
            {p.autopay_next_charge_at && <span>Next charge {when(p.autopay_next_charge_at)}</span>}
          </div>
          {p.grants.length === 0 ? (
            <Muted>No plan days yet.</Muted>
          ) : (
            <div className="table-scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th>Given</th>
                    <th>Why</th>
                    <th>Days</th>
                    <th>From</th>
                    <th>To</th>
                  </tr>
                </thead>
                <tbody>
                  {p.grants.map((g, i) => (
                    <tr key={`${String(g.created_at)}-${i}`}>
                      <td>{when(String(g.created_at))}</td>
                      <td>
                        {SOURCE_LABEL[String(g.source)] ?? String(g.source)}
                        {g.note ? ` · ${String(g.note)}` : ""}
                        {g.refunded_at ? ` · Refunded ${when(String(g.refunded_at))}, unused days taken back` : ""}
                      </td>
                      <td className="mono">{String(g.days)}</td>
                      <td>{when(String(g.starts_at))}</td>
                      <td>{when(String(g.ends_at))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {isAdmin && (
            <form onSubmit={submit} aria-label="Give plan days" style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "end" }}>
              <label style={{ display: "grid", gap: "0.3rem" }}>
                Free days (1 to 90)
                <input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} style={{ padding: "0.5rem", width: "6rem" }} />
              </label>
              <label style={{ display: "grid", gap: "0.3rem", flex: 1, minWidth: "14rem" }}>
                Why? (audit log)
                <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} style={{ padding: "0.5rem" }} />
              </label>
              <button type="submit" className="btn btn-teal" disabled={grant.isPending}>
                {grant.isPending ? "Giving…" : "Give days"}
              </button>
            </form>
          )}
          {touched && problem && (
            <p role="alert" style={{ margin: 0, color: "var(--color-coral)" }}>
              {problem}
            </p>
          )}
          {message && (
            <p role={message.ok ? "status" : "alert"} style={{ margin: 0, color: message.ok ? "var(--color-teal)" : "var(--color-coral)" }}>
              {message.text}
            </p>
          )}
        </>
      )}
    </Section>
  );
}
