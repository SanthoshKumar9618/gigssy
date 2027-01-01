// @vitest-environment jsdom
/**
 * UI tests for the F4.7 pages: each page is rendered with the real API client, and only the
 * network (fetch) is faked. So they check what staff see AND the exact requests sent.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DeletionRequestItem, NoShowItem, OpsKpiSnapshot } from "../../api/types";
import { AdminDashboardPage } from "../AdminDashboardPage";
import { DeletionsPage } from "../DeletionsPage";
import { NoShowsPage } from "../NoShowsPage";

const auth = vi.hoisted(() => ({ roles: ["admin"] as string[] }));
vi.mock("../../auth/AuthContext", () => ({
  useAuth: () => ({ state: { status: "authenticated", me: { roles: auth.roles, display_name: "Test Staff" } } }),
}));

type Route = (url: string, init?: RequestInit) => unknown;
let calls: Array<{ url: string; method: string; body: unknown }> = [];

/** What the charts on the Overview ask for; no weeks = "nothing yet". */
const WEEKS = { generated_at: "2027-01-01T06:00:00Z", weeks: [], freelancer_cohorts: [], client_cohorts: [] };

function serve(route: Route) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
      const out = url.includes("/metrics/weekly") ? WEEKS : route(url, init);
      if (out instanceof Response) return out;
      return new Response(JSON.stringify(out), { status: 200, headers: { "Content-Type": "application/json" } });
    })
  );
}

function problem(status: number, code: string, detail: string) {
  return new Response(JSON.stringify({ type: "about:blank", title: code, status, code, detail }), { status });
}

function show(ui: ReactNode, path = "/") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  calls = [];
  auth.roles = ["admin"];
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------- KPI page
const KPIS: OpsKpiSnapshot = {
  open_jobs: 12,
  applications_today: 30,
  unlocks_today: 4,
  plan_paid_today_paise: 7600,
  unlock_to_hire_pct: 25,
  kyc_queue_depth: 3,
  oldest_kyc_minutes: 150,
  dead_letters_count: 0,
  open_reports: 2,
  oldest_report_minutes: 45,
  open_disputes: 0,
  oldest_dispute_minutes: 0,
  no_shows_7d: 5,
  apply_bans_active: 1,
  deletions_pending: 2,
  deletions_stuck: 1,
  announcements_waiting: 0,
  oldest_announcement_minutes: 0,
  contact_changes_waiting: 0,
  oldest_contact_change_minutes: 0,
  refunds_waiting: 0,
  oldest_refund_minutes: 0,
  refunds_failed: 1,
  stuck_unlocks: 0,
  worker_last_seen_seconds: 12,
  outbox_oldest_seconds: 0,
};

describe("KPI page", () => {
  const box = () => screen.findByRole("region", { name: "Needs attention" });
  const clear = () => screen.getByRole("region", { name: "All clear" });

  it("shows each queue once: waiting with its page and age, or as clear", async () => {
    serve(() => KPIS);
    show(<AdminDashboardPage />);
    const waiting = await box();
    const stuck = within(waiting).getByRole("link", { name: "Review 1 account deletion stuck" });
    expect(stuck.getAttribute("href")).toBe("/admin/deletions?show=stuck");
    const kyc = within(waiting).getByText("3 IDs to review").closest("li")!;
    expect(kyc.textContent).toContain("2 h"); // 150 min
    expect(kyc.querySelector(".wait-pill.coral")).toBeTruthy(); // over its 2 h target
    expect(within(clear()).getByRole("link", { name: "Dead letters" }).getAttribute("href")).toBe("/admin/dead-letters");
    expect(within(waiting).queryByText(/background event/)).toBeNull();
    expect(screen.queryByText(/police/i)).toBeNull();
  });

  it("F5.3: the money queues link to refunds and orders; a failed refund is red", async () => {
    serve(() => KPIS);
    show(<AdminDashboardPage />);
    const failed = within(await box()).getByRole("link", { name: "Review 1 refund failed" });
    expect(failed.getAttribute("href")).toBe("/admin/payments");
    expect(failed.className).toContain("btn-primary");
    expect(within(clear()).getByRole("link", { name: "Refunds" }).getAttribute("href")).toBe("/admin/payments");
    expect(within(clear()).getByRole("link", { name: "Paid, not unlocked" }).getAttribute("href")).toBe("/admin/orders");
  });

  it("keeps the numbers that are not a queue", async () => {
    serve(() => KPIS);
    show(<AdminDashboardPage />);
    expect(await screen.findByRole("link", { name: "No-shows (7 days): 5" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "People who can't apply now: 1" }).dataset.tone).toBe("amber");
    expect(screen.getByRole("link", { name: "Deletions waiting or running: 2" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open jobs: 12" }).getAttribute("href")).toBe("/admin/jobs?status=open");
    expect(screen.getByRole("link", { name: "Paid for plans today (since midnight): ₹76" })).toBeTruthy();
    expect(screen.getByText("25%")).toBeTruthy();
  });

  it("asks for the weekly charts only for an admin: the API refuses a reviewer", async () => {
    const paths = () => calls.map((c) => new URL(c.url).pathname).sort();
    serve(() => KPIS);
    show(<AdminDashboardPage />);
    await waitFor(() => expect(paths()).toEqual(["/admin/v1/kpis", "/admin/v1/maps/usage", "/admin/v1/metrics/weekly"]));
    cleanup();
    calls = [];
    auth.roles = ["reviewer"];
    show(<AdminDashboardPage />);
    await box();
    expect(paths()).toEqual(["/admin/v1/kpis", "/admin/v1/maps/usage"]);
  });

  it("shows dashes, not zeros, when the numbers can't load", async () => {
    serve(() => problem(500, "INTERNAL", "boom"));
    show(<AdminDashboardPage />);
    expect(await screen.findByText("Can't load KPIs")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open jobs: —" })).toBeTruthy();
    // never claim "all clear" without numbers
    expect(screen.queryByRole("region", { name: "Needs attention" })).toBeNull();
    expect(screen.queryByRole("region", { name: "All clear" })).toBeNull();
  });

  it("puts what needs a person first, late ones on top, and lists the clear queues", async () => {
    serve(() => KPIS);
    show(<AdminDashboardPage />);
    const box = await screen.findByRole("region", { name: "Needs attention" });
    expect(within(box).getAllByRole("link").map((a) => a.getAttribute("aria-label"))).toEqual([
      "Review 3 IDs to review", // 150 min, over the 2 h target
      "Review 1 refund failed",
      "Review 1 account deletion stuck",
      "Review 2 open reports",
    ]);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/^Good (morning|afternoon|evening), Test$/);
  });

  it("S3: a stopped worker is the first thing staff see, with no Review button", async () => {
    serve(() => ({ ...KPIS, worker_last_seen_seconds: null, outbox_oldest_seconds: 420 }));
    show(<AdminDashboardPage />);
    const box = await screen.findByRole("region", { name: "Needs attention" });
    const first = within(box).getAllByRole("listitem")[0];
    expect(first.textContent).toMatch(/background worker is not running/);
    expect(first.textContent).toMatch(/No running worker/);
    expect(within(first).queryByRole("link")).toBeNull();
    expect(screen.getByRole("link", { name: "Worker last seen (every 30 s): not running" }).dataset.tone).toBe("coral");
    expect(screen.getByRole("link", { name: "Oldest event for the worker: 7 min" }).dataset.tone).toBe("coral");
  });

  it("S3: a running worker is listed as clear", async () => {
    serve(() => KPIS);
    show(<AdminDashboardPage />);
    await box();
    expect(within(clear()).getByText("Worker")).toBeTruthy();
    expect(screen.getByText("12 s ago")).toBeTruthy();
    expect(screen.getByText("nothing waiting")).toBeTruthy();
  });

  it("says nothing is waiting when every queue is empty", async () => {
    serve(() => Object.fromEntries(Object.keys(KPIS).map((k) => [k, 0])));
    show(<AdminDashboardPage />);
    expect(await screen.findByRole("heading", { name: "Nothing waiting" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^Review / })).toBeNull();
  });
});

// ---------------------------------------------------------------- no-shows
const STRIKE: NoShowItem = {
  strike_id: "s-1",
  kind: "no_show",
  dispute_id: null,
  user_id: "00000000-0000-0000-0000-0000000000a1",
  user_name: "Kiran P.",
  job_title: "Ushers for a wedding",
  client_name: "Sneha K.",
  job_id: "j-1",
  application_id: "a-1",
  created_at: "2026-12-08T10:00:00Z",
  voided_at: null,
  voided_by: null,
  void_note: null,
  strikes_30d: 2,
  ban_until: "2026-12-15T10:00:00Z",
};

describe("Maps on the KPI page", () => {
  const USAGE = {
    search_on: true, routes_on: true, counted: true, credits_used: 360.3, credits_limit: 500,
    calls: [
      { kind: "search", ok: 900, busy: 12, failed: 0 },
      { kind: "reverse", ok: 40, busy: 0, failed: 0 },
      { kind: "route", ok: 78, busy: 0, failed: 2 },
    ],
  };
  const withUsage = (usage: unknown) =>
    serve((url) => (url.endsWith("/admin/v1/maps/usage") ? usage : KPIS));

  it("shows credits and calls, and flags a day that is running out", async () => {
    withUsage(USAGE);
    show(<AdminDashboardPage />);
    const credits = await screen.findByRole("group", { name: "Map credits used" });
    expect(credits.textContent).toContain("360.3 of 500");
    expect(credits.style.borderColor).toBe("var(--color-amber)");
    const search = screen.getByRole("group", { name: "Address searches" });
    expect(search.textContent).toContain("12 refused (limit) · 0 failed");
  });

  it.each([
    [{ ...USAGE, counted: false, credits_used: null, credits_limit: null, calls: [] }, /not counted or limited/],
    [{ ...USAGE, search_on: false, routes_on: false }, /not switched on/],
    [problem(500, "SERVER_ERROR", "x"), /can't be loaded/],
  ])("never shows a made-up zero (%#)", async (usage, text) => {
    withUsage(usage);
    show(<AdminDashboardPage />);
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Map credits used" })).toBeNull();
  });
});

describe("No-shows page", () => {
  it("lets an admin void one with a note and says the ban ended", async () => {
    let voided = false;
    serve((_url, init) => {
      if (init?.method === "POST") {
        voided = true;
        return { strike_id: "s-1", user_id: STRIKE.user_id, strikes_30d: 1, ban_lifted: true };
      }
      return voided ? [] : [STRIKE];
    });
    show(<NoShowsPage />, "/admin/no-shows");

    expect(await screen.findByText("until 15 Dec")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ushers for a wedding" }).getAttribute("href")).toBe("/admin/jobs/j-1");
    fireEvent.click(screen.getByRole("button", { name: "Void…" }));

    const form = screen.getByRole("form", { name: "Void no-show" });
    const submit = within(form).getByRole("button", { name: "Void no-show" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true); // a reason is required
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "client admitted a mix-up" } });
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);

    expect(await screen.findByText(/apply ban ended/)).toBeTruthy();
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.url).toMatch(/\/admin\/v1\/no-shows\/s-1\/void$/);
    expect(post.body).toEqual({ note: "client admitted a mix-up" });
    expect(await screen.findByText("No counted no-shows.")).toBeTruthy(); // list refreshed
  });

  it("searches by worker, gig or client, and falls back to ids for hidden people", async () => {
    const hidden = { ...STRIKE, strike_id: "s-2", kind: "client_no_show" as const, user_name: null, client_name: null, job_title: "Mall kiosk" };
    serve(() => [STRIKE, hidden]);
    show(<NoShowsPage />, "/admin/no-shows");
    expect((await screen.findByRole("link", { name: "Kiran P." })).getAttribute("href")).toBe(`/admin/users/${STRIKE.user_id}`);
    expect(screen.getByRole("link", { name: "…000000a1" })).toBeTruthy();
    expect(screen.getByText("the client")).toBeTruthy();
    expect(screen.getByText("a worker")).toBeTruthy();
    const box = screen.getByRole("searchbox", { name: "Person or gig" });
    fireEvent.change(box, { target: { value: " KIOSK " } });
    expect(screen.queryByText("Kiran P.")).toBeNull();
    expect(screen.getByText("1 no-show")).toBeTruthy();
    fireEvent.change(box, { target: { value: "sneha" } });
    expect(screen.getByText("Kiran P.")).toBeTruthy();
    fireEvent.change(box, { target: { value: "nobody" } });
    expect(screen.getByText("Nothing here matches “nobody”.")).toBeTruthy();
  });

  it("reviewers can read but not void", async () => {
    auth.roles = ["reviewer"];
    serve(() => [STRIKE]);
    show(<NoShowsPage />, "/admin/no-shows");
    expect(await screen.findByText("until 15 Dec")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Void…" })).toBeNull();
    expect(screen.getByText(/Only admins can void/)).toBeTruthy();
  });

  it("asks the API for one person's voided no-shows from the address bar", async () => {
    serve(() => [{ ...STRIKE, voided_at: "2026-12-09T08:00:00Z", voided_by: "x", void_note: "mix-up" }]);
    show(<NoShowsPage />, `/admin/no-shows?status=voided&user=${STRIKE.user_id}`);
    expect(await screen.findByText("mix-up")).toBeTruthy();
    expect(calls[0].url).toContain("status=voided");
    expect(calls[0].url).toContain(`user_id=${STRIKE.user_id}`);
    expect(screen.getByRole("button", { name: "Voided" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("explains a conflict instead of failing silently", async () => {
    serve((_url, init) => (init?.method === "POST" ? problem(409, "CONFLICT", "this no-show was already voided") : [STRIKE]));
    show(<NoShowsPage />, "/admin/no-shows");
    fireEvent.click(await screen.findByRole("button", { name: "Void…" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "checked the chat" } });
    fireEvent.click(screen.getByRole("button", { name: "Void no-show" }));
    expect(await screen.findByText(/already voided\. The list was refreshed/)).toBeTruthy();
    expect(screen.queryByRole("form", { name: "Void no-show" })).toBeNull();
  });
});

// ---------------------------------------------------------------- deletions
const req = (over: Partial<DeletionRequestItem>): DeletionRequestItem => ({
  request_id: "r",
  user_id: "00000000-0000-0000-0000-0000000000b1",
  status: "requested",
  requested_at: "2026-12-01T00:00:00Z",
  erase_after: "2099-12-08T00:00:00Z",
  started_at: null,
  completed_at: null,
  steps: {},
  stuck: false,
  held_for: null,
  hold_until: null,
  ...over,
});

describe("Deletions page", () => {
  const rows = [
    req({ request_id: "r1" }),
    req({
      request_id: "r2",
      status: "in_progress",
      stuck: true,
      started_at: "2026-12-08T00:00:00Z",
      steps: { identity: "t", jobs: "t", chat: "t", notifications: "t", safety: "t", media: "t" },
    }),
    req({ request_id: "r3", status: "completed" }),
  ];

  it("says what keeps a deletion waiting", async () => {
    const past = "2026-12-08T00:00:00Z";
    serve(() => [
      req({ request_id: "h1", erase_after: past, held_for: "report" }),
      req({ request_id: "h2", erase_after: past, held_for: "hold", hold_until: "2099-01-01T00:00:00Z" }),
      req({ request_id: "h3" }),
    ]);
    show(<DeletionsPage />, "/admin/deletions?show=held");
    expect(await screen.findByText("a serious report about them is open")).toBeTruthy();
    expect(screen.getByText(/held by an admin, until/)).toBeTruthy();
    expect(screen.getAllByText("on hold")).toHaveLength(2);
    expect(screen.queryByText("waiting for the 7 days to end")).toBeNull();
  });

  it("warns about stuck requests and says what to do", async () => {
    serve(() => rows);
    show(<DeletionsPage />, "/admin/deletions");
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/1 stuck/);
    expect(within(alert).getByRole("link", { name: "Dead letters" }).getAttribute("href")).toBe("/admin/dead-letters");
    // "In progress" = waiting + running, not the completed one
    expect(screen.getAllByRole("row")).toHaveLength(3);
    expect(screen.getByText("reviews")).toBeTruthy(); // the module that didn't finish
    expect(screen.getByText("waiting for the 7 days to end")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Stuck (1)" })).toBeTruthy();
  });

  it("the Stuck tab shows only stuck requests", async () => {
    serve(() => rows);
    show(<DeletionsPage />, "/admin/deletions?show=stuck");
    expect(await screen.findByText("stuck")).toBeTruthy();
    expect(screen.getAllByRole("row")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Stuck" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("asks the API only for completed ones on that tab", async () => {
    serve(() => []);
    show(<DeletionsPage />, "/admin/deletions?show=completed");
    expect(await screen.findByText("No account has been erased yet.")).toBeTruthy();
    await waitFor(() => expect(calls[0].url).toContain("status=completed"));
  });
});
