import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ApiError, gigssyWebApi } from "../../api/client";
import type { ReportChatMessage, SafetyReportItem } from "../../api/types";
import { when } from "../users/logic";

function describeError(err: unknown): string {
  if (err instanceof ApiError) return `${err.message}.`;
  return "Can't reach the Gigssy API.";
}

/** Admins only (A3): the chat of the reported gig, between these two people. The server logs every
 * read, so it is asked for on a click only and never again by itself. */
export function ReportChat({ report: r }: { report: SafetyReportItem }) {
  const [open, setOpen] = useState(false);
  const chat = useQuery({
    queryKey: ["admin", "report-chat", r.report_id],
    queryFn: () => gigssyWebApi.getReportChat(r.report_id),
    enabled: open,
    staleTime: Infinity,
    gcTime: 0, // private words don't stay in the browser after the report is closed
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  if (!open) {
    return (
      <div>
        <button type="button" className="btn btn-outline" onClick={() => setOpen(true)}>
          Read their chat
        </button>{" "}
        <small>Private messages about this gig. Your name goes in the audit log.</small>
      </div>
    );
  }

  const name = (m: ReportChatMessage) =>
    m.sender === "reported"
      ? (r.reported_name ?? "Reported person")
      : { reporter: "Reporter", system: "Gigssy (automatic)", deleted: "Deleted account" }[m.sender];

  return (
    <div className="split-quote" role="group" aria-label="Chat about this gig">
      <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem" }}>
        <strong>Chat about this gig</strong>
        <button type="button" className="btn btn-outline" onClick={() => setOpen(false)}>
          Close
        </button>
      </div>
      {chat.isError ? (
        <span role="alert">{describeError(chat.error)}</span>
      ) : !chat.data ? (
        <span>Loading…</span>
      ) : chat.data.messages.length === 0 ? (
        <span>These two have no messages on this gig.</span>
      ) : (
        <div style={{ display: "grid", gap: "0.6rem", maxHeight: 360, overflowY: "auto" }} tabIndex={0}>
          {chat.data.older_left_out && <small>Only the newest 500 messages.</small>}
          {chat.data.messages.map((m) => (
            <div key={m.message_id}>
              <small>
                <strong>{name(m)}</strong> · {when(m.created_at)}
              </small>
              <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{m.body}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
