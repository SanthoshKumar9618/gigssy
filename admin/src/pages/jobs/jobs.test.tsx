// @vitest-environment jsdom
/**
 * Jobs list and one gig's page. What must never happen: cancelling without a reason and a
 * confirm, or offering cancel to a reviewer or on a gig that is over.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JobDetailPage } from "../JobDetailPage";
import { JobsPage } from "../JobsPage";

const api = vi.hoisted(() => ({
  roles: ["admin"],
  asked: [] as unknown[],
  status: "open",
  cancelled: [] as unknown[],
  corrected: [] as unknown[],
  completed: null as string | null,
  hidden: null as string | null,
  refuse: null as Error | null,
}));
const Refused = vi.hoisted(
  () =>
    class extends Error {
      status = 409;
      code = "CONFLICT";
    }
);
vi.mock("../../auth/AuthContext", () => ({
  useAuth: () => ({ state: { status: "authenticated", me: { roles: api.roles } } }),
}));
const job = (n: number) => ({
  job_id: `job-${n}`,
  title: `Gig ${n}`,
  category: "event_staff",
  status: "open",
  area_label: "Indiranagar",
  city_code: "BLR",
  client_id: "client-1",
  client_name: "Priya Sharma",
  urgency: "urgent",
  slots: 3,
  filled_slots: 1,
  applications_count: 0,
  starts_at: "2026-12-24T10:00:00Z",
  created_at: "2026-12-23T04:00:00Z",
});
const detail = (status: string) => ({
  ...job(1),
  status,
  description: "Carry the stage parts.",
  pay_paise: 120000,
  pay_unit: "day",
  pay_note: null,
  ends_at: "2026-12-24T14:00:00Z",
  cancelled_at: null,
  completed_at: api.completed,
  hidden_at: api.hidden,
  applicants: [],
  history: [{ from_status: null, to_status: "open", changed_at: "2026-12-23T04:00:00Z" }],
  staff_actions: [],
});
vi.mock("../../api/client", () => ({
  ApiError: Refused,
  formatPaise: (p: number) => `₹${p / 100}`,
  gigssyWebApi: {
    listAdminJobs: async (f: { cursor?: string; status?: string }) => {
      api.asked.push(f);
      return {
        items: f.cursor ? [job(3)] : [job(1), job(2)],
        next_cursor: f.cursor ? null : "next",
        status_counts: { open: 3, completed: 4 },
      };
    },
    getAdminJob: async () => detail(api.status),
    staffCorrectJob: async (id: string, what: string, reason: string) => {
      if (api.refuse) throw api.refuse;
      api.corrected.push([id, what, reason]);
      if (what === "reopen") [api.status, api.completed] = ["in_progress", null];
      else api.hidden = what === "hide" ? "2026-12-23T05:00:00Z" : null;
      return detail(api.status);
    },
    staffCancelJob: async (id: string, reason: string) => {
      api.cancelled.push({ id, reason });
      return detail("cancelled");
    },
  },
}));

beforeEach(() => {
  api.roles = ["admin"];
  api.asked = [];
  api.status = "open";
  api.cancelled = [];
  api.corrected = [];
  api.completed = null;
  api.hidden = null;
  api.refuse = null;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function open(path: string) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/admin/jobs" element={<JobsPage />} />
          <Route path="/admin/jobs/:jobId" element={<JobDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("Jobs", () => {
  it("shows a count on every tab and loads the next page", async () => {
    open("/admin/jobs");
    expect(await screen.findByText("Showing 2 of 7 jobs")).toBeTruthy();
    const tabs = within(screen.getByRole("group", { name: "Status" })).getAllByRole("button").map((b) => b.textContent);
    expect(tabs).toEqual(["All7", "open3", "filled0", "in progress0", "completed4", "cancelled0", "expired0"]);
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Showing 3 of 7 jobs")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("with a search the total is unknown, so it does not name one", async () => {
    open("/admin/jobs?status=open&q=indira");
    expect(await screen.findByText("2+ jobs found")).toBeTruthy();
    expect(api.asked[0]).toMatchObject({ status: "open", q: "indira" });
  });
});

describe("One gig", () => {
  it("cancels only with a reason and after a confirm", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    open("/admin/jobs/job-1");
    expect(await screen.findByText("1 of 3 filled")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel job…" }));
    const send = () => fireEvent.click(screen.getByRole("button", { name: "Cancel job" }));
    send();
    expect(screen.getByRole("alert").textContent).toMatch(/at least 5/);
    expect(confirm).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: " Duplicate post " } });
    send();
    expect(api.cancelled).toEqual([]);
    confirm.mockReturnValue(true);
    send();
    await waitFor(() => expect(api.cancelled).toEqual([{ id: "job-1", reason: "Duplicate post" }]));
    await waitFor(() => expect(screen.queryByRole("form", { name: "Cancel this job" })).toBeNull());
    expect(screen.queryByRole("button", { name: "Cancel job…" })).toBeNull();
  });

  it("hides a gig and shows it again, each with a reason (A6)", async () => {
    open("/admin/jobs/job-1");
    fireEvent.click(await screen.findByRole("button", { name: "Hide…" }));
    fireEvent.click(screen.getByRole("button", { name: "Hide gig" }));
    expect(screen.getByRole("alert").textContent).toMatch(/at least 5/);
    expect(api.corrected).toEqual([]);
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: " Looks fake " } });
    fireEvent.click(screen.getByRole("button", { name: "Hide gig" }));
    expect(await screen.findByText("hidden")).toBeTruthy();
    expect(api.corrected).toEqual([["job-1", "hide", "Looks fake"]]);
    fireEvent.click(screen.getByRole("button", { name: "Show again…" }));
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "It is real" } });
    fireEvent.click(screen.getByRole("button", { name: "Show gig" }));
    expect(await screen.findByRole("button", { name: "Hide…" })).toBeTruthy();
    expect(screen.queryByText("hidden")).toBeNull();
  });

  it("puts a finished gig back for 48 hours, and says why when it can't (A6)", async () => {
    api.status = "completed";
    api.completed = new Date(Date.now() - 47 * 3_600_000).toISOString();
    api.refuse = new Refused("somebody already rated this gig");
    open("/admin/jobs/job-1");
    fireEvent.click(await screen.findByRole("button", { name: "Not done yet…" }));
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "Pressed by mistake" } });
    fireEvent.click(screen.getByRole("button", { name: "Put it back" }));
    expect((await screen.findByRole("alert")).textContent).toBe("somebody already rated this gig.");
    api.refuse = null;
    fireEvent.click(screen.getByRole("button", { name: "Put it back" }));
    await waitFor(() => expect(api.corrected).toEqual([["job-1", "reopen", "Pressed by mistake"]]));
    cleanup();
    api.status = "completed";
    api.completed = new Date(Date.now() - 49 * 3_600_000).toISOString();
    open("/admin/jobs/job-1");
    await screen.findByRole("heading", { name: "Gig 1" });
    expect(screen.queryByRole("button", { name: "Not done yet…" })).toBeNull();
  });

  it("offers no cancel on a finished gig, or to a reviewer", async () => {
    api.status = "completed";
    open("/admin/jobs/job-1");
    await screen.findByRole("heading", { name: "Gig 1" });
    expect(screen.queryByRole("button", { name: "Cancel job…" })).toBeNull();
    cleanup();
    api.status = "open";
    api.roles = ["reviewer"];
    open("/admin/jobs/job-1");
    expect(await screen.findByText(/Only admins can cancel jobs/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cancel job…" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Hide…" })).toBeNull();
  });
});
