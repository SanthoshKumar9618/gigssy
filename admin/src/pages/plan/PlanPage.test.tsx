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
      if (method === "PATCH") {
        const [month, ...rest] = PLAN.options;
        PLAN = { ...PLAN, options: [{ ...month!, price_paise: body.month_paise, gst_paise: 1053 }, ...rest] };
      }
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
    options: [
      { code: "month", period_days: 30, price_paise: 5900, gst_paise: 900 },
      { code: "half_year", period_days: 182, price_paise: 29900, gst_paise: 4561 },
      { code: "year", period_days: 365, price_paise: 52900, gst_paise: 8069 },
    ],
    gst_bps: 1800,
    gstin: null,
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
  it("shows the three prices, the GST inside them, what is kept, and the live numbers", async () => {
    show();
    const card = (name: string) => screen.getByRole("region", { name }).textContent;
    await screen.findByText("1 month");
    expect(card("1 month")).toBe("1 month30 days₹59GST includedGST− ₹9Cashfree's fee− ₹1.15You keep₹48.85");
    expect(card("6 months")).toContain("about ₹49 a month16% cheaper");
    expect(card("1 year")).toContain("₹529GST included · about ₹43 a month26% cheaperGST− ₹80.69Cashfree's fee− ₹10.32You keep₹437.99");
    expect(screen.getByText("Not set")).toBeTruthy();
    expect(screen.getByText("₹231.28")).toBeTruthy();
  });

  it("an admin changes one price: only that and the reason are sent", async () => {
    show();
    fireEvent.click(await screen.findByText("Change prices or GST"));
    fireEvent.change(screen.getByLabelText(/1 month, in rupees/), { target: { value: "69" } });
    expect(screen.getByText("You keep about ₹57.12")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Why\?/), { target: { value: "pilot price" } });
    fireEvent.click(screen.getByText("Save changes"));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    const patch = calls.find((c) => c.method === "PATCH")!;
    expect(patch.url).toMatch(/\/admin\/v1\/plan$/);
    expect(patch.body).toEqual({ month_paise: 6900, reason: "pilot price" });
    expect(await screen.findByText(/Saved\. Workers now see ₹69 for 1 month, ₹299 for 6 months/)).toBeTruthy();
  });

  it("won't save a wrong GST number", async () => {
    show();
    fireEvent.click(await screen.findByText("Change prices or GST"));
    fireEvent.change(screen.getByLabelText(/GST number/), { target: { value: "12345" } });
    fireEvent.click(screen.getByText("Save changes"));
    expect((await screen.findByRole("alert")).textContent).toMatch(/isn't a GST number/);
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
  });

  it("staff who aren't admins can only read", async () => {
    auth.roles = ["reviewer"];
    show();
    expect(await screen.findByText(/Only admins can change them/)).toBeTruthy();
    expect(screen.queryByText("Change prices or GST")).toBeNull();
  });
});
