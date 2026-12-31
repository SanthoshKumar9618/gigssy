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
  profile: {} as object,
  removed: [] as unknown[],
  notes: [] as unknown[],
  wrote: [] as unknown[],
  presence: (async () => ({ online_now: 0, people: [] })) as (ids: string[]) => Promise<unknown>,
}));
vi.mock("../../auth/AuthContext", () => ({
  useAuth: () => ({ state: { status: "authenticated", me: { user_id: "admin-1", roles: api.roles } } }),
}));
vi.mock("../../api/client", () => ({
  ApiError: class ApiError extends Error {},
  storageUrl: (url: string) => url,
  formatPaise: (p: number) => `₹${p / 100}`,
  gigssyWebApi: {
    getPresence: (ids: string[]) => api.presence(ids),
    listUsers: async (f: { q?: string; status?: string; online?: boolean; offset: number }) => {
      api.searched.push([f.q ?? "", f.status ?? (f.online === undefined ? "all" : `online=${f.online}`), f.offset].join("|"));
      return f.offset === 0 ? api.found : [];
    },
    getUserDetail: async (id: string) => ({ ...person, bio: null, avatar_url: null, ...api.profile, user_id: id, skills: ["event_staff"], consents: [], devices: 1, home_city_code: "BLR", jobs_done: 14, rating_avg: 4.9, rating_count: 12 }),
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
    removeProfileParts: async (id: string, body: unknown) => {
      api.removed.push([id, body]);
    },
    listNotes: async () => api.notes,
    addNote: async (id: string, body: string) => {
      api.wrote.push(["note", id, body]);
    },
    listMessagesTo: async () => [],
    writeTo: async (id: string, body: unknown) => {
      api.wrote.push(["message", id, body]);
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
  api.profile = {};
  api.removed = [];
  api.notes = [];
  api.wrote = [];
  api.presence = async () => ({ online_now: 0, people: [] });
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

describe("Notes and messages (A9, A10)", () => {
  it("adds a note and writes a message; the note box is there for a reviewer, the message box is not", async () => {
    api.notes = [{ note_id: "n1", body: "Calls every week", author_id: "s2", author_name: "Bea", created_at: "2026-12-30T04:00:00Z" }];
    open(`/admin/users/${ID}`);
    expect(await screen.findByText("Calls every week")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/New note/), { target: { value: " Speaks Kannada " } });
    fireEvent.click(screen.getByRole("button", { name: "Add note" }));
    fireEvent.click(await screen.findByRole("button", { name: "Write to them…" }));
    const form = within(screen.getByRole("form", { name: "Write to this person" }));
    fireEvent.change(form.getByLabelText("Title"), { target: { value: "Your refund" } });
    expect((form.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(form.getByLabelText("Message"), { target: { value: "It is on its way to you." } });
    fireEvent.click(form.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Sent to Asha Rao.")).toBeTruthy();
    expect(api.wrote).toEqual([
      ["note", ID, "Speaks Kannada"],
      ["message", ID, { title: "Your refund", body: "It is on its way to you." }],
    ]);
    cleanup();
    api.roles = ["reviewer"];
    open(`/admin/users/${ID}`);
    expect(await screen.findByLabelText(/New note/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Write to them…" })).toBeNull();
  });
});

describe("What people see (A7)", () => {
  const section = () => within(screen.getByRole("region", { name: "What people see" }));

  it("removes only the ticked parts, with a reason", async () => {
    api.profile = { kyc_status: "none", bio: "Rude words", avatar_url: "https://files.test/a.jpg" };
    open(`/admin/users/${ID}`);
    expect(await screen.findByText("Rude words")).toBeTruthy();
    expect(section().getByRole("img", { name: "Profile photo of Asha Rao" })).toBeTruthy();
    fireEvent.click(section().getByRole("button", { name: "Remove…" }));
    const send = section().getByRole("button", { name: "Remove and tell them" }) as HTMLButtonElement;
    fireEvent.click(section().getByLabelText("Photo"));
    expect(send.disabled).toBe(true);
    fireEvent.change(section().getByLabelText(/Why/), { target: { value: "Rude photo" } });
    fireEvent.click(send);
    await waitFor(() => expect(api.removed).toEqual([[ID, { parts: ["photo"], reason: "Rude photo" }]]));
    expect(await section().findByText(/They are told/)).toBeTruthy();
  });

  it("keeps a name that was checked with an ID, and offers nothing when nothing is there", async () => {
    api.profile = { bio: "Hello" };
    open(`/admin/users/${ID}`);
    fireEvent.click(await screen.findByRole("button", { name: "Remove…" }));
    expect(section().queryByLabelText("Name")).toBeNull();
    expect(section().getByText(/checked with an ID/)).toBeTruthy();
    cleanup();
    api.profile = {};
    open(`/admin/users/${ID}`);
    await screen.findByText("No text about them");
    expect(screen.queryByRole("button", { name: "Remove…" })).toBeNull();
  });

  it("is not there for a reviewer", async () => {
    api.roles = ["reviewer"];
    open(`/admin/users/${ID}`);
    await screen.findByRole("region", { name: "Restrictions" });
    expect(screen.queryByRole("region", { name: "What people see" })).toBeNull();
  });
});

describe("Online and offline", () => {
  const seen = (over: object) => async (ids: string[]) => ({
    online_now: 7,
    people: [{ user_id: ids[0], online: false, last_seen_at: new Date(Date.now() - 5 * 60_000).toISOString(), hidden: false, ...over }],
  });

  it("is green for online, and tells an admin when the person hides it", async () => {
    api.presence = seen({ online: true, hidden: true });
    open("/admin/users");
    expect((await screen.findByText("Online", { selector: ".presence-pill" })).className).toContain("on");
    expect(screen.getByText("hidden in the app")).toBeTruthy();
    expect(screen.getByText("7 online now")).toBeTruthy();
  });

  it("is red for offline, with the last time, on the person's own page too", async () => {
    api.presence = seen({});
    open(`/admin/users/${ID}`);
    expect((await screen.findByText("Offline")).className).toContain("off");
    expect(screen.getByText("last seen 5 min ago")).toBeTruthy();
  });

  it("does not guess: never seen, not readable, or not for a reviewer", async () => {
    open("/admin/users");
    await screen.findByText("not seen yet");
    cleanup();
    api.presence = async () => {
      throw new Error("down");
    };
    open("/admin/users");
    await screen.findByTitle("Could not be read");
    expect(screen.queryByText("Offline", { selector: ".presence-pill" })).toBeNull();
    cleanup();
    api.roles = ["reviewer"];
    api.presence = seen({ online: null, last_seen_at: null, hidden: true });
    open("/admin/users");
    await screen.findByText("hidden in the app");
    expect(screen.queryByText("Offline")).toBeNull();
    expect(screen.queryByRole("button", { name: "Online" })).toBeNull(); // the tab is for admins
  });

  it("lists only the people who are online, or only the others", async () => {
    open("/admin/users");
    await screen.findByText("Asha Rao");
    fireEvent.click(screen.getByRole("button", { name: "Online" }));
    await waitFor(() => expect(api.searched).toContain("|online=true|0"));
    fireEvent.click(await screen.findByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(api.searched.filter((s) => s === "|online=true|0")).toHaveLength(2));
    fireEvent.click(screen.getByRole("button", { name: "Offline" }));
    await waitFor(() => expect(api.searched).toContain("|online=false|0"));
  });
});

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
    api.noShows = async () => [
      { kind: "client_no_show", strikes_30d: 1, ban_until: null },
      { kind: "no_show", strikes_30d: 2, ban_until: "2027-01-10T04:00:00Z" },
    ];
    api.suspensions = [
      { id: "s1", reason: "Three reports", source: "auto", starts_at: "2026-12-20T04:00:00Z", ends_at: null, lifted_at: null },
    ];
    open(`/admin/users/${ID}`);
    await waitFor(() => expect(tile("No-shows, 30 days").textContent).toContain("2 + 1 as client"));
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
