// @vitest-environment jsdom
/** User detail, plan days: a refunded plan says so. The real API client; only fetch is faked. */
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { UserPlanSection } from "./UserPlanSection";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("marks the days of a refunded plan, and only those", async () => {
  const days = { days: 30, starts_at: "2026-12-01T00:00:00Z", ends_at: "2026-12-31T00:00:00Z", created_at: "2026-12-01T00:00:00Z", note: null };
  const plan = {
    user_id: "u1",
    active: true,
    access_until: "2026-12-31T00:00:00Z",
    days_left: 7,
    in_free_period: true,
    autopay_status: "none",
    autopay_next_charge_at: null,
    grants: [
      { ...days, source: "purchase", refunded_at: "2026-12-24T10:00:00Z" },
      { ...days, source: "welcome", refunded_at: null },
    ],
  };
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(plan), { status: 200, headers: { "Content-Type": "application/json" } })));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <UserPlanSection userId="u1" isAdmin={false} />
    </QueryClientProvider>,
  );
  expect((await screen.findByText(/Paid \(one-off\)/)).textContent).toMatch(/Refunded .*, unused days taken back/);
  expect(screen.getByText(/Free month/).textContent).not.toMatch(/Refunded/);
});
