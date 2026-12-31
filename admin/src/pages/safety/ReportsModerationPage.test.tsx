// @vitest-environment jsdom
/** Safety reports, list + detail: who can decide, which report is decided, and what comes next. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SafetyReportItem } from "../../api/types";
import { ReportsModerationPage } from "../ReportsModerationPage";

const api = vi.hoisted(() => ({
  roles: ["admin"],
  rows: [] as unknown[],
  asked: [] as Array<{ status: string; userId?: string }>,
  resolved: [] as Array<{ id: string; body: unknown }>,
  chats: [] as string[],
}));
vi.mock("../../auth/AuthContext", () => ({
  useAuth: () => ({ state: { status: "authenticated", me: { roles: api.roles } } }),
}));
vi.mock("../../api/client", () => ({
  ApiError: class extends Error {},
  gigssyWebApi: {
    getReports: async (q: { status: string; userId?: string }) => {
      api.asked.push({ status: q.status, userId: q.userId });
      return (api.rows as SafetyReportItem[]).filter((r) => r.status === q.status);
    },
    getReportChat: async (id: string) => {
      api.chats.push(id);
      return {
        older_left_out: false,
        messages: [
          { message_id: "m1", sender: "reported", body: "Pay me first or else", created_at: "2026-12-16T04:00:00Z" },
          { message_id: "m2", sender: "reporter", body: "Please stop", created_at: "2026-12-16T04:01:00Z" },
        ],
      };
    },
    resolveReport: async (id: string, body: unknown) => {
      api.resolved.push({ id, body });
      api.rows = (api.rows as SafetyReportItem[]).filter((r) => r.report_id !== id);
      return { user_suspended: false };
    },
  },
}));

const report = (n: number, more: Partial<SafetyReportItem> = {}): SafetyReportItem => ({
  report_id: `report-${n}`,
  reporter_id: `reporter-${n}`,
  reported_user_id: `user-${n}-long-id`,
  reported_name: `Person ${n}`,
  job_id: `job-${n}`,
  reason: "no_payment",
  details: `Details ${n}`,
  status: "open",
  created_at: "2026-12-17T04:00:00Z",
  reporters_24h: 1,
  resolved_at: null,
  open_reports: 1,
  suspended_by: null,
  ...more,
});

beforeEach(() => {
  api.roles = ["admin"];
  api.rows = [report(1, { open_reports: 2 }), report(2), report(3)];
  api.asked = [];
  api.resolved = [];
  api.chats = [];
});
afterEach(cleanup);

const heading = (name: string) => screen.findByRole("heading", { name });
const note = () => screen.getByLabelText(/Note for the audit log/);

function show(url = "/admin/reports") {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <ReportsModerationPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return client;
}

describe("the chat behind a report", () => {
  it("is asked for only on a click, once, and closes with the report", async () => {
    show();
    await heading("Person 1");
    expect(api.chats).toEqual([]); // every read is in the audit log
    fireEvent.click(screen.getByRole("button", { name: "Read their chat" }));
    const chat = within(await screen.findByRole("group", { name: "Chat about this gig" }));
    expect(await chat.findByText("Pay me first or else")).toBeTruthy();
    expect(chat.getByText("Person 1")).toBeTruthy();
    window.dispatchEvent(new Event("focus"));
    fireEvent.click(screen.getByRole("button", { name: /Person 2/ }));
    await heading("Person 2");
    expect(screen.queryByText("Pay me first or else")).toBeNull();
    expect(api.chats).toEqual(["report-1"]);
  });

  it("isn't offered to a reviewer, or without a gig", async () => {
    api.roles = ["reviewer"];
    show();
    await heading("Person 1");
    expect(screen.queryByRole("button", { name: "Read their chat" })).toBeNull();
    cleanup();
    api.roles = ["admin"];
    api.rows = [report(4, { job_id: null })];
    show();
    await heading("Person 4");
    expect(screen.queryByRole("button", { name: "Read their chat" })).toBeNull();
  });

  it("says that a serious report keeps the account, and others don't", async () => {
    api.rows = [report(1, { reason: "harassment" }), report(2)];
    show();
    await heading("Person 1");
    expect(screen.getByRole("link", { name: "their page" }).getAttribute("href")).toBe("/admin/users/user-1-long-id");
    fireEvent.click(screen.getByRole("button", { name: /Person 2/ }));
    await heading("Person 2");
    expect(screen.queryByRole("link", { name: "their page" })).toBeNull();
  });
});

describe("Safety reports", () => {
  it("shows the oldest report with everything needed to decide it", async () => {
    show();
    await heading("Person 1");
    const pane = within(screen.getByRole("region", { name: "Report" }));
    expect(pane.getByText("“Details 1”")).toBeTruthy();
    const href = (name: string) => pane.getByRole("link", { name }).getAttribute("href");
    expect(href("Open user →")).toBe("/admin/users/user-1-long-id");
    expect(href("Gig")).toBe("/admin/jobs/job-1");
    expect(href("Reporter")).toBe("/admin/users/reporter-1");
    expect(href("2 open reports")).toBe("/admin/reports?user=user-1-long-id");
  });

  it("decides the shown report, then moves to the next with an empty form", async () => {
    show();
    await heading("Person 1");
    const confirm = () => screen.getByRole("button", { name: /Confirm/ }) as HTMLButtonElement;
    expect(confirm().disabled).toBe(true); // the note is required
    fireEvent.click(screen.getByLabelText(/Suspend/));
    fireEvent.change(screen.getByLabelText(/Days/), { target: { value: "7" } });
    fireEvent.change(note(), { target: { value: "  took the money  " } });
    fireEvent.click(confirm());
    await heading("Person 2");
    expect(api.resolved).toEqual([
      { id: "report-1", body: { action: "suspend", note: "took the money", duration_days: 7 } },
    ]);
    expect(screen.getByRole("status").textContent).toContain("Account suspended.");
    expect((note() as HTMLTextAreaElement).value).toBe("");
    expect(confirm().textContent).toBe("Confirm: Dismiss");
  });

  it("Skip goes round the list without deciding", async () => {
    show();
    await heading("Person 1");
    for (const next of ["Person 2", "Person 3", "Person 1"]) {
      fireEvent.click(screen.getByRole("button", { name: "Skip" }));
      await heading(next);
    }
    expect(api.resolved).toEqual([]);
  });

  it("a refresh can't swap the person under a half-written note", async () => {
    const client = show();
    await heading("Person 1");
    fireEvent.focus(note());
    fireEvent.change(note(), { target: { value: "half written" } });
    api.rows = [report(2), report(3)]; // another admin decided report 1
    await client.refetchQueries({ queryKey: ["admin", "reports"] });
    await waitFor(() =>
      expect(within(screen.getByRole("region", { name: "Reports" })).getAllByRole("button")).toHaveLength(2)
    );
    await heading("Person 1");
    expect((note() as HTMLTextAreaElement).value).toBe("half written");
  });

  it("reviewers read but can't decide", async () => {
    api.roles = ["reviewer"];
    show();
    await heading("Person 1");
    expect(screen.getByText(/Only admins can decide them/)).toBeTruthy();
    expect(screen.queryByRole("form", { name: "Resolve report" })).toBeNull();
  });

  it("decided tabs show the date and no form; the address keeps the person", async () => {
    api.rows.push(report(9, { status: "dismissed", resolved_at: "2026-12-17T05:00:00Z", reported_name: null }));
    show("/admin/reports?user=user-9-long-id");
    await heading("Person 1");
    fireEvent.click(screen.getByRole("button", { name: "Dismissed" }));
    await heading("Hidden user");
    expect(api.asked[api.asked.length - 1]).toEqual({ status: "dismissed", userId: "user-9-long-id" });
    expect(screen.getByText(/· decided/)).toBeTruthy();
    expect(screen.queryByRole("form", { name: "Resolve report" })).toBeNull();
  });
});
