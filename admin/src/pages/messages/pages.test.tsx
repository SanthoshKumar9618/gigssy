// @vitest-environment jsdom
/** Announcements and the "To decide" list. What must never happen: approving your own text. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Announcement, Decision } from "../../api/types";
import { AnnouncementsPage } from "../AnnouncementsPage";
import { DecisionsPage } from "../DecisionsPage";
import { audienceText, decideAt, waited } from "./logic";

const api = vi.hoisted(() => ({
  roles: ["admin"],
  announcements: [] as unknown[],
  decisions: [] as unknown[],
  did: [] as unknown[],
  fail: null as string | null,
}));
vi.mock("../../auth/AuthContext", () => ({
  useAuth: () => ({ state: { status: "authenticated", me: { user_id: "me", roles: api.roles } } }),
}));
vi.mock("../../api/client", () => {
  class ApiError extends Error {
    status = 409;
    code = "CONFLICT";
  }
  const act = (name: string) => async (...a: unknown[]) => {
    api.did.push([name, ...a]);
    if (api.fail) throw new ApiError(api.fail);
    return {};
  };
  return {
    ApiError,
    gigssyWebApi: {
      getMeta: async () => ({ cities: [{ code: "BLR", name: "Bengaluru", is_live: true }, { code: "OLD", name: "Closed", is_live: false }] }),
      listAnnouncements: async () => api.announcements,
      getAudience: async (f: { city?: string }) => ({ people: f.city === "BLR" ? 12 : 40 }),
      askAnnouncement: act("ask"),
      decideAnnouncement: act("decide"),
      stopAnnouncement: act("stop"),
      listDecisions: async () => api.decisions,
      takeDecision: act("take"),
      giveBackDecision: act("back"),
    },
  };
});

const announcement = (more: Partial<Announcement>): Announcement => ({
  announcement_id: "a1", title: "Power cut", body: "It works again.", city_code: "BLR", city_name: "Bengaluru", role: null, push: false,
  status: "requested", requested_by: "bea", requested_by_name: "Bea", requested_at: "2026-12-31T04:00:00Z", decided_by: null,
  decided_by_name: null, decided_at: null, people: 0, finished_at: null, ...more,
});
const decision = (more: Partial<Decision>): Decision => ({
  queue: "report", item_id: "r1", person_id: "u1", person_name: "Ravi", since: "2026-12-31T04:00:00Z", about: "fraud", asked_by: null,
  asked_by_name: null, owner_id: null, owner_name: null, ...more,
});
function show(page: ReactNode) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>{page}</MemoryRouter>
    </QueryClientProvider>
  );
}
beforeEach(() => {
  Object.assign(api, { roles: ["admin"], announcements: [], decisions: [], did: [], fail: null });
});
afterEach(cleanup);

it("counts who gets it, shows it first, and sends nothing by itself", async () => {
  show(<AnnouncementsPage />);
  expect(await screen.findByText("Goes to 40 people.")).toBeTruthy();
  await screen.findByRole("option", { name: "Bengaluru" });
  expect(screen.queryByRole("option", { name: "Closed" })).toBeNull();
  fireEvent.change(screen.getByLabelText("City"), { target: { value: "BLR" } });
  expect(await screen.findByText("Goes to 12 people.")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Power cut" } });
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: "It works again." } });
  expect(within(screen.getByLabelText("Preview")).getByText("It works again.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Ask another admin to approve" }));
  expect(await screen.findByText(/Nothing is sent until another admin/)).toBeTruthy();
  expect(api.did).toEqual([["ask", { title: "Power cut", body: "It works again.", city_code: "BLR", role: null, push: false }]]);
});

it("the writer can only take it back; a colleague approves", async () => {
  api.announcements = [announcement({ requested_by: "me" })];
  show(<AnnouncementsPage />);
  expect(await screen.findByRole("button", { name: "Take back" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Approve and send" })).toBeNull();
  cleanup();
  api.announcements = [announcement({}), announcement({ announcement_id: "a2", status: "sending", people: 300 })];
  api.fail = "at most 2 announcements a day; approve it tomorrow";
  show(<AnnouncementsPage />);
  fireEvent.click(await screen.findByRole("button", { name: "Approve and send" }));
  expect(await screen.findByText(/at most 2 announcements a day/)).toBeTruthy();
  api.fail = null;
  fireEvent.click(screen.getByRole("button", { name: "Stop sending" }));
  await waitFor(() => expect(api.did).toEqual([["decide", "a1", true], ["stop", "a2"]]));
});

it("lists what waits, takes it, and leaves your own request to a colleague", async () => {
  api.decisions = [
    decision({}),
    decision({ queue: "refund", item_id: "f1", asked_by: "me", about: "goodwill" }),
    decision({ queue: "case", item_id: "c1", about: "not_paid", owner_id: "bea", owner_name: "Bea" }),
  ];
  show(<DecisionsPage />);
  expect(await screen.findByText("Another admin decides")).toBeTruthy();
  expect(screen.getAllByRole("link", { name: "Open" }).map((l) => l.getAttribute("href"))).toEqual([
    "/admin/reports?user=u1",
    "/admin/disputes?user=u1",
  ]);
  fireEvent.click(screen.getByRole("button", { name: "I'm on it" }));
  await waitFor(() => expect(api.did).toEqual([["take", "report", "r1"]]));
  fireEvent.click(screen.getByRole("button", { name: "Mine" }));
  expect(screen.getByText("You have nothing open.")).toBeTruthy();
});

it("says so when a colleague was faster", async () => {
  api.decisions = [decision({})];
  api.fail = "a colleague already has this one";
  show(<DecisionsPage />);
  fireEvent.click(await screen.findByRole("button", { name: "I'm on it" }));
  expect(await screen.findByText("a colleague already has this one.")).toBeTruthy();
});

it("words and links", () => {
  expect(audienceText("freelancer", "Bengaluru")).toBe("Workers in Bengaluru");
  expect(audienceText(null, null)).toBe("Everyone in every city");
  expect(decideAt({ queue: "announcement", person_id: null })).toBe("/admin/announcements");
  const now = Date.parse("2026-12-31T10:00:00Z");
  expect(["2026-12-31T09:15:00Z", "2026-12-30T10:00:00Z", "2026-12-28T10:00:00Z"].map((t) => waited(t, now))).toEqual(["45 min", "24 h", "3 days"]);
});
