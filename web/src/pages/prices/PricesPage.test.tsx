// @vitest-environment jsdom
/**
 * UI tests for the F5.2 prices page: rendered with the real API client, only fetch is faked,
 * so they check what admins see AND the exact requests sent.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PriceItem } from "../../api/types";
import { PricesPage } from "../PricesPage";

const auth = vi.hoisted(() => ({ roles: ["admin"] as string[] }));
vi.mock("../../auth/AuthContext", () => ({
  useAuth: () => ({ state: { status: "authenticated", me: { roles: auth.roles, display_name: "Test Staff" } } }),
}));

let calls: Array<{ url: string; method: string; body: unknown }> = [];
let post: (url: string, body: unknown) => Response | unknown = () => new Response(null, { status: 204 });

const META = {
  min_app_version: "1.0.0",
  cities: [],
  categories: [
    { code: "tuition", name: "Tuition", requires_police_check: true },
    { code: "delivery", name: "Delivery", requires_police_check: false },
  ],
};
let PRICES: PriceItem[] = [];

function serve() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ url, method, body });
      const out = url.includes("/v1/meta") ? META : method === "GET" ? PRICES : post(url, body);
      if (out instanceof Response) return out;
      return new Response(JSON.stringify(out), { status: 201, headers: { "Content-Type": "application/json" } });
    }),
  );
}

function problem(status: number, code: string, detail: string) {
  return new Response(JSON.stringify({ type: "about:blank", title: code, status, code, detail }), { status });
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <PricesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  calls = [];
  auth.roles = ["admin"];
  PRICES = [
    { kind: "boost_urgent", category: "tuition", current: { amount_paise: 4900, valid_from: "2026-12-01T00:00:00Z", valid_to: null }, scheduled: null },
    {
      kind: "boost_urgent",
      category: "delivery",
      current: { amount_paise: 2900, valid_from: "2026-12-01T00:00:00Z", valid_to: "2027-01-01T00:00:00Z" },
      scheduled: { amount_paise: 3500, valid_from: "2027-01-01T00:00:00Z", valid_to: null },
    },
  ];
  post = () => new Response(null, { status: 204 });
  serve();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Prices page", () => {
  it("shows each category's price now and any scheduled change; unpriced kinds say so", async () => {
    show();
    const tuition = (await screen.findByText("Tuition")).closest("tr")!;
    expect(within(tuition).getByText("₹49")).toBeTruthy();
    expect(within(tuition).getByText("needed")).toBeTruthy(); // the police check
    const delivery = screen.getByText("Delivery").closest("tr")!;
    expect(within(delivery).getByText(/₹35 from/)).toBeTruthy();
    // a category with a scheduled change can't get a second one until it's cancelled
    expect((within(delivery).getByRole("button", { name: "Change the price for Delivery" }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole("tab", { name: "Wider reach boost" }));
    expect(await screen.findAllByText("Not priced")).toHaveLength(2);
  });

  it("changes one category now and sends exactly that", async () => {
    post = () => ({ kind: "boost_urgent", categories: ["tuition"], amount_paise: 3900, starts_at: new Date().toISOString() });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Change the price for Tuition" }));
    const form = screen.getByRole("form", { name: "Change price" });
    fireEvent.change(within(form).getByLabelText(/New price/), { target: { value: "39" } });
    fireEvent.change(within(form).getByLabelText(/Why\?/), { target: { value: "Lower for the pilot" } });
    expect(within(form).getByText(/URGENT boost for Tuition becomes ₹39, starting now/)).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: "Save price" }));

    expect(await screen.findByText("URGENT boost is now ₹39 in 1 category.")).toBeTruthy();
    const sent = calls.find((c) => c.method === "POST")!;
    expect(sent.url).toMatch(/\/admin\/v1\/prices$/);
    expect(sent.body).toEqual({ kind: "boost_urgent", amount_paise: 3900, category_code: "tuition", reason: "Lower for the pilot" });
  });

  it("won't send a form the server would refuse, and says why", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Change for every category…" }));
    const form = screen.getByRole("form", { name: "Change price" });
    fireEvent.change(within(form).getByLabelText(/New price/), { target: { value: "5000" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save price" }));
    expect(within(form).getByRole("alert").textContent).toMatch(/₹1 and ₹1,000/);
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("shows the server's refusal when a change is already scheduled", async () => {
    post = () => problem(409, "PRICE_CHANGE_PENDING", "boost_urgent/delivery already has a scheduled change; cancel it first");
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Change for every category…" }));
    const form = screen.getByRole("form", { name: "Change price" });
    fireEvent.change(within(form).getByLabelText(/New price/), { target: { value: "39" } });
    fireEvent.change(within(form).getByLabelText(/Why\?/), { target: { value: "Pilot change" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save price" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Cancel the scheduled change first/);
  });

  it("cancels a scheduled change with a reason", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel the scheduled change for Delivery" }));
    const form = screen.getByRole("form", { name: "Cancel scheduled price" });
    const go = within(form).getByRole("button", { name: "Cancel the change" }) as HTMLButtonElement;
    expect(go.disabled).toBe(true); // no reason yet
    fireEvent.change(within(form).getByLabelText(/Why\?/), { target: { value: "Decided against it" } });
    fireEvent.click(go);
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("/prices/cancel-scheduled"))).toBe(true));
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ kind: "boost_urgent", category_code: "delivery", reason: "Decided against it" });
    expect(await screen.findByText(/scheduled change for Delivery was cancelled/)).toBeTruthy();
  });

  it("support staff can read prices but get no change buttons", async () => {
    auth.roles = ["support"];
    show();
    await screen.findByText("Tuition");
    expect(screen.getByText(/Only admins can change them/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Change/ })).toBeNull();
  });
});
