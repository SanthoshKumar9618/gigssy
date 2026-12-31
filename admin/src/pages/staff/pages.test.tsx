// @vitest-environment jsdom
/** Audit log and staff: who sees them, what is sent, and that text never loses what happened. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuditRow, StaffMember } from "../../api/types";
import { AuditLogPage } from "../AuditLogPage";
import { StaffPage } from "../StaffPage";
import { activeAgo, auditCsv, auditDetails, auditQuery, auditTarget } from "./logic";

const api = vi.hoisted(() => ({
  roles: ["admin"],
  asked: [] as unknown[],
  sent: [] as unknown[],
  staff: [] as unknown[],
  users: [] as unknown[],
  pages: {} as Record<string, unknown>,
  more: false,
  fail: null as unknown,
}));
const FakeError = vi.hoisted(
  () =>
    class extends Error {
      status = 409;
      code = "CONFLICT";
    }
);
const saved = vi.hoisted(() => vi.fn());
vi.mock("../../components/download", () => ({ downloadCsv: saved }));
vi.mock("../../auth/AuthContext", () => ({
  useAuth: () => ({ state: { status: "authenticated", me: { user_id: "boss", roles: api.roles } } }),
}));
vi.mock("../../api/client", () => ({
  ApiError: FakeError,
  formatPaise: (p: number) => `₹${p / 100}`,
  gigssyWebApi: {
    listAudit: async (q: object, before?: number) => {
      api.asked.push([q, before]);
      return api.pages[String(before ?? "first")] ?? { items: [], next_before: null };
    },
    exportAudit: async (q: object) => {
      api.sent.push(["export", q]);
      return { items: (api.pages.first as { items: unknown[] }).items, more: api.more };
    },
    listStaff: async () => api.staff,
    searchUsers: async (q: string) => {
      api.asked.push(q);
      return api.users;
    },
    resetSecondStep: async (id: string, reason: string) => {
      api.sent.push(["reset", id, reason]);
    },
    setReviewer: async (id: string, b: object) => {
      if (api.fail) throw api.fail;
      api.sent.push([id, b]);
      return { user_id: id, changed: true };
    },
  },
}));

const RAVI = "0b9f3c1e-1111-4222-8333-444455556666";
const row = (id: number, more: Partial<AuditRow> = {}): AuditRow => ({
  id,
  at: "2026-12-22T14:32:00Z",
  actor_kind: "staff",
  actor_id: "boss",
  actor_name: "Meera",
  action: "user.suspend",
  entity_type: "user",
  entity_id: RAVI,
  about_id: RAVI,
  about_name: "Ravi",
  label: null,
  data: { reason: "fake profile", duration_days: 7 },
  ip: "10.1.2.3",
  ...more,
});
const member = (id: string, roles: string[], more: Partial<StaffMember> = {}): StaffMember => ({
  user_id: id,
  display_name: `Name ${id}`,
  phone_masked: "+91 ••••• 00001",
  status: "active",
  roles,
  since: "2026-12-01T10:00:00Z",
  last_active: null,
  second_step_since: null,
  ...more,
});

beforeEach(() => {
  Object.assign(api, { roles: ["admin"], asked: [], sent: [], users: [], more: false, fail: null });
  api.staff = [member("boss", ["admin", "reviewer"]), member("divya", ["reviewer"])];
  api.pages = { first: { items: [row(9)], next_before: 9 }, "9": { items: [row(4, { action: "kyc.approve" })], next_before: null } };
  saved.mockClear();
});
afterEach(cleanup);

function show(ui: React.ReactElement, url = "/admin/x") {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("Audit log", () => {
  it("starts with staff actions, links the person, and loads older ones below", async () => {
    show(<AuditLogPage />);
    await screen.findByText("user.suspend");
    expect(api.asked[0]).toEqual([{ kind: "staff" }, undefined]);
    expect(screen.getByRole("link", { name: "Ravi" }).getAttribute("href")).toBe(`/admin/users/${RAVI}`);
    expect(screen.getByText("“fake profile” · duration days: 7")).toBeTruthy();
    fireEvent.click(button("Show older"));
    await screen.findByText("kyc.approve");
    expect(screen.getByText("user.suspend")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show older" })).toBeNull();
  });

  it("filters go to the server and into the export", async () => {
    show(<AuditLogPage />, `/admin/audit?user=${RAVI}&kind=all`);
    await screen.findByText("user.suspend");
    fireEvent.change(screen.getByLabelText("Action"), { target: { value: "kyc" } });
    type("From", "2026-12-01");
    const want = { about_id: RAVI, group: "kyc", first_day: "2026-12-01" };
    await waitFor(() => expect(api.asked.at(-1)).toEqual([want, undefined]));
    await screen.findByText("user.suspend");
    fireEvent.click(button("Export CSV"));
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    expect(api.sent).toEqual([["export", want]]);
    expect(saved.mock.calls[0][1]).toContain("fake profile");
  });

  it("says when the file is not everything", async () => {
    api.more = true;
    show(<AuditLogPage />);
    await screen.findByText("user.suspend");
    fireEvent.click(button("Export CSV"));
    expect((await screen.findByRole("alert")).textContent).toContain("Choose fewer days");
  });

  it("a reviewer gets a clear no, and nothing is asked", () => {
    api.roles = ["reviewer"];
    show(<AuditLogPage />);
    expect(screen.getByRole("alert").textContent).toBe("Only admins can read the audit log.");
    expect(api.asked).toEqual([]);
  });
});

describe("Staff page", () => {
  it("removing needs a reason, and admins have no Remove button", async () => {
    show(<StaffPage />);
    await screen.findByText("Name divya");
    expect(screen.queryByRole("button", { name: "Remove Name boss" })).toBeNull();
    fireEvent.click(button("Remove Name divya"));
    expect(button("Remove as reviewer").disabled).toBe(true);
    type("Reason, for the audit log", " Left the team ");
    fireEvent.click(button("Remove as reviewer"));
    expect((await screen.findByRole("status")).textContent).toContain("no longer a reviewer");
    expect(api.sent).toEqual([["divya", { on: false, reason: "Left the team" }]]);
  });

  it("adding offers only active people who are not staff, and nobody is chosen for you", async () => {
    const user = (id: string, status: string, roles: string[]) => ({
      ...member(id, roles, { status }),
      created_at: "2026-12-01T10:00:00Z",
    });
    api.users = [user("imran", "active", ["client"]), user("bad", "suspended", []), user("divya", "active", ["reviewer"])];
    show(<StaffPage />);
    fireEvent.click(button("Add a reviewer"));
    const form = within(screen.getByRole("region", { name: "Add a reviewer" }));
    type("Mobile number or name", "98765");
    expect((form.getByRole("button", { name: "Find" }) as HTMLButtonElement).disabled).toBe(true); // part of a number
    type("Mobile number or name", "Name");
    fireEvent.click(form.getByRole("button", { name: "Find" }));
    await form.findByText("Name imran");
    expect(form.getAllByRole("radio")).toHaveLength(1);
    type("Reason, for the audit log", "New hire");
    expect((form.getByRole("button", { name: "Make reviewer" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(form.getByRole("radio"));
    fireEvent.click(form.getByRole("button", { name: "Make Name imran a reviewer" }));
    expect((await screen.findByRole("status")).textContent).toContain("is a reviewer now");
    expect(api.sent).toEqual([["imran", { on: true, reason: "New hire" }]]);
  });

  it("resets a colleague's sign-in code with a reason, never one's own", async () => {
    const since = "2026-12-30T10:00:00Z";
    api.staff = [
      member("boss", ["admin", "reviewer"], { second_step_since: since }),
      member("omar", ["admin", "reviewer"], { second_step_since: since }),
      member("divya", ["reviewer"]),
    ];
    show(<StaffPage />);
    await screen.findByText("Name omar");
    expect(screen.getAllByRole("button", { name: /^Reset the code of/ })).toHaveLength(1);
    expect(screen.getByText("not set up")).toBeTruthy();
    fireEvent.click(button("Reset the code of Name omar"));
    expect(button("Reset the code").disabled).toBe(true);
    type("Reason, for the audit log", " Lost phone, met in office ");
    fireEvent.click(button("Reset the code"));
    expect((await screen.findByRole("status")).textContent).toContain("signed out everywhere");
    expect(api.sent).toEqual([["reset", "omar", "Lost phone, met in office"]]);
  });

  it("a refusal keeps the form open", async () => {
    api.fail = new FakeError("an admin's roles are only changed on the server");
    show(<StaffPage />);
    await screen.findByText("Name divya");
    fireEvent.click(button("Remove Name divya"));
    type("Reason, for the audit log", "Left the team");
    fireEvent.click(button("Remove as reviewer"));
    expect((await screen.findByRole("alert")).textContent).toContain("only changed on the server");
    expect((screen.getByLabelText("Reason, for the audit log") as HTMLInputElement).value).toBe("Left the team");
  });

  it("a reviewer sees no staff list", () => {
    api.roles = ["reviewer"];
    show(<StaffPage />);
    expect(screen.getByRole("alert").textContent).toContain("Only admins");
    expect(screen.queryByRole("table")).toBeNull();
  });
});

describe("helpers", () => {
  it("only sends what the server accepts", () => {
    expect(auditQuery(new URLSearchParams("kind=x&action=nope&by=1&user=2&from=today&to=2026-12-01"))).toEqual({
      kind: "staff",
      last_day: "2026-12-01",
    });
  });

  it("puts what was stored into words", () => {
    expect(auditDetails({})).toBe("");
    expect(auditDetails({ user_id: RAVI, provider: "x", reason: null })).toBe("provider: x");
    expect(auditDetails({ before: { is_active: true }, after: { is_active: false }, reason: "paused for now" })).toBe(
      "is active: yes → no · “paused for now”"
    );
    expect(auditDetails({ kind: "unlock", new_paise: 4900, changes: [{ category: "a" }, { category: "b" }] })).toBe(
      "kind: unlock · new: ₹49 · changes: 2 changed"
    );
    expect(auditDetails({ rows: 1, filters: { about_id: RAVI, group: "kyc" } })).toBe("rows: 1 · filters: group kyc");
    expect(auditDetails({ rows: 1, filters: { about_id: RAVI } })).toBe("rows: 1");
    expect(auditDetails({ prices_paise: { unlock: 2900 } })).toBe("prices: unlock ₹29");
  });

  it("targets, times and a safe CSV", () => {
    expect(auditTarget(row(1, { entity_type: "dispute", label: "GIG-1002" })).text).toBe("GIG-1002 · Ravi");
    expect(auditTarget(row(1, { entity_type: "price_book", entity_id: null, about_id: null, data: { category: "tuition" } }))).toEqual({
      text: "price book · tuition",
    });
    const now = Date.parse("2026-12-22T12:00:00Z");
    expect(["2026-12-22T11:50:00Z", "2026-12-22T09:00:00Z", "2026-12-19T09:00:00Z", null].map((t) => activeAgo(t, now))).toEqual([
      "now",
      "3 h ago",
      "3 d ago",
      "—",
    ]);
    expect(auditCsv([row(1, { about_name: "=HYPERLINK(1)" })])).toContain("'=HYPERLINK(1)");
  });
});
