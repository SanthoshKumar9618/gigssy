// @vitest-environment jsdom
/**
 * UI tests for the worker plan page: rendered with the real API client, only fetch is faked,
 * so they check what staff see AND the exact request an admin sends.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanSettings } from "../../api/types";
import { PlanPage } from "../PlanPage";

const auth = vi.hoisted(() => ({ roles: ["admin"] as string[] }));
vi.mock("../../auth/AuthContext", () => ({
  useAuth: () => ({ state: { status: "authenticated", me: { roles: auth.roles, display_name: "Test Staff" } } }),
}));

let calls: Array<{ url: string; method: string; body: unknown }> = [];
let PLAN: PlanSettings;

function serve() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ url, method, body });
      if (method === "PATCH") PLAN = { ...PLAN, ...(body as object), gst_paise: 1062, total_paise: 6962 };
      return new Response(JSON.stringify(PLAN), { status: 200, headers: { "Content-Type": "application/json" } });
    }),
  );
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <PlanPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  calls = [];
  auth.roles = ["admin"];
  PLAN = {
    unlock_model: "plan",
    base_paise: 4900,
    gst_bps: 1800,
    gst_paise: 882,
    total_paise: 5782,
    period_days: 30,
    welcome_days: 30,
    referral_days: 30,
    updated_at: null,
    stats: { with_access: 12, paying: 3, autopay_active: 2, autopay_halted: 0, paid_30d: 4, revenue_30d_paise: 23128, referral_grants_30d: 1 },
  };
  serve();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("PlanPage", () => {
  it("shows the price with GST and the live numbers", async () => {
    show();
    expect(await screen.findByText("₹49 + ₹8.82 GST (18%) = ₹57.82 for 30 days")).toBeTruthy();
    expect(screen.getByText("₹231.28")).toBeTruthy();
    expect(screen.getByText("Monthly plan")).toBeTruthy();
  });

  it("an admin changes the price: only the price and the reason are sent", async () => {
    show();
    fireEvent.click(await screen.findByText("Change the plan…"));
    fireEvent.change(screen.getByLabelText(/Plan price in rupees/), { target: { value: "59" } });
    fireEvent.change(screen.getByLabelText(/Why\?/), { target: { value: "pilot price" } });
    expect(screen.getByText(/Workers will be charged ₹59 \+ ₹10.62 GST/)).toBeTruthy();
    fireEvent.click(screen.getByText("Save the plan"));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    const patch = calls.find((c) => c.method === "PATCH")!;
    expect(patch.url).toMatch(/\/admin\/v1\/plan$/);
    expect(patch.body).toEqual({ base_paise: 5900, reason: "pilot price" });
    expect(await screen.findByText(/Saved\. Workers now see ₹59/)).toBeTruthy();
  });

  it("warns before switching back to a fee per unlock", async () => {
    show();
    fireEvent.click(await screen.findByText("Change the plan…"));
    fireEvent.click(screen.getByLabelText(/Fee per unlock/));
    expect(screen.getByRole("note").textContent).toMatch(/every unlock costs the category price again/);
  });

  it("staff who aren't admins can only read", async () => {
    auth.roles = ["reviewer"];
    show();
    expect(await screen.findByText(/Only admins can change it/)).toBeTruthy();
    expect(screen.queryByText("Change the plan…")).toBeNull();
  });
});
