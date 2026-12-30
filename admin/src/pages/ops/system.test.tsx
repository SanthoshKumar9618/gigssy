// @vitest-environment jsdom
/** Webhook log and Dead letters: the real API client, only fetch is faked. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DeadLetter, WebhookEvent } from "../../api/types";
import { DeadLettersPage } from "../DeadLettersPage";
import { WebhooksPage } from "../WebhooksPage";

const auth = vi.hoisted(() => ({ roles: ["admin"] as string[] }));
vi.mock("../../auth/AuthContext", () => ({
  useAuth: () => ({ state: { status: "authenticated", me: { roles: auth.roles } } }),
}));

let calls: Array<{ url: string; method: string }> = [];
let answer: (url: string, method: string) => unknown = () => [];

beforeEach(() => {
  calls = [];
  auth.roles = ["admin"];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ url, method });
      const out = answer(url, method);
      return out instanceof Response ? out : new Response(JSON.stringify(out), { status: 200 });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function show(ui: ReactNode, path = "/") {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

const hook = (over: Partial<WebhookEvent>): WebhookEvent => ({
  id: over.event_id ?? "h",
  gateway: "razorpay",
  event_id: "evt_A1",
  event_type: "payment.captured",
  signature_ok: true,
  error: null,
  received_at: "2026-12-10T08:22:14Z",
  processed_at: "2026-12-10T08:22:15Z",
  ...over,
});

describe("Webhook log", () => {
  it("shows what happened to each event and finds one by its id", async () => {
    answer = () => [
      hook({}),
      hook({ event_id: "evt_B2", event_type: "refund.processed", error: "no such refund" }),
      hook({ event_id: "evt_C3", signature_ok: false, processed_at: null }),
    ];
    show(<WebhooksPage />);
    expect(await screen.findByText("processed")).toBeTruthy();
    expect(screen.getByText("no such refund")).toBeTruthy();
    expect(screen.getByText("Bad signature: ignored")).toBeTruthy();
    expect(calls[0].url).toContain("only_problems=false");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: " EVT_b" } });
    expect(screen.getByText("1 event")).toBeTruthy();
    expect(screen.queryByText("evt_A1")).toBeNull();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zzz" } });
    expect(screen.getByText("Nothing in this list matches “zzz”.")).toBeTruthy();
  });

  it("the Problems tab asks the server for problems only", async () => {
    answer = () => [];
    show(<WebhooksPage />, "/?show=problems");
    expect(await screen.findByText("No webhook problems.")).toBeTruthy();
    expect(calls[0].url).toContain("only_problems=true");
  });
});

const letter = (over: Partial<DeadLetter>): DeadLetter => ({
  id: 7,
  handler: "relay:push.send",
  event_id: "e-7",
  error: "FCM not configured",
  attempts: 8,
  failed_at: "2026-12-09T17:32:00Z",
  replayed_at: null,
  ...over,
});

describe("Dead letters", () => {
  it("retries only after a confirm, and says it worked", async () => {
    answer = (_u, method) => (method === "POST" ? { id: 7, status: "replayed" } : [letter({})]);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    show(<DeadLettersPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("#7 worked this time.")).toBeTruthy();
    expect(calls.find((c) => c.method === "POST")!.url).toMatch(/dead-letters\/7\/replay$/);
  });

  it("says why when it fails again", async () => {
    answer = (_u, method) =>
      method === "POST"
        ? new Response(JSON.stringify({ title: "x", status: 409, code: "REPLAY_FAILED", detail: "still no Firebase" }), { status: 409 })
        : [letter({})];
    vi.spyOn(window, "confirm").mockReturnValue(true);
    show(<DeadLettersPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByText(/failed again, so it stays parked: .*still no Firebase/)).toBeTruthy();
  });

  it("the Retried tab leaves out the open ones", async () => {
    answer = () => [letter({}), letter({ id: 8, handler: "relay:job.posted", replayed_at: "2026-12-10T05:00:00Z" })];
    show(<DeadLettersPage />, "/?show=retried");
    expect(await screen.findByText("job.posted")).toBeTruthy();
    expect(screen.queryByText("push.send")).toBeNull();
    await waitFor(() => expect(calls[0].url).toContain("only_open=false"));
  });

  it("a reviewer can read but not retry", async () => {
    auth.roles = ["reviewer"];
    answer = () => [letter({})];
    show(<DeadLettersPage />);
    expect(await screen.findByText("FCM not configured")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(screen.getByText(/Only admins can retry/)).toBeTruthy();
  });
});
