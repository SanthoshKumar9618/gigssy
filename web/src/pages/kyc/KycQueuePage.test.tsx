// @vitest-environment jsdom
/**
 * KYC review with the keyboard. What must never happen: opening ID images (a pii.view audit row)
 * just by moving through the list, approving an ID with a stray key, or deciding the wrong person.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { KycDecision, KycQueueItem, KycSubmissionDetail } from "../../api/types";
import { KycQueuePage } from "../KycQueuePage";

const api = vi.hoisted(() => ({
  queue: [] as unknown[],
  opened: [] as string[],
  decided: [] as Array<{ id: string; decision: unknown }>,
  open: async (_id: string): Promise<unknown> => ({}),
  decide: async (_id: string, _decision: unknown): Promise<unknown> => ({}),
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
      getKycQueue: async () => ({ items: [...api.queue], oldest_age_minutes: 30 }),
      getPublicProfile: async (id: string) => ({ user_id: id, display_name: `Name of ${id}` }),
      openKycSubmission: (id: string) => {
        api.opened.push(id);
        return api.open(id);
      },
      decideKyc: (id: string, decision: unknown) => {
        api.decided.push({ id, decision });
        return api.decide(id, decision);
      },
    },
  };
});

const item = (n: number): KycQueueItem => ({
  submission_id: `submission-${n}`,
  user_id: `user-${n}`,
  id_type: "pan",
  submitted_at: "2026-12-17T04:00:00Z",
  age_minutes: 30,
});
const detail = (id: string): KycSubmissionDetail => ({
  submission_id: id,
  user_id: id.replace("submission", "user"),
  id_type: "pan",
  id_last4: "234F",
  status: "in_review",
  image_urls: { front: `/${id}/front`, selfie: `/${id}/selfie` },
  urls_expire_in_seconds: 60,
});

beforeEach(() => {
  api.queue = [item(1), item(2), item(3)];
  api.opened = [];
  api.decided = [];
  api.open = async (id) => detail(id);
  api.decide = async (id, decision) => {
    api.queue = api.queue.filter((i) => (i as KycQueueItem).submission_id !== id);
    const d = decision as KycDecision;
    return { submission_id: id, status: d.approve ? "approved" : "rejected", reject_reason: d.reject_reason ?? null };
  };
});
afterEach(cleanup);

const key = (k: string, target: Element = document.body) => fireEvent.keyDown(target, { key: k });
const heading = (n: number) => screen.findByRole("heading", { name: `Name of user-${n}` });
const tickAll = () => screen.getAllByRole("checkbox").forEach((box) => fireEvent.click(box));

async function show() {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <KycQueuePage />
      </MemoryRouter>
    </QueryClientProvider>
  );
  await heading(1);
  return client;
}
async function showOpened() {
  const client = await show();
  key("o");
  await screen.findByAltText("ID front");
  return client;
}

describe("KYC review", () => {
  it("moves with J and K without opening any ID images", async () => {
    await show();
    key("j");
    await heading(2);
    key("k");
    await heading(1);
    key("k"); // already the first
    await heading(1);
    expect(api.opened).toEqual([]);
    expect(screen.queryByAltText("ID front")).toBeNull();
    expect(screen.queryByRole("button", { name: /Approve/ })).toBeNull();
  });

  it("opens once, and O does nothing while the images show", async () => {
    await showOpened();
    key("o");
    expect(api.opened).toEqual(["submission-1"]);
  });

  it("approves with A only after all four checks, then moves to the next person, closed", async () => {
    await showOpened();
    key("a");
    expect(api.decided).toEqual([]);
    tickAll();
    key("a");
    await heading(2);
    expect(api.decided).toEqual([{ id: "submission-1", decision: { approve: true } }]);
    expect(api.opened).toEqual(["submission-1"]);
    expect(screen.getByRole("status").textContent).toContain("Approved");
    expect(screen.queryAllByRole("checkbox")).toEqual([]);
  });

  it("R goes to the reasons first, then rejects; typing in the note triggers nothing", async () => {
    await showOpened();
    key("r");
    expect(api.decided).toEqual([]);
    expect((document.activeElement as HTMLInputElement).name).toBe("reject-reason");

    tickAll();
    fireEvent.click(screen.getByLabelText("Other (add a note)"));
    const note = screen.getByLabelText("Note for the audit trail");
    key("r"); // "Other" needs a note
    expect(document.activeElement).toBe(note);
    fireEvent.change(note, { target: { value: "wrong person" } });
    for (const k of ["a", "r", "j"]) key(k, note);
    expect(api.decided).toEqual([]);

    key("r");
    await heading(2);
    expect(api.decided).toEqual([
      { id: "submission-1", decision: { approve: false, reject_reason: "other", note: "wrong person" } },
    ]);
  });

  it("leaves browser shortcuts and held keys alone", async () => {
    await showOpened();
    tickAll();
    fireEvent.keyDown(document.body, { key: "a", ctrlKey: true });
    fireEvent.keyDown(document.body, { key: "a", repeat: true });
    expect(api.decided).toEqual([]);
  });

  it("Hide now hides the images but keeps the decision; opening again is another view", async () => {
    await showOpened();
    tickAll();
    fireEvent.click(screen.getByRole("button", { name: "Hide now" }));
    expect(screen.queryByAltText("ID front")).toBeNull();
    expect((screen.getByRole("button", { name: /Approve/ }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /Open again/ }));
    await screen.findByAltText("ID front");
    expect(api.opened).toEqual(["submission-1", "submission-1"]);
  });

  it("drops a slow answer for someone who is no longer selected", async () => {
    let answer: (d: KycSubmissionDetail) => void = () => {};
    api.open = () => new Promise((resolve) => (answer = resolve));
    await show();
    key("o");
    await waitFor(() => expect(api.opened).toEqual(["submission-1"]));
    key("j");
    await heading(2);
    answer(detail("submission-1"));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByAltText("ID front")).toBeNull();
  });

  it("keeps the opened person on screen when a refresh drops them, and explains the 409", async () => {
    const { ApiError } = (await import("../../api/client")) as unknown as {
      ApiError: new (code: string, status: number, message: string) => Error;
    };
    const client = await showOpened();
    api.queue = [item(2), item(3)];
    await client.refetchQueries({ queryKey: ["admin", "kyc-queue"] });
    await waitFor(() =>
      expect(within(screen.getByRole("region", { name: "Queue" })).getAllByRole("button")).toHaveLength(2)
    );
    await heading(1);

    api.decide = async () => {
      throw new ApiError("conflict", 409, "Already decided");
    };
    tickAll();
    key("a");
    await heading(2);
    expect(screen.getByRole("alert").textContent).toContain("Another reviewer may have decided it");
    expect(api.decided.map((d) => d.id)).toEqual(["submission-1"]);
  });

  it("says so when the queue is empty", async () => {
    api.queue = [];
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <KycQueuePage />
        </MemoryRouter>
      </QueryClientProvider>
    );
    await screen.findByText("Queue clear: nothing to review.");
  });
});

describe("K3: a hosted (DigiLocker) check in the review queue", () => {
  const hostedItem = (n: number): KycQueueItem => ({ ...item(n), method: "hosted", id_type: null });
  const hostedDetail = (id: string): KycSubmissionDetail => ({
    ...detail(id),
    id_type: null,
    id_last4: null,
    method: "hosted",
    provider: "mock",
    submitted_at: "2026-12-17T04:00:00Z",
    image_urls: {},
    face_match_limits: { auto_approve: 80, auto_reject: 50 },
    checks: [
      { check_type: "digilocker", status: "passed", score: null, result_code: null },
      { check_type: "liveness", status: "passed", score: 95, result_code: "LIVE" },
      { check_type: "face_match", status: "passed", score: 66, result_code: "FACE_LOW" },
    ],
  });

  beforeEach(() => {
    api.queue = [hostedItem(1)];
    api.open = async (id) => hostedDetail(id);
  });

  it("labels the row DigiLocker and keeps the results hidden until opened", async () => {
    await show();
    expect(screen.getAllByText("DigiLocker").length).toBeGreaterThan(0);
    expect(screen.queryByRole("table", { name: "Check results" })).toBeNull();
    expect(api.opened).toEqual([]);
  });

  it("shows each check with its score and provider code, and why a person decides", async () => {
    await show();
    key("o");
    const table = await screen.findByRole("table", { name: "Check results" });
    const rows = within(table).getAllByRole("row").slice(1).map((r) => r.textContent);
    expect(rows).toEqual([
      "DigiLocker documentpassed––",
      "Live selfie (liveness)passed95LIVE",
      "Face match with the document photopassed66FACE_LOW",
    ]);
    expect(screen.getByRole("note").textContent).toContain("Face match 66 is between 50 and 80");
    expect(screen.getByText("mock")).toBeTruthy();
    expect(screen.queryByText(/images hide in/)).toBeNull();
    expect(api.opened).toEqual(["submission-1"]);
  });

  it("approves only after both hosted checks are ticked", async () => {
    await show();
    key("o");
    await screen.findByRole("table", { name: "Check results" });
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
    expect(screen.getByText("Tick all 2 checks to approve.")).toBeTruthy();
    key("a");
    expect(api.decided).toEqual([]);
    tickAll();
    key("a");
    await waitFor(() => expect(api.decided).toEqual([{ id: "submission-1", decision: { approve: true } }]));
  });

  it("offers the hosted reasons when rejecting", async () => {
    await show();
    key("o");
    await screen.findByRole("table", { name: "Check results" });
    fireEvent.click(screen.getByLabelText("Liveness failed"));
    expect(screen.queryByLabelText("Blurry")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Reject/ }));
    await waitFor(() =>
      expect(api.decided).toEqual([
        { id: "submission-1", decision: { approve: false, reject_reason: "liveness_failed", note: undefined } },
      ])
    );
  });
});
