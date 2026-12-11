// @vitest-environment jsdom
/**
 * UI tests for the admin categories page: the real API client, only fetch is faked, so they
 * check what admins see AND the exact requests sent.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminCategory } from "../../api/types";
import { CategoriesPage } from "../CategoriesPage";

const auth = vi.hoisted(() => ({ roles: ["admin"] as string[] }));
vi.mock("../../auth/AuthContext", () => ({
  useAuth: () => ({ state: { status: "authenticated", me: { roles: auth.roles, display_name: "Test Staff" } } }),
}));

const cat = (over: Partial<AdminCategory>): AdminCategory => ({
  code: "tuition",
  name: "Tuition",
  requires_police_check: true,
  is_active: true,
  sort_order: 20,
  unlock_paise: 4900,
  boost_urgent_paise: 4900,
  boost_wide_paise: 2900,
  open_jobs: 2,
  ...over,
});

let calls: Array<{ url: string; method: string; body: unknown }> = [];
let LIST: AdminCategory[] = [];
let reply: (url: string, body: unknown) => Response | unknown = () => ({});

beforeEach(() => {
  calls = [];
  auth.roles = ["admin"];
  LIST = [
    cat({}),
    cat({ code: "catering", name: "Catering and serving", requires_police_check: false, sort_order: 62, unlock_paise: 2900, open_jobs: 0 }),
    cat({ code: "other", name: "Other", requires_police_check: false, sort_order: 99, unlock_paise: null, open_jobs: 0 }),
  ];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ url, method, body });
      const out = method === "GET" ? LIST : reply(url, body);
      if (out instanceof Response) return out;
      return new Response(JSON.stringify(out), { status: 200, headers: { "Content-Type": "application/json" } });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <CategoriesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Categories page", () => {
  it("lists every category with its rule, status, prices and running gigs", async () => {
    show();
    const row = (await screen.findByText("Tuition")).closest("tr")!;
    expect(within(row).getByText("Required")).toBeTruthy();
    expect(within(row).getByText("On")).toBeTruthy();
    expect(within(row).getAllByText("₹49")).toHaveLength(2);
    expect(within(screen.getByText("Other").closest("tr")!).getByText("Not priced")).toBeTruthy();
    expect(screen.getByText("3 on, 0 off. Shown in the app in this order.")).toBeTruthy();
  });

  it("adds a category with a suggested code and only the prices typed", async () => {
    reply = (_url, body) => cat({ ...(body as object), is_active: true } as Partial<AdminCategory>);
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Add a category…" }));
    const form = screen.getByRole("form", { name: "Add category" });
    fireEvent.change(within(form).getByLabelText("Name (what people see)"), { target: { value: "Security guard" } });
    expect((within(form).getByLabelText("Code (can't be changed later)") as HTMLInputElement).value).toBe("security_guard");
    fireEvent.click(within(form).getByRole("checkbox"));
    fireEvent.change(within(form).getByLabelText("Unlock"), { target: { value: "59" } });
    fireEvent.change(within(form).getByLabelText("Why? (audit log)"), { target: { value: "Apartments hire night guards" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add category" }));

    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    const sent = calls.find((c) => c.method === "POST")!;
    expect(sent.url).toContain("/admin/v1/categories");
    expect(sent.body).toEqual({
      code: "security_guard",
      name: "Security guard",
      requires_police_check: true,
      sort_order: 80,
      unlock_paise: 5900,
      reason: "Apartments hire night guards",
    });
    expect(await screen.findByText("Security guard was added and is on in the app now.")).toBeTruthy();
  });

  it("turns a category off, sending only what changed, and warns about running gigs", async () => {
    reply = () => cat({ is_active: false });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Edit Tuition" }));
    const form = screen.getByRole("form", { name: "Edit category" });
    fireEvent.click(within(form).getByLabelText(/On in the app/));
    expect(within(form).getByText(/2 running gigs in this category will continue/)).toBeTruthy();
    fireEvent.change(within(form).getByLabelText("Why? (audit log)"), { target: { value: "Paused for the pilot" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    const sent = calls.find((c) => c.method === "PATCH")!;
    expect(sent.url).toContain("/admin/v1/categories/tuition");
    expect(sent.body).toEqual({ is_active: false, reason: "Paused for the pilot" });
  });

  it("keeps Other switched on", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Edit Other" }));
    const form = screen.getByRole("form", { name: "Edit category" });
    expect((within(form).getByLabelText(/On in the app/) as HTMLInputElement).disabled).toBe(true);
  });

  it("is read-only for reviewers", async () => {
    auth.roles = ["reviewer"];
    show();
    await screen.findByText("Tuition");
    expect(screen.queryByRole("button", { name: "Add a category…" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit Tuition" })).toBeNull();
  });
});
