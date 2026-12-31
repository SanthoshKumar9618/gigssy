// @vitest-environment jsdom
/**
 * Users list and one user's page. What must never happen: the suspend
 * form for a reviewer, or "no restrictions" on screen when that could not be read.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UserDetailPage } from "../UserDetailPage";
import { UsersPage } from "../UsersPage";

const ID = "0b9f3c1e-1111-4222-8333-444455556666";
const api = vi.hoisted(() => ({
  roles: ["admin"],
  searched: [] as string[],
  found: [] as unknown[],
  suspensions: [] as unknown[],
  noShows: async (): Promise<unknown[]> => [],
  reports: [] as unknown[],
  suspended: [] as unknown[],
  holds: [] as unknown[],
  held: [] as unknown[],
  changes: [] as unknown[],
  contact: [] as unknown[],
}));
vi.mock("../../auth/AuthContext", () => ({
  useAuth: () => ({ state: { status: "authenticated", me: { user_id: "admin-1", roles: api.roles } } }),
}));
vi.mock("../../api/client", () => ({
  ApiError: class ApiError extends Error {},
  formatPaise: (p: number) => `₹${p / 100}`,
  gigssyWebApi: {
    listUsers: async (f: { q?: string; status?: string; offset: number }) => {
      api.searched.push([f.q ?? "", f.status ?? "all", f.offset].join("|"));
      return f.offset === 0 ? api.found : [];
    },
    getUserDetail: async (id: string) => ({ ...person, user_id: id, skills: ["event_staff"], consents: [], devices: 1, home_city_code: "BLR", jobs_done: 14, rating_avg: 4.9, rating_count: 12 }),
    getUserSuspensions: async () => api.suspensions,
    getUserApplications: async () => [],
    listAdminJobs: async () => ({ items: [], next_cursor: null, status_counts: {} }),
    listUserUnlocks: async () => [],
    getNoShows: () => api.noShows(),
    getReports: async () => api.reports,
    getUserPlan: async () => ({ active: false, access_until: null, days_left: 0, in_free_period: false, autopay_status: "none", autopay_next_charge_at: null, grants: [] }),
    getHolds: async () => ({ holds: api.holds, evidence: null }),
    placeHold: async (id: string, body: unknown) => {
      api.held.push([id, body]);
    },
    releaseHold: async (id: string, note: string) => {
      api.held.push([id, note]);
    },
    listContactChanges: async () => api.changes,
    askNewEmail: async (id: string, body: unknown) => {
      api.contact.push(["email", id, body]);
    },
    askPhoneRemoval: async (id: string, reason: string) => {
      api.contact.push(["remove", id, reason]);
    },
    decideContactChange: async (id: string, approve: boolean, note: string) => {
      api.contact.push([id, approve, note]);
    },
    suspendUser: async (id: string, body: unknown) => {
      api.suspended.push({ id, body });
    },
  },
}));

const person = {
  user_id: ID,
  display_name: "Asha Rao",
  phone_masked: "+91 ••••••3210",
  status: "active",
  kyc_status: "verified",
  phone: "+919876543210" as string | null,
  email: "asha@example.com" as string | null,
  roles: ["freelancer"],
  created_at: "2026-11-02T04:00:00Z",
};

beforeEach(() => {
  api.roles = ["admin"];
  api.searched = [];
  api.found = [person];
  api.suspensions = [];
  api.noShows = async () => [];
  api.reports = [];
  api.suspended = [];
  api.holds = [];
  api.held = [];
  api.changes = [];
  api.contact = [];
});
afterEach(cleanup);

function open(path: string) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/admin/users" element={<UsersPage />} />
          <Route path="/admin/users/:userId" element={<UserDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}
const tile = (name: string) => screen.getByText(name).closest(".kpi-tile")!;
const restrictions = () => within(screen.getByRole("region", { name: "Restrictions" }));

describe("Phone and email changes", () => {
  const change = (n: number, by: string) => ({
    change_id: `change-${n}`, user_id: ID, user_name: "Asha Rao", kind: "email", source: "staff", status: "requested",
    old: "old@example.com", new: `new${n}@example.com`, reason: `Lost both ${n}`, requested_by: by, requested_by_name: "Some Admin",
    requested_at: "2026-12-31T04:00:00Z", decided_by: null, decided_by_name: null, decided_at: null, decision_note: null,
  });

  it("asks for a new email only after the ID was compared", async () => {
    open(`/admin/users/${ID}`);
    fireEvent.click(await screen.findByRole("button", { name: "Lost phone and email…" }));
    const form = within(screen.getByRole("form", { name: "Ask for a new email" }));
    const ask = form.getByRole("button", { name: "Ask a second admin" }) as HTMLButtonElement;
    fireEvent.change(form.getByLabelText(/New email/), { target: { value: " asha.new@example.com " } });
    fireEvent.change(form.getByLabelText(/Why\?/), { target: { value: "Video call done today" } });
    expect(ask.disabled).toBe(true);
    fireEvent.click(form.getByRole("checkbox"));
    fireEvent.click(ask);
    await screen.findByText(/Nothing changes until a different admin/);
    expect(api.contact).toEqual([
      ["email", ID, { email: "asha.new@example.com", reason: "Video call done today", id_compared: true }],
    ]);
  });

  it("the admin who asked can only withdraw; another one approves", async () => {
    api.changes = [change(1, "admin-1"), change(2, "admin-2")];
    open(`/admin/users/${ID}`);
    fireEvent.click(await screen.findByRole("button", { name: "Withdraw…" }));
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Decide…" }));
    const approve = screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement;
    expect(approve.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/What did you check/), { target: { value: "same face" } });
    fireEvent.click(approve);
    await waitFor(() => expect(api.contact).toEqual([["change-2", true, "same face"]]));
  });

  it("isn't there for a reviewer", async () => {
    api.roles = ["reviewer"];
    open(`/admin/users/${ID}`);
    await screen.findByText("Restrictions");
    expect(screen.queryByText("Phone and email changes")).toBeNull();
  });
});

describe("Keep from being erased", () => {
  const hold = (n: number, by: string) => ({
    hold_id: `hold-${n}`, reason: `Police request ${n}`, placed_by: by, placed_by_name: "Some Admin", placed_at: "2026-12-20T04:00:00Z",
    until: "2027-01-20T04:00:00Z", released_by: null, released_by_name: null, released_at: null, release_note: null, active: true,
  });

  it("needs a real reason and 1 to 180 days", async () => {
    open(`/admin/users/${ID}`);
    const form = within(await screen.findByRole("form", { name: "Place a hold" }));
    const place = form.getByRole("button", { name: "Place hold" }) as HTMLButtonElement;
    fireEvent.change(form.getByLabelText(/Why\?/), { target: { value: "too short" } });
    expect(place.disabled).toBe(true);
    fireEvent.change(form.getByLabelText(/Why\?/), { target: { value: " Police request 12/2026 " } });
    fireEvent.change(form.getByLabelText(/Days/), { target: { value: "181" } });
    expect(place.disabled).toBe(true);
    fireEvent.change(form.getByLabelText(/Days/), { target: { value: "60" } });
    fireEvent.click(place);
    await waitFor(() => expect(api.held).toEqual([[ID, { reason: "Police request 12/2026", days: 60 }]]));
  });

  it("offers Release only for another admin's hold", async () => {
    api.holds = [hold(1, "admin-1"), hold(2, "admin-2")];
    open(`/admin/users/${ID}`);
    await screen.findByText("Police request 1");
    expect(screen.getAllByRole("button", { name: "Release…" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Release…" }));
    fireEvent.change(screen.getByLabelText(/Why release it/), { target: { value: "case closed" } });
    fireEvent.click(screen.getByRole("button", { name: "Release hold" }));
    await waitFor(() => expect(api.held).toEqual([["hold-2", "case closed"]]));
  });

  it("isn't there for a reviewer", async () => {
    api.roles = ["reviewer"];
    open(`/admin/users/${ID}`);
    await screen.findByRole("region", { name: "Restrictions" });
    expect(screen.queryByText("Keep from being erased")).toBeNull();
  });
});

describe("Users", () => {
  it("lists everyone before a search, and one account status per tab", async () => {
    open("/admin/users");
    expect(await screen.findByRole("link", { name: "Asha Rao" })).toBeTruthy();
    api.found = [];
    fireEvent.click(screen.getByRole("button", { name: "Suspended" }));
    expect(await screen.findByText("Nobody is suspended.")).toBeTruthy();
    expect(api.searched).toEqual(["|all|0", "|suspended|0"]);
    expect((screen.getByRole("button", { name: "Search" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("searches, counts what it found and links to the person", async () => {
    open("/admin/users");
    fireEvent.change(screen.getByLabelText("Mobile number, email or name"), { target: { value: " asha " } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(api.searched).toEqual(["|all|0", "asha|all|0"]));
    const link = await screen.findByRole("link", { name: "Asha Rao" });
    expect(link.getAttribute("href")).toBe(`/admin/users/${ID}`);
    expect(screen.getByText("1 user")).toBeTruthy();
    expect(screen.getByText("2 Nov 2026")).toBeTruthy();
  });

  it("shows an admin the full number and email, a reviewer only the masked number", async () => {
    open("/admin/users");
    expect(await screen.findByText("+919876543210")).toBeTruthy();
    expect(screen.getByText("asha@example.com")).toBeTruthy();
    cleanup();
    api.roles = ["reviewer"];
    api.found = [{ ...person, phone: null, email: null }];
    open("/admin/users");
    expect(await screen.findByText("+91 ••••••3210")).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "Email" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Excel" })).toBeNull();
  });

  it("says so when nobody matches", async () => {
    api.found = [];
    open("/admin/users?q=zz");
    expect(await screen.findByText("No account matches “zz”.")).toBeTruthy();
  });
});

describe("One user", () => {
  it("shows the four numbers and says when there is no restriction", async () => {
    api.reports = [{}, {}];
    open(`/admin/users/${ID}`);
    await screen.findByRole("heading", { name: "Asha Rao" });
    await waitFor(() => expect(tile("Open reports about them").textContent).toContain("2"));
    expect(tile("Open reports about them").getAttribute("href")).toBe(`/admin/reports?user=${ID}`);
    expect(tile("Gigs done").textContent).toContain("14");
    expect(tile("Rating, 12 reviews").textContent).toContain("4.9");
    expect(tile("No-shows, 30 days").textContent).toMatch(/0$/);
    expect(await restrictions().findByText(/No suspensions or apply ban/)).toBeTruthy();
  });

  it("shows a running apply ban and a suspension in force", async () => {
    api.noShows = async () => [{ strikes_30d: 2, ban_until: "2027-01-10T04:00:00Z" }];
    api.suspensions = [
      { id: "s1", reason: "Three reports", source: "auto", starts_at: "2026-12-20T04:00:00Z", ends_at: null, lifted_at: null },
    ];
    open(`/admin/users/${ID}`);
    await waitFor(() => expect(tile("No-shows, 30 days").textContent).toMatch(/2$/));
    expect(restrictions().getByText("Can't apply until 10 Jan")).toBeTruthy();
    expect(await restrictions().findByText("suspended now")).toBeTruthy();
    expect(restrictions().queryByText(/No suspensions/)).toBeNull();
    expect(screen.getByRole("button", { name: "Reinstate…" })).toBeTruthy();
  });

  it("never claims there is no ban when no-shows could not be read", async () => {
    api.noShows = async () => {
      throw new Error("down");
    };
    open(`/admin/users/${ID}`);
    await screen.findByRole("heading", { name: "Asha Rao" });
    expect((await restrictions().findByRole("alert")).textContent).toContain("Apply bans");
    expect(restrictions().queryByText(/No suspensions/)).toBeNull();
    expect(tile("No-shows, 30 days").textContent).toMatch(/—$/);
  });

  it("an admin opens the suspend form from the button; the note is needed", async () => {
    open(`/admin/users/${ID}`);
    fireEvent.click(await screen.findByRole("button", { name: "Suspend…" }));
    const form = within(screen.getByRole("form", { name: "Suspend account" }));
    const send = form.getByRole("button", { name: "Suspend account" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(form.getByLabelText(/Why suspend/), { target: { value: "fake posts" } });
    fireEvent.click(send);
    await waitFor(() => expect(api.suspended).toEqual([{ id: ID, body: { reason: "fake posts", duration_days: undefined } }]));
  });

  it("a reviewer has no suspend button", async () => {
    api.roles = ["reviewer"];
    open(`/admin/users/${ID}`);
    expect(await restrictionsLoaded()).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Suspend…" })).toBeNull();
  });
});

async function restrictionsLoaded() {
  await screen.findByRole("heading", { name: "Asha Rao" });
  return restrictions().findByText(/No suspensions or apply ban/);
}
