// @vitest-environment jsdom
/** Step 6.10: what each page says, what it sends, and that an unknown number is never shown as 0. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Boosts, Feedback, Growth, Rules, Signal, SystemHealth } from "../../api/types";
import { BoostsPage } from "../BoostsPage";
import { FeedbackPage } from "../FeedbackPage";
import { GrowthPage } from "../GrowthPage";
import { SettingsPage } from "../SettingsPage";
import { SignalsPage } from "../SignalsPage";
import { SystemHealthPage } from "../SystemHealthPage";
import { backNextMonth, growthCsv, ratio, serviceRows, share, signalLink, signalText, stars } from "./logic";

const auth = vi.hoisted(() => ({ roles: ["admin"] }));
vi.mock("../../auth/AuthContext", () => ({
  useAuth: () => ({ state: { status: "authenticated", me: { user_id: "boss", roles: auth.roles } } }),
}));
const saved = vi.hoisted(() => vi.fn());
vi.mock("../../components/download", () => ({ downloadCsv: saved }));

let calls: Array<{ method: string; path: string; body: unknown }> = [];
function serve(answer: (path: string, method: string) => unknown) {
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    const method = init?.method ?? "GET";
    calls.push({ method, path: u.pathname + u.search, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const body = answer(u.pathname, method);
    if (body instanceof Response) return body;
    return new Response(body === undefined ? null : JSON.stringify(body), { status: body === undefined ? 204 : 200 });
  });
}
const refused = (status: number, code: string, detail: string) =>
  new Response(JSON.stringify({ type: "about:blank", title: code, status, code, detail }), { status });

function show(ui: ReactNode, path = "/") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}
const tile = (name: string) => screen.getByRole("group", { name }).textContent;

beforeEach(() => {
  calls = [];
  auth.roles = ["admin"];
  saved.mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------- health
const HEALTH: SystemHealth = {
  checked_at: "2026-12-24T07:00:00Z",
  api_started_at: "2026-12-24T05:00:00Z",
  release: null,
  health: {
    database_ms: 4.2,
    schema_revision: "0031_rating_moderation",
    workers_running: 1,
    worker_last_seen_seconds: 12,
    outbox_waiting: 3,
    outbox_oldest_seconds: 12,
    dead_letters: 1,
    last_payment_message_at: null,
    last_code_at: "2026-12-24T06:00:00Z",
    last_push_at: null,
  },
  integrations: [
    { key: "payments", provider: "fake", state: "test" },
    { key: "codes", provider: "msg91", state: "live" },
    { key: "id_check", provider: "none", state: "off" },
  ],
};

describe("System health", () => {
  it("shows what was measured and which services are set up", async () => {
    serve(() => HEALTH);
    show(<SystemHealthPage />);
    const payments = (await screen.findByText("Payments (fake)")).closest("tr")!;
    expect(within(payments).getByText("Test mode")).toBeTruthy();
    expect(within(payments).getByText("never used")).toBeTruthy();
    expect(within(screen.getByText("ID check").closest("tr")!).getByText("Not set up")).toBeTruthy();
    expect(tile("Events waiting")).toBe("Events waiting3oldest 12 s");
    expect(tile("Failed events")).toContain("1");
  });

  it("says the worker is down when it is quiet or was never seen, and the database slow", () => {
    const rows = (seconds: number | null, ms = 4) =>
      serviceRows({ ...HEALTH, health: { ...HEALTH.health, worker_last_seen_seconds: seconds, database_ms: ms } }, String);
    expect(rows(12)[2].status).toBe("Healthy");
    expect(rows(500)[2]).toMatchObject({ status: "Not running", tone: "coral" });
    expect(rows(null)[2]).toMatchObject({ status: "Not running", note: "never seen" });
    expect(rows(12, 350)[1].status).toBe("Slow");
  });

  it("shows no numbers when the API can't answer", async () => {
    serve(() => refused(500, "INTERNAL", "boom"));
    show(<SystemHealthPage />);
    expect((await screen.findByRole("alert")).textContent).toContain("INTERNAL");
    expect(screen.queryByRole("table")).toBeNull();
  });
});

// ---------------------------------------------------------------- settings
const RULES: Rules = {
  no_show_limit: 2,
  no_show_window_days: 30,
  apply_pause_days: 7,
  auto_hide_reporters: 3,
  auto_hide_window_hours: 24,
  kyc_image_seconds: 60,
  rating_window_hours: 72,
  default_alert_km: 5,
  draft_days: 30,
  deletion_undo_days: 7,
  terms_version: "2026-12-24",
  min_app_version: "1.0.0",
  code_channel: "email",
  support_email: null,
  support_phone: null,
  support_reply_hours: null,
};

it("Settings shows the rules in force, says what isn't set, and offers no Change button", async () => {
  serve(() => RULES);
  show(<SettingsPage />);
  const pause = (await screen.findByText("Apply pause")).closest("tr")!;
  expect(within(pause).getByText("7 days")).toBeTruthy();
  expect(screen.getAllByText("Not set")).toHaveLength(3);
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.getByRole("link", { name: "Plans and GST" }).getAttribute("href")).toBe("/admin/plan");
});

// ---------------------------------------------------------------- boosts
const BOOSTS: Boosts = {
  summary: {
    running: 1,
    ended: 9,
    refunded: 0,
    month_count: 5,
    month_paid_paise: 24500,
    month_refunded_paise: 0,
    month_started: 5,
    month_hired: 4,
  },
  items: [
    {
      order_id: "o1",
      job_id: "j1",
      job_title: "Stage crew",
      category: "event_staff",
      client_id: "c1",
      client_name: "Priya",
      tier: "urgent",
      state: "running",
      paid_at: "2026-12-22T05:00:00Z",
      starts_at: "2026-12-22T05:00:00Z",
      ends_at: "2026-12-22T10:00:00Z",
      amount_paise: 4900,
      refunded_paise: 0,
      alerted: 38,
      applied: 3,
      hired: false,
    },
  ],
};

describe("Boosts", () => {
  it("shows the month and each boost, and asks for the tab that is open", async () => {
    serve(() => BOOSTS);
    show(<BoostsPage />);
    const row = (await screen.findByRole("link", { name: "Stage crew" })).closest("tr")!;
    expect(row.textContent).toContain("event staff");
    expect(within(row).getByText("38")).toBeTruthy();
    expect(tile("Hired after a boost")).toBe("Hired after a boost80%4 of 5 this month");
    fireEvent.click(screen.getByRole("button", { name: /Refunded/ }));
    await waitFor(() => expect(calls.at(-1)?.path).toBe("/admin/v1/boosts?state=refunded&limit=100&offset=0"));
  });

  it("has a dash for the share when no boost ran this month", () => {
    expect(share(0, 0)).toBe("—");
    expect(share(0, 3)).toBe("0%");
  });
});

// ---------------------------------------------------------------- growth
const GROWTH: Growth = {
  people: 412,
  applied_30d: 31,
  posted_30d: 10,
  started_30d: 8,
  filled_30d: 7,
  months: [
    { month: "2026-12-01", partial: true, new_people: 86, jobs_posted: 61, back_pct: [] },
    { month: "2026-11-01", partial: false, new_people: 40, jobs_posted: 30, back_pct: [null] },
    { month: "2026-10-01", partial: false, new_people: 20, jobs_posted: 12, back_pct: [62, null] },
  ],
  demand: [["Event staff", 24]],
};

describe("Growth", () => {
  it("shows people, who came back, and unfinished months as a dash", async () => {
    serve(() => GROWTH);
    show(<GrowthPage />);
    const table = await screen.findByRole("table", { name: "Who came back, by the month they joined" });
    const [, dec, nov, oct] = within(table).getAllByRole("row");
    expect(dec.textContent).toBe("Dec 2686——");
    expect(nov.textContent).toBe("Nov 2640——");
    expect(oct.textContent).toBe("Oct 262062%—");
    expect(tile("Workers : clients")).toContain("3.1 : 1");
    expect(tile("Back next month")).toContain("Oct 26 joiners");
    expect(tile("Gigs filled")).toContain("88%");
    fireEvent.click(screen.getByRole("button", { name: "12 months" }));
    await waitFor(() => expect(calls.at(-1)?.path).toBe("/admin/v1/growth?months=12"));
  });

  it("the file has the oldest month first and empty cells for what isn't known", async () => {
    expect(growthCsv(GROWTH).split("\r\n").slice(0, 3)).toEqual([
      "month_ist,complete_month,new_people,gigs_posted,back_month1_pct,back_month2_pct",
      "2026-10,true,20,12,62,",
      "2026-11,true,40,30,,",
    ]);
    serve(() => GROWTH);
    show(<GrowthPage />);
    await screen.findByText("412");
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    expect(saved).toHaveBeenCalledWith("gigssy-growth-2026-12.csv", growthCsv(GROWTH));
  });

  it("claims nothing without data, and asks nothing for a reviewer", () => {
    expect(ratio(5, 0)).toBe("—");
    expect(backNextMonth({ ...GROWTH, months: GROWTH.months.slice(0, 2) })).toBeNull();
    auth.roles = ["reviewer"];
    serve(() => GROWTH);
    show(<GrowthPage />);
    expect(screen.getByRole("alert").textContent).toBe("Only admins can see growth.");
    expect(calls).toEqual([]);
  });
});

// ---------------------------------------------------------------- signals
const SIGNAL: Signal = {
  kind: "fee_bypass",
  severity: "high",
  user_id: "u1",
  display_name: "Arjun",
  account_status: "active",
  count: 2,
  out_of: null,
  last_at: "2026-12-22T07:00:00Z",
};

describe("Fraud signals", () => {
  it("dismisses with a reason and reads the list again", async () => {
    let items = [SIGNAL];
    serve((_, method) => {
      if (method === "POST") {
        items = [];
        return undefined;
      }
      return { numbers: { open_signals: 1, fee_bypass_reports_7d: 2, hidden_by_rule: 0 }, items };
    });
    show(<SignalsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Dismiss the signal about Arjun" }));
    const send = screen.getByRole("button", { name: "Dismiss this signal" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Why is this harmless/), { target: { value: " Spoke to both " } });
    fireEvent.click(send);
    await screen.findByText("No open signals.");
    expect(calls.find((c) => c.method === "POST")).toEqual({
      method: "POST",
      path: "/admin/v1/signals/fee_bypass/u1/dismiss",
      body: { note: "Spoke to both" },
    });
    expect(screen.getByRole("status").textContent).toContain("Dismissed for Arjun");
  });

  it("says why it was refused; a reviewer can only read", async () => {
    serve((_, method) =>
      method === "POST"
        ? refused(403, "FORBIDDEN", "this signal is about you; another admin has to look at it")
        : { numbers: { open_signals: 1, fee_bypass_reports_7d: 2, hidden_by_rule: 0 }, items: [SIGNAL] }
    );
    const page = show(<SignalsPage />);
    fireEvent.click(await screen.findByRole("button", { name: /Dismiss the signal/ }));
    fireEvent.change(screen.getByLabelText(/Why is this harmless/), { target: { value: "Fine" } });
    fireEvent.click(screen.getByRole("button", { name: "Dismiss this signal" }));
    expect((await screen.findByRole("alert")).textContent).toContain("about you");
    page.unmount();
    auth.roles = ["reviewer"];
    show(<SignalsPage />);
    await screen.findByText("Arjun");
    expect(screen.queryByRole("button", { name: /Dismiss the signal/ })).toBeNull();
  });

  it("words every kind and links to its evidence", () => {
    const missed: Signal = { ...SIGNAL, kind: "unlock_no_show", count: 2, out_of: 4 };
    const cancels: Signal = { ...SIGNAL, kind: "cancels_after_unlock", count: 3, out_of: 4 };
    expect(signalText(SIGNAL).detail).toBe("Reported by 2 different people in 30 days");
    expect(signalText(missed).detail).toBe("2 no-shows after an unlock in 30 days (4 contacts unlocked)");
    expect(signalText(cancels).detail).toBe("3 of 4 gigs cancelled after an unlock, 30 days");
    expect([SIGNAL, missed, cancels].map((s) => signalLink(s).to)).toEqual([
      "/admin/reports?user=u1",
      "/admin/no-shows?user=u1",
      "/admin/users/u1",
    ]);
  });
});

// ---------------------------------------------------------------- feedback
const RATING: Feedback = {
  rating_id: "r1",
  job_id: "j1",
  job_title: "Ushers for a wedding",
  job_status: "completed",
  rater_id: "a",
  rater_name: "Kiran",
  ratee_id: "b",
  ratee_name: "Sneha",
  stars: 1,
  comment: "Call me on 98******21",
  created_at: "2026-12-04T07:00:00Z",
  flags: ["contact"],
  moderation: null,
  moderated_by_name: null,
  moderated_at: null,
  rater_no_shows_30d: 2,
  rater_given: 3,
  rater_given_avg: 1,
  ratee_avg: 4.8,
  ratee_count: 9,
};

describe("Feedback", () => {
  it("hides a rating only with a decision and a reason", async () => {
    serve((_, method) => (method === "PUT" ? { rating_id: "r1", decision: "comment_hidden" } : [RATING]));
    show(<FeedbackPage />);
    fireEvent.click(await screen.findByRole("button", { name: /Kiran → Sneha/ }));
    expect(screen.getByText("2 in 30 days")).toBeTruthy();
    expect(screen.getByText("4.8 from 9")).toBeTruthy();
    const confirm = screen.getByRole("button", { name: "Confirm" }) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "Phone number" } });
    expect(confirm.disabled).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: /Hide the comment/ }));
    fireEvent.click(confirm);
    expect((await screen.findByRole("status")).textContent).toContain("The stars still count");
    expect(calls.find((c) => c.method === "PUT")).toEqual({
      method: "PUT",
      path: "/admin/v1/ratings/r1/moderation",
      body: { decision: "comment_hidden", note: "Phone number" },
    });
  });

  it("opens the tab and person from the address; a decision can be taken back but not repeated", async () => {
    serve(() => [{ ...RATING, moderation: "hidden", moderated_by_name: "Asha", moderated_at: "2026-12-05T07:00:00Z" }]);
    show(<FeedbackPage />, "/?tab=hidden&user=a");
    fireEvent.click(await screen.findByRole("button", { name: /Kiran → Sneha/ }));
    expect(calls[0].path).toBe("/admin/v1/feedback?tab=hidden&limit=100&offset=0&user_id=a");
    expect((screen.getByRole("radio", { name: /Hide the whole rating/ }) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole("radio", { name: /Keep as is/ }) as HTMLInputElement).disabled).toBe(false);
    expect(screen.getByText(/Hidden by Asha/)).toBeTruthy();
  });

  it("a reviewer reads without a form", async () => {
    auth.roles = ["reviewer"];
    serve(() => [RATING]);
    show(<FeedbackPage />);
    fireEvent.click(await screen.findByRole("button", { name: /Kiran → Sneha/ }));
    expect(screen.queryByRole("radio")).toBeNull();
    expect(stars(2)).toBe("★★☆☆☆");
  });
});
