// @vitest-environment jsdom
/**
 * Police checks. What must never happen: opening a certificate (a pii.view audit row) just by
 * choosing a row, deciding before it was opened, or deciding the wrong person.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PoliceCheckDetail, PoliceQueueItem } from "../../api/types";
import { PoliceChecksPage } from "../PoliceChecksPage";

const api = vi.hoisted(() => ({
  queue: [] as unknown[],
  decidedRows: {} as Record<string, unknown[]>,
  opened: [] as string[],
  decided: [] as Array<{ id: string; body: unknown }>,
  open: async (_id: string): Promise<unknown> => ({}),
  decide: async (_id: string, _body: unknown): Promise<unknown> => ({}),
}));
vi.mock("../../api/client", () => {
  class ApiError extends Error {
    constructor(
      readonly code: string,
      readonly status: number,
      message: string
    ) {
      super(message);
    }
  }
  return {
    ApiError,
    storageUrl: (url: string) => url,
    gigssyWebApi: {
      getPoliceQueue: async () => [...api.queue],
      getDecidedPolice: async (status: string) => api.decidedRows[status] ?? [],
      getUserDetail: async (id: string) => ({ display_name: `Name of ${id}`, kyc_status: "verified" }),
      openPoliceCheck: (id: string) => {
        api.opened.push(id);
        return api.open(id);
      },
      decidePoliceCheck: (id: string, body: unknown) => {
        api.decided.push({ id, body });
        return api.decide(id, body);
      },
    },
  };
});

const item = (n: number, more: Partial<PoliceQueueItem> = {}): PoliceQueueItem => ({
  check_id: `check-${n}`,
  user_id: `user-${n}`,
  display_name: `Name of user-${n}`,
  has_certificate: true,
  requested_at: "2026-12-17T04:00:00Z",
  status: "requested",
  ...more,
});
const detail = (id: string): PoliceCheckDetail => ({
  check_id: id,
  user_id: id.replace("check", "user"),
  status: "requested",
  certificate_url: `/${id}/certificate`,
  urls_expire_in_seconds: 60,
  valid_until: null,
});
const NEXT_YEAR = `${new Date().getFullYear() + 1}-06-10`;

beforeEach(() => {
  api.queue = [item(1), item(2)];
  api.decidedRows = {};
  api.opened = [];
  api.decided = [];
  api.open = async (id) => detail(id);
  api.decide = async (id, body) => {
    api.queue = api.queue.filter((c) => (c as PoliceQueueItem).check_id !== id);
    const b = body as { clear: boolean; valid_until?: string };
    return { check_id: id, status: b.clear ? "cleared" : "rejected", valid_until: b.valid_until ?? null };
  };
});
afterEach(cleanup);

const heading = (n: number) => screen.findByRole("heading", { name: `Name of user-${n}` });
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const row = (n: number) => within(screen.getByRole("region", { name: "Queue" })).getAllByRole("button")[n - 1];
const note = () => screen.getByLabelText(/Note for the audit log/);

async function refusal(message: string) {
  const { ApiError } = (await import("../../api/client")) as unknown as {
    ApiError: new (code: string, status: number, message: string) => Error;
  };
  api.decide = async () => {
    throw new ApiError("conflict", 409, message);
  };
}

async function show() {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <PoliceChecksPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
  await heading(1);
  return client;
}
async function showOpened() {
  const client = await show();
  fireEvent.click(button("Show the certificate"));
  await screen.findByAltText("Police certificate");
  return client;
}

describe("Police checks", () => {
  it("choosing a person opens nothing and offers no decision yet", async () => {
    await show();
    expect(row(2).textContent).toContain("Name of user-2");
    fireEvent.click(row(2));
    await heading(2);
    expect(api.opened).toEqual([]);
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("approves only with a future date, then moves to the next person, closed", async () => {
    await showOpened();
    expect(screen.getByText(/^Image hides in \d+ s$/)).toBeTruthy();
    expect(button("Approve").disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Valid until"), { target: { value: NEXT_YEAR } });
    fireEvent.click(button("Approve"));
    await heading(2);
    expect(api.decided).toEqual([
      { id: "check-1", body: { clear: true, valid_until: NEXT_YEAR, note: undefined } },
    ]);
    expect(api.opened).toEqual(["check-1"]);
    expect(screen.getByRole("status").textContent).toContain(`Approved until ${NEXT_YEAR}`);
    expect(screen.queryByAltText("Police certificate")).toBeNull();
  });

  it("rejects only with a note", async () => {
    await showOpened();
    expect(button("Reject").disabled).toBe(true);
    fireEvent.change(note(), { target: { value: " wrong name " } });
    fireEvent.click(button("Reject"));
    await heading(2);
    expect(api.decided).toEqual([
      { id: "check-1", body: { clear: false, valid_until: undefined, note: "wrong name" } },
    ]);
  });

  it("without a certificate it can only be rejected, with nothing to open", async () => {
    api.queue = [item(1, { has_certificate: false })];
    await show();
    expect(screen.getByText("No certificate was sent with this request.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show the certificate" })).toBeNull();
    expect(button("Approve").disabled).toBe(true);
    fireEvent.change(note(), { target: { value: "nothing sent" } });
    expect(button("Reject").disabled).toBe(false);
  });

  it("Hide now hides it and keeps what was typed; opening again is another view", async () => {
    await showOpened();
    fireEvent.change(note(), { target: { value: "half written" } });
    fireEvent.click(button("Hide now"));
    expect(screen.queryByAltText("Police certificate")).toBeNull();
    fireEvent.click(button("Open again"));
    await screen.findByAltText("Police certificate");
    expect((note() as HTMLTextAreaElement).value).toBe("half written");
    expect(api.opened).toEqual(["check-1", "check-1"]);
  });

  it("drops a slow answer for someone who is no longer selected", async () => {
    let answer: (d: PoliceCheckDetail) => void = () => {};
    api.open = () => new Promise((resolve) => (answer = resolve));
    await show();
    fireEvent.click(button("Show the certificate"));
    await waitFor(() => expect(api.opened).toEqual(["check-1"]));
    fireEvent.click(row(2));
    await heading(2);
    answer(detail("check-1"));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByAltText("Police certificate")).toBeNull();
  });

  it("keeps the opened person when a refresh drops them, and explains the 409", async () => {
    const client = await showOpened();
    api.queue = [item(2)];
    await client.refetchQueries({ queryKey: ["admin", "police-queue"] });
    await waitFor(() =>
      expect(within(screen.getByRole("region", { name: "Queue" })).getAllByRole("button")).toHaveLength(1)
    );
    await heading(1);
    await refusal("Already decided");
    fireEvent.change(note(), { target: { value: "wrong name" } });
    fireEvent.click(button("Reject"));
    await heading(2);
    expect(screen.getByRole("alert").textContent).toContain("Another reviewer may have decided it");
  });

  it("your own check stays in the list for another reviewer", async () => {
    await showOpened();
    await refusal("reviewers cannot decide their own police check");
    fireEvent.change(note(), { target: { value: "wrong name" } });
    fireEvent.click(button("Reject"));
    expect((await screen.findByRole("alert")).textContent).toContain("another reviewer has to decide it");
    await heading(1);
    expect(within(screen.getByRole("region", { name: "Queue" })).getAllByRole("button")).toHaveLength(2);
  });
});

describe("Police checks: the decided lists", () => {
  it("lists approved, rejected and expired ones without opening a certificate", async () => {
    const done = (n: number, status: string) => ({
      check_id: `done-${n}`,
      user_id: `person-${n}`,
      display_name: `Decided ${n}`,
      status,
      valid_until: status === "rejected" ? null : "2027-06-10",
      reviewer_note: status === "rejected" ? "Wrong person" : null,
      reviewer_id: "staff-1",
      reviewer_name: "Ravi Reviewer",
      requested_at: "2026-12-17T04:00:00Z",
      decided_at: "2026-12-17T05:00:00Z",
    });
    api.decidedRows = { cleared: [done(1, "cleared")], rejected: [done(2, "rejected")], expired: [done(3, "expired")] };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <PoliceChecksPage />
        </MemoryRouter>
      </QueryClientProvider>
    );
    const panel = within(screen.getByRole("region", { name: "Decided" }));
    expect(await panel.findByRole("link", { name: "Decided 1" })).toBeTruthy();
    expect(panel.getByText("10 Jun 2027")).toBeTruthy();
    fireEvent.click(panel.getByRole("button", { name: "Rejected" }));
    expect(await panel.findByText("Wrong person")).toBeTruthy();
    fireEvent.click(panel.getByRole("button", { name: "Expired" }));
    expect(await panel.findByRole("link", { name: "Decided 3" })).toBeTruthy();
    expect(api.opened).toEqual([]);
  });
});
