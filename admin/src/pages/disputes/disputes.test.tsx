// @vitest-environment jsdom
/** Disputes: who can answer, what is sent, and where the decision is carried out. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminJobDetail, StaffDispute, StaffDisputeDetail } from "../../api/types";
import { DisputesPage } from "../DisputesPage";
import { answerValid, nextStep, parseAbout, whatHappened } from "./logic";

const api = vi.hoisted(() => ({ roles: ["admin"], asked: [] as unknown[], jobs: 0, rows: [] as unknown[], sent: [] as unknown[], fail: null as unknown }));
const FakeError = vi.hoisted(
  () =>
    class extends Error {
      status = 409;
      code = "CONFLICT";
    }
);
vi.mock("../../auth/AuthContext", () => ({
  useAuth: () => ({ state: { status: "authenticated", me: { user_id: "admin-1", roles: api.roles } } }),
}));
vi.mock("../../api/client", () => {
  const rows = () => api.rows as StaffDisputeDetail[];
  const change = (id: string, more: object) => {
    api.rows = rows().map((d) => (d.dispute_id === id ? { ...d, ...more } : d));
    return rows().find((d) => d.dispute_id === id);
  };
  const send = async (id: string, what: string, body: unknown, more: object) => {
    if (api.fail) throw api.fail;
    api.sent.push([what, id, body]);
    return change(id, more);
  };
  return {
    ApiError: FakeError,
    gigssyWebApi: {
      getDisputes: async (q: { status: string; about?: string }) => {
        api.asked.push(q.about);
        return rows().filter((d) => d.status === q.status && (!q.about || (q.about === "gig") === (d.job_id !== null)));
      },
      getUserSuspensions: async () => [
        { id: "s-1", reason: "report fraud: took cash", source: "staff", starts_at: "2026-12-09T05:00:00Z", ends_at: null, lifted_at: null },
        { id: "s-0", reason: "an old one", source: "staff", starts_at: "2026-11-01T05:00:00Z", ends_at: null, lifted_at: "2026-11-02T05:00:00Z" },
      ],
      getDispute: async (id: string) => rows().find((d) => d.dispute_id === id),
      getAdminJob: async () => {
        api.jobs += 1;
        return { history: [], applicants: [] };
      },
      assignDispute: (id: string) => send(id, "assign", null, { assigned_to: "admin-1" }),
      replyDispute: (id: string, m: string) => send(id, "reply", m, { status: "waiting", waiting_since: null }),
      resolveDispute: (id: string, b: { outcome: string }) => send(id, "resolve", b, { status: "resolved", waiting_since: null, ...b }),
    },
  };
});

const dispute = (n: number, more: Partial<StaffDisputeDetail> = {}): StaffDisputeDetail => ({
  dispute_id: `case-${n}`,
  case_no: 1000 + n,
  opened_by: `opener-${n}`,
  opened_by_name: `Anjali ${n}`,
  opened_as: "worker",
  against_id: `other-${n}`,
  against_name: `Arjun ${n}`,
  job_id: `job-${n}`,
  job_title: "Packing help",
  kind: "unlock_refund",
  status: "open",
  outcome: null,
  assigned_to: null,
  waiting_since: "2026-12-10T12:32:00Z",
  decided_by: null,
  decided_at: null,
  created_at: "2026-12-10T12:32:00Z",
  updated_at: "2026-12-10T12:32:00Z",
  messages: [{ message_id: `m-${n}`, author: "user", author_id: `opener-${n}`, body: `Words ${n}`, created_at: "2026-12-10T12:32:00Z" }],
  opener_other_cases: 0,
  against_other_cases: 1,
  ...more,
});

beforeEach(() => {
  api.roles = ["admin"];
  api.rows = [dispute(1), dispute(2)];
  api.sent = [];
  api.asked = [];
  api.jobs = 0;
  api.fail = null;
});
afterEach(cleanup);

function show(url = "/admin/disputes") {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}>
        <DisputesPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("Disputes page", () => {
  it("agreeing sends only the person's message, moves on, and says where to refund", async () => {
    show();
    await screen.findByText("Words 1");
    fireEvent.click(screen.getByLabelText(/Agree with the person/));
    type(/Message to Anjali 1/, "too short");
    expect(button("Decide and send").disabled).toBe(true);
    type(/Message to Anjali 1/, " Your fee is refunded. ");
    fireEvent.click(button("Decide and send"));
    await screen.findByText("Words 2");
    expect(api.sent).toEqual([
      ["resolve", "case-1", { outcome: "upheld", message: "Your fee is refunded.", other_message: null, client_no_show: false }],
    ]);
    expect(screen.getByRole("status").textContent).toContain("changes nothing else by itself");
    expect(screen.getByRole("link", { name: "Refund it in Orders" }).getAttribute("href")).toBe("/admin/orders?user=opener-1");
    expect((screen.getByLabelText(/Message to Anjali 2/) as HTMLTextAreaElement).value).toBe("");
  });

  it("counts a client who didn't come, only when agreeing with a worker (A6)", async () => {
    show();
    await screen.findByText("Words 1");
    expect(screen.queryByLabelText(/didn't come/)).toBeNull();
    fireEvent.click(screen.getByLabelText(/Reject the claim/));
    expect(screen.queryByLabelText(/didn't come/)).toBeNull();
    fireEvent.click(screen.getByLabelText(/Agree with the person/));
    fireEvent.click(screen.getByLabelText(/Arjun 1 \(the client\) didn't come/));
    type(/Message to Anjali 1/, "You were there, they were not.");
    fireEvent.click(button("Decide and send"));
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect(api.sent[0]).toMatchObject(["resolve", "case-1", { client_no_show: true }]);
    cleanup();
    api.rows = [dispute(3, { opened_as: "client" })];
    show();
    await screen.findByText("Words 3");
    fireEvent.click(screen.getByLabelText(/Agree with the person/));
    expect(screen.queryByLabelText(/didn't come/)).toBeNull();
  });

  it("writes to the other person only when asked to", async () => {
    show();
    await screen.findByText("Words 1");
    expect(screen.queryByLabelText(/Also write to/)).toBeNull(); // not for a question
    fireEvent.click(screen.getByLabelText(/Reject the claim/));
    type(/Message to Anjali 1/, "The unlock was used.");
    fireEvent.click(screen.getByLabelText(/Also write to Arjun 1/));
    expect(button("Decide and send").disabled).toBe(true);
    type(/^Message to Arjun 1/, "Nothing to do for you.");
    fireEvent.click(button("Decide and send"));
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect((api.sent[0] as unknown[])[2]).toEqual({
      outcome: "rejected",
      message: "The unlock was used.",
      other_message: "Nothing to do for you.",
      client_no_show: false,
    });
  });

  it("a question moves the case to Waiting on user", async () => {
    show();
    await screen.findByText("Words 1");
    type(/Message to Anjali 1/, "Which app?");
    fireEvent.click(button("Send question"));
    await screen.findByText("Words 2");
    expect(api.sent).toEqual([["reply", "case-1", "Which app?"]]);
    fireEvent.click(button("Waiting on user"));
    await screen.findByText("Words 1");
  });

  it("assigning keeps the half-written answer", async () => {
    show();
    await screen.findByText("Words 1");
    type(/Message to Anjali 1/, "half written");
    fireEvent.click(button("Assign to me"));
    await screen.findByText("yours");
    expect(screen.queryByRole("button", { name: "Assign to me" })).toBeNull();
    expect((screen.getByLabelText(/Message to Anjali 1/) as HTMLTextAreaElement).value).toBe("half written");
  });

  it("a case another admin decided first is explained and leaves the list", async () => {
    show();
    await screen.findByText("Words 1");
    api.fail = new FakeError("this case is already decided");
    type(/Message to Anjali 1/, "Which app?");
    fireEvent.click(button("Send question"));
    expect((await screen.findByRole("alert")).textContent).toContain("already decided");
    await screen.findByText("Words 2");
  });

  it("reviewers read but can't answer; decided cases have no form", async () => {
    api.roles = ["reviewer"];
    show();
    await screen.findByText("Words 1");
    expect(screen.queryByRole("form", { name: "Answer the case" })).toBeNull();
    cleanup();
    api.roles = ["admin"];
    api.rows = [dispute(3, { status: "resolved", outcome: "upheld", waiting_since: null, opened_by_name: null })];
    show("/admin/disputes?status=resolved");
    await screen.findByText("Words 3");
    expect(within(screen.getByRole("region", { name: "Case" })).getByRole("link", { name: "Hidden user" })).toBeTruthy();
    expect(screen.queryByRole("form", { name: "Answer the case" })).toBeNull();
  });
});

describe("cases about an account", () => {
  const appeal = () =>
    dispute(5, { kind: "appeal", job_id: null, job_title: null, opened_as: null, against_id: null, against_name: null });

  it("an appeal shows why they are suspended, asks for no gig, and leads to their page", async () => {
    api.rows = [appeal()];
    show();
    await screen.findByText("Words 5");
    const why = await screen.findByRole("group", { name: "Why they are suspended" });
    await within(why).findByText(/took cash/);
    expect(within(why).queryByText(/an old one/)).toBeNull();
    expect(screen.queryByText("Gig")).toBeNull();
    expect(api.jobs).toBe(0);
    expect(document.body.textContent).not.toContain("(null)");
    fireEvent.click(screen.getByLabelText(/Agree with the person/));
    expect(screen.queryByLabelText(/Also write to/)).toBeNull(); // nobody else is part of it
    type(/Message to Anjali 5/, "Sorry, this was our mistake.");
    fireEvent.click(button("Decide and send"));
    const link = await screen.findByRole("link", { name: "Reinstate them on their page" });
    expect(link.getAttribute("href")).toBe("/admin/users/opener-5");
  });

  it("the list can show only one sort, also after changing the tab", async () => {
    api.rows = [dispute(1), appeal()];
    show();
    await screen.findByText("Words 1");
    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "account" } });
    await screen.findByText("Words 5");
    expect(screen.queryByText(/GIG-1001/)).toBeNull();
    fireEvent.click(button("Decided"));
    await screen.findByText("No case has been decided yet.");
    expect(api.asked.at(-1)).toBe("account");
    expect(parseAbout("nonsense")).toBeUndefined();
  });
});

describe("dispute helpers", () => {
  it("limits, next step and the order of events", () => {
    expect(answerValid("ask", "ok?", true, "")).toBe(true);
    expect(answerValid("rejected", "long enough text", true, " ")).toBe(false);
    const byClient: StaffDispute = dispute(1, { kind: "no_show", opened_as: "client" });
    expect(nextStep(byClient)?.to).toBe("/admin/no-shows?user=other-1");
    expect(nextStep(dispute(1, { kind: "other" }))).toBeUndefined();
    const job = {
      history: [{ from_status: null, to_status: "open", changed_at: "2026-12-09T05:00:00Z" }, { from_status: "filled", to_status: "cancelled", changed_at: "2026-12-10T07:44:00Z" }],
      applicants: [{ freelancer_id: "opener-1", display_name: "Anjali 1", status: "cancelled", applied_at: "2026-12-09T06:00:00Z", decided_at: "2026-12-10T07:00:00Z", unlocked_at: "2026-12-10T07:42:00Z", arrived_at: "2026-12-10T07:43:00Z" }],
    } as unknown as AdminJobDetail;
    expect(whatHappened(dispute(1), job).map((m) => m.text)).toEqual([
      "Gig posted",
      "Anjali 1 applied",
      "Anjali 1 was accepted",
      "Anjali 1 unlocked the contact",
      "Anjali 1 said they arrived",
      "Gig became cancelled",
      "Anjali 1 opened this case",
    ]);
  });
});
