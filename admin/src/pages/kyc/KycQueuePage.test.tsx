// @vitest-environment jsdom
/**
 * KYC review with the keyboard. What must never happen: opening ID images (a pii.view audit row)
 * just by moving through the list, approving an ID with a stray key, or deciding the wrong person.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DecidedKyc, KycDecision, KycQueueItem, KycSubmissionDetail } from "../../api/types";
import { KycQueuePage } from "../KycQueuePage";

const api = vi.hoisted(() => ({
  queue: [] as unknown[],
  approved: [] as unknown[],
  rejected: [] as unknown[],
  pages: [] as string[],
  opened: [] as string[],
  decided: [] as Array<{ id: string; decision: unknown }>,
  revoked: [] as unknown[],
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
      getDecidedKyc: async (status: "approved" | "rejected", limit: number, offset: number) => {
        api.pages.push(`${status} ${offset}`);
        return api[status].slice(offset, offset + limit);
      },
      getPublicProfile: async (id: string) => ({ user_id: id, display_name: `Name of ${id}` }),
      openKycSubmission: (id: string) => {
        api.opened.push(id);
        return api.open(id);
      },
      revokeKyc: async (id: string, body: unknown) => {
        api.revoked.push({ id, body });
        api.approved = [];
        return {};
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
  display_name: `Name of user-${n}`,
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
  api.approved = [];
  api.rejected = [];
  api.pages = [];
  api.opened = [];
  api.decided = [];
  api.revoked = [];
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
    expect(screen.queryByRole("button", { name: /^Approve(?!d)/ })).toBeNull();
  });

  it("shows the profile name in the check, and counts down to hiding the images", async () => {
    await showOpened();
    expect(screen.getByLabelText("The name on the ID matches the profile: Name of user-1")).toBeTruthy();
    expect(screen.getByText(/^Images hide in \d+ s$/)).toBeTruthy();
  });

  it("lists people by name, and by id once they are hidden", async () => {
    api.queue = [item(1), { ...item(2), display_name: null }];
    await show();
    const rows = within(screen.getByRole("region", { name: "Queue" })).getAllByRole("button");
    expect(rows[0].textContent).toContain("Name of user-1");
    expect(rows[0].textContent).toContain("PAN");
    expect(rows[1].textContent).toContain("…user-2");
  });

  it("opens once, and O does nothing while the images show", async () => {
    await showOpened();
    key("o");
    expect(api.opened).toEqual(["submission-1"]);
  });

  it("approves with A only after every check, then moves to the next person, closed", async () => {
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
    const note = screen.getByLabelText(/Note for the audit trail/);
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
    expect((screen.getByRole("button", { name: /^Approve(?!d)/ }) as HTMLButtonElement).disabled).toBe(false);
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

const decided = (n: number, more: Partial<DecidedKyc> = {}): DecidedKyc => ({
  submission_id: `done-${n}`,
  user_id: `person-${n}`,
  display_name: `Decided ${n}`,
  id_type: "pan",
  method: "manual",
  status: "approved",
  reject_reason: null,
  reviewer_note: null,
  decided_by: "staff",
  reviewer_id: "staff-1",
  reviewer_name: "Ravi Reviewer",
  submitted_at: "2026-12-17T04:00:00Z",
  decided_at: "2026-12-17T05:00:00Z",
  ...more,
});
const panel = () => within(screen.getByRole("region", { name: "Decided" }));

describe("KYC: the decided lists", () => {
  it("shows approved people with who decided, also when the queue is empty, and opens no images", async () => {
    api.approved = [decided(1), decided(2, { reviewer_id: null, reviewer_name: null, decided_by: "auto", method: "hosted" })];
    api.queue = [];
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <KycQueuePage />
        </MemoryRouter>
      </QueryClientProvider>
    );
    const link = await panel().findByRole("link", { name: "Decided 1" });
    expect(link.getAttribute("href")).toBe("/admin/users/person-1");
    expect(panel().getByText("Ravi Reviewer")).toBeTruthy();
    expect(panel().getByText("Automatic check")).toBeTruthy();
    expect(await screen.findByText("Queue clear: nothing to review.")).toBeTruthy();
    expect(api.opened).toEqual([]);
  });

  it("the Rejected tab shows the reason and the note", async () => {
    api.rejected = [decided(3, { status: "rejected", reject_reason: "blurry", reviewer_note: "Can't read the name" })];
    await show();
    expect(await panel().findByText("Nobody has been approved yet.")).toBeTruthy();
    fireEvent.click(panel().getByRole("button", { name: "Rejected" }));
    expect(await panel().findByText("Blurry")).toBeTruthy();
    expect(panel().getByText("Can't read the name")).toBeTruthy();
  });

  it("a person just approved appears in the list at once", async () => {
    await showOpened();
    api.approved = [decided(1)];
    tickAll();
    fireEvent.click(screen.getByRole("button", { name: /^Approve(?!d)/ }));
    expect(await panel().findByRole("link", { name: "Decided 1" })).toBeTruthy();
  });

  it("an approval can be taken back, with a reason and a note", async () => {
    api.approved = [decided(1)];
    await show();
    fireEvent.click(await panel().findByRole("button", { name: "Remove verification of Decided 1" }));
    const send = panel().getByRole("button", { name: "Remove verification" }) as HTMLButtonElement;
    fireEvent.change(panel().getByLabelText("Reason the user will see"), { target: { value: "tampered" } });
    expect(send.disabled).toBe(true); // the note is needed too
    fireEvent.change(panel().getByLabelText("Note for staff"), { target: { value: "edited photo" } });
    fireEvent.click(send);
    expect(await panel().findByText("Nobody has been approved yet.")).toBeTruthy();
    expect(api.revoked).toEqual([{ id: "done-1", body: { reason: "tampered", note: "edited photo" } }]);
    expect(screen.getByText(/Verification of Decided 1 removed/)).toBeTruthy();
  });

  it("loads the next 50 on request, until everything is listed", async () => {
    api.approved = Array.from({ length: 51 }, (_, i) => decided(i + 1));
    await show();
    fireEvent.click(await panel().findByRole("button", { name: "Load more" }));
    expect(await panel().findByRole("link", { name: "Decided 51" })).toBeTruthy();
    expect(api.pages).toEqual(["approved 0", "approved 50"]);
    expect(panel().queryByRole("button", { name: "Load more" })).toBeNull();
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
    image_urls: { front: `/${id}/front`, selfie: `/${id}/selfie` },
    verified_name: "Asha Rao",
    name_matches: false,
    adult: true,
    same_id_user_id: null,
    approve_blockers: [],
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
    const [row] = within(screen.getByRole("region", { name: "Queue" })).getAllByRole("button");
    expect(row.textContent).toContain("DigiLocker");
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
      "Selfie check (liveness)passed95LIVE",
      "Face match with the DigiLocker photopassed66FACE_LOW",
    ]);
    expect(screen.getByRole("note").textContent).toContain("Face match 66 is between 50 and 80");
    expect(screen.getByText("mock")).toBeTruthy();
    expect(screen.getByAltText("DigiLocker photo")).toBeTruthy();
    expect(screen.getByAltText("Selfie")).toBeTruthy();
    expect(screen.getByText(/Images hide in/)).toBeTruthy();
    const who = screen.getByLabelText("Who the ID says this is").textContent;
    expect(who).toContain("Asha Rao different from the profile");
    expect(who).toContain("18 or olderyes");
    fireEvent.click(screen.getByRole("button", { name: "Hide now" }));
    expect(screen.queryByAltText("DigiLocker photo")).toBeNull();
    expect(screen.getByRole("table", { name: "Check results" })).toBeTruthy();
    expect(api.opened).toEqual(["submission-1"]);
  });

  it("approves only after every hosted check is ticked", async () => {
    await show();
    key("o");
    await screen.findByRole("table", { name: "Check results" });
    expect(screen.getAllByRole("checkbox")).toHaveLength(3);
    expect(screen.getByText("Tick all 3 checks to approve.")).toBeTruthy();
    key("a");
    expect(api.decided).toEqual([]);
    tickAll();
    key("a");
    await waitFor(() => expect(api.decided).toEqual([{ id: "submission-1", decision: { approve: true } }]));
  });

  it("can't be approved without the evidence, or when the ID is on another account", async () => {
    api.open = async (id) => ({
      ...hostedDetail(id),
      same_id_user_id: "user-9",
      approve_blockers: ["face_match", "duplicate"],
    });
    await show();
    key("o");
    await screen.findByRole("table", { name: "Check results" });
    tickAll();
    key("a");
    expect(api.decided).toEqual([]);
    expect((screen.getByRole("button", { name: /^Approve(?!d)/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/there is no passed face match; this ID already verifies another account/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "open that user" }).getAttribute("href")).toBe("/admin/users/user-9");
  });

  it("a refused approval stays on screen with the server's reason", async () => {
    const { ApiError } = (await import("../../api/client")) as unknown as {
      ApiError: new (code: string, status: number, message: string) => Error;
    };
    api.decide = async () => {
      throw new ApiError("KYC_DUPLICATE_IDENTITY", 409, "this ID already verifies another account");
    };
    await show();
    key("o");
    await screen.findByRole("table", { name: "Check results" });
    tickAll();
    key("a");
    expect((await screen.findByRole("alert")).textContent).toContain("Not approved: this ID already verifies");
    expect(screen.getByRole("table", { name: "Check results" })).toBeTruthy();
  });

  it("offers the hosted reasons when rejecting", async () => {
    await show();
    key("o");
    await screen.findByRole("table", { name: "Check results" });
    expect(screen.getByLabelText("Name mismatch")).toBeTruthy();
    expect(screen.getByLabelText("Under 18")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Liveness failed"));
    expect(screen.queryByLabelText("Blurry")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Reject(?!ed)/ }));
    await waitFor(() =>
      expect(api.decided).toEqual([
        { id: "submission-1", decision: { approve: false, reject_reason: "liveness_failed", note: undefined } },
      ])
    );
  });
});
