// @vitest-environment jsdom
/** UI tests for F5.3 weekly metrics: real API client, only fetch is faked. */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WeekMetrics, WeeklyMetrics } from "../../api/types";
import { MetricsPage } from "../MetricsPage";

const auth = vi.hoisted(() => ({ roles: ["admin"] as string[] }));
vi.mock("../../auth/AuthContext", () => ({
  useAuth: () => ({ state: { status: "authenticated", me: { roles: auth.roles, display_name: "Test Staff" } } }),
}));

const week = (start: string, over: Partial<WeekMetrics> = {}): WeekMetrics => ({
  week_start: start,
  partial: false,
  new_freelancers: 3,
  new_clients: 2,
  jobs_posted: 5,
  applications: 9,
  hires: 4,
  unlocks: 2,
  unlock_to_hire_pct: 50,
  median_response_minutes: 42,
  finished: 4,
  no_shows: 1,
  no_show_rate_pct: 25,
  unlock_paid_paise: 9800,
  boost_paid_paise: 0,
  plan_paid_paise: 0,
  ...over,
});
const BODY: WeeklyMetrics = {
  generated_at: "2026-12-09T16:00:00Z",
  timezone: "Asia/Kolkata",
  weeks: [week("2026-12-07", { partial: true }), week("2026-11-30"), week("2026-11-23", { unlocks: 0, unlock_to_hire_pct: null })],
  freelancer_cohorts: [{ week_start: "2026-11-30", size: 10, retention_pct: [40, null, null, null] }],
  client_cohorts: [{ week_start: "2026-11-30", size: 0, retention_pct: [null, null, null, null] }],
};

let urls: string[] = [];
let respond: () => Response = () => new Response(JSON.stringify(BODY), { status: 200, headers: { "Content-Type": "application/json" } });

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <MetricsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  urls = [];
  auth.roles = ["admin"];
  respond = () => new Response(JSON.stringify(BODY), { status: 200, headers: { "Content-Type": "application/json" } });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      urls.push(url);
      return respond();
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Weekly metrics page", () => {
  it("shows each week, marks the current one, and dashes what can't be measured", async () => {
    show();
    const table = await screen.findByRole("table", { name: "Weekly metrics" });
    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(4); // header + 3 weeks
    expect(within(rows[1]).getByText("so far")).toBeTruthy();
    expect(within(rows[2]).getByText("42 min")).toBeTruthy();
    expect(within(rows[2]).getByText("25%")).toBeTruthy();
    expect(within(rows[3]).getAllByText("—").length).toBeGreaterThan(0);
    expect(screen.getByText("2 of 8 full weeks with data")).toBeTruthy();
    expect(urls[0]).toMatch(/\/admin\/v1\/metrics\/weekly\?weeks=12$/);
  });

  it("asks for more weeks when the admin picks them", async () => {
    show();
    await screen.findByRole("table", { name: "Weekly metrics" });
    fireEvent.change(screen.getByLabelText(/Weeks/), { target: { value: "26" } });
    await vi.waitFor(() => expect(urls.at(-1)).toMatch(/weeks=26$/));
  });

  it("shows cohorts; an empty cohort shows dashes", async () => {
    show();
    const free = await screen.findByRole("table", { name: /Freelancer cohorts/ });
    expect(within(free).getByText("40%")).toBeTruthy();
    const clients = screen.getByRole("table", { name: /Client cohorts/ });
    expect(within(clients).getAllByText("—")).toHaveLength(4);
  });

  it("downloads the weekly CSV", async () => {
    const created: Blob[] = [];
    vi.stubGlobal("URL", { ...URL, createObjectURL: (b: Blob) => (created.push(b), "blob:x"), revokeObjectURL: () => {} });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    show();
    await screen.findByRole("table", { name: "Weekly metrics" });
    fireEvent.click(screen.getByRole("button", { name: /Weekly CSV/ }));
    expect(click).toHaveBeenCalled();
    const text = await new Promise<string>((done) => {
      const r = new FileReader();
      r.onload = () => done(String(r.result));
      r.readAsText(created[0]); // jsdom's Blob has no .text()
    });
    expect(text).toMatch(/week_start_ist,complete_week/);
    expect(text).toMatch(/2026-11-30,true,3,2,5,9,4,2,50,42,4,1,25,98\.00,0\.00/);
    click.mockRestore();
  });

  it("non-admins get a clear message and no request is made", async () => {
    auth.roles = ["reviewer"];
    show();
    expect(screen.getByRole("alert").textContent).toMatch(/Only admins/);
    expect(urls).toHaveLength(0);
  });

  it("shows the error when the API refuses", async () => {
    respond = () =>
      new Response(JSON.stringify({ type: "about:blank", title: "X", status: 500, code: "INTERNAL", detail: "boom" }), { status: 500 });
    show();
    expect((await screen.findByRole("alert")).textContent).toMatch(/boom|INTERNAL/);
  });
});
