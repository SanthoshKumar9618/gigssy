// @vitest-environment jsdom
/**
 * The staff shell on phones, tablets and narrow windows: the sidebar becomes a top bar and a
 * Menu button opens it (CSS hides the menu while `data-open="false"`; jsdom has no layout, so
 * the test checks the state the CSS reads). Picking a page closes the menu again.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminLayout } from "./Layout";
import { searchOptions } from "./navigation";

vi.mock("../auth/AuthContext", () => ({
  isStaff: () => true,
  useAuth: () => ({
    state: { status: "authenticated", me: { roles: ["admin"], display_name: "Test Staff" } },
    logout: vi.fn(),
  }),
}));

const api = vi.hoisted(() => ({ kpis: async (): Promise<object> => ({}) }));
vi.mock("../api/client", () => ({
  ApiError: class extends Error {},
  onSecondStepNeeded: () => () => undefined,
  gigssyWebApi: {
    getAdminKpis: () => api.kpis(),
    getSecondStep: async () => ({ required: true, set_up: true, passed: true, recovery_codes_left: 10 }),
  },
}));

beforeEach(() => {
  api.kpis = async () => ({});
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

function Where() {
  const { pathname, search } = useLocation();
  return <output>{pathname + search}</output>;
}

async function show() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={["/admin"]}>
        <Routes>
          <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<p>KPI page</p>} />
            <Route path="*" element={<Where />} />
            <Route path="no-shows" element={<p>No-shows page</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  await screen.findByRole("complementary"); // after the second-step check
}

describe("AdminLayout menu (small screens)", () => {
  it("starts closed, opens with the Menu button and closes after picking a page", async () => {
    await show();
    const side = screen.getByRole("complementary");
    const button = screen.getByRole("button", { name: "Menu" });
    expect(side.getAttribute("data-open")).toBe("false");
    expect(button.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(button);
    expect(side.getAttribute("data-open")).toBe("true");
    expect(screen.getByRole("button", { name: "Close" }).getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(screen.getByRole("link", { name: "No-shows" }));
    expect(screen.getByText("No-shows page")).toBeTruthy();
    expect(side.getAttribute("data-open")).toBe("false");
  });

  it("marks the current page in the menu", async () => {
    await show();
    expect(screen.getByRole("link", { name: "Overview" }).className).toContain("active");
    expect(screen.getByRole("link", { name: "No-shows" }).className).not.toContain("active");
  });

  it("shows how many things wait on a page, and nothing when the queue is empty", async () => {
    api.kpis = async () => ({ open_reports: 3, kyc_queue_depth: 0 });
    await show();
    expect(await screen.findByRole("link", { name: "Reports 3" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "KYC review" })).toBeTruthy();
  });

  it("the bell says how many queues need a person and opens Overview", async () => {
    api.kpis = async () => ({ open_reports: 3, refunds_waiting: 1 });
    await show();
    const bell = await screen.findByRole("link", { name: "2 queues need a person: open Overview" });
    expect(bell.getAttribute("href")).toBe("/admin");
    expect(screen.getByRole("status").textContent).toBe("Live");
  });

  it("never says Live or 'nothing waiting' without numbers", async () => {
    api.kpis = async () => {
      throw new Error("down");
    };
    await show();
    expect(await screen.findByText("Can't load live numbers")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open Overview" })).toBeTruthy();
  });

  it("still shows the menu when the counts can't load", async () => {
    let asked = false;
    api.kpis = async () => {
      asked = true;
      throw new Error("down");
    };
    await show();
    await waitFor(() => expect(asked).toBe(true));
    expect(screen.getByRole("link", { name: "Reports" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
  });
});

describe("AdminLayout on wide screens", () => {
  const shell = () => document.querySelector(".admin-shell")!;

  it("minimises the sidebar, keeps the page names for screen readers, and remembers it", async () => {
    await show();
    expect(shell().getAttribute("data-collapsed")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Minimise the sidebar" }));
    expect(shell().getAttribute("data-collapsed")).toBe("true");
    expect(screen.getByRole("link", { name: "No-shows" }).getAttribute("title")).toBe("No-shows");

    cleanup();
    await show(); // a reload
    expect(shell().getAttribute("data-collapsed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Expand the sidebar" }));
    expect(shell().getAttribute("data-collapsed")).toBe("false");
  });

  it("starts a newly opened page at its top", async () => {
    await show();
    document.documentElement.scrollTop = 500;
    fireEvent.click(screen.getByRole("link", { name: "No-shows" }));
    expect(document.documentElement.scrollTop).toBe(0);
  });
});

describe("search bar", () => {
  const box = () => screen.getByRole("combobox", { name: "Search the console" }) as HTMLInputElement;
  const press = (key: string) => fireEvent.keyDown(box(), { key });

  it("opens with Ctrl K and goes to a page with the keyboard", async () => {
    await show();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(document.activeElement).toBe(box());
    fireEvent.change(box(), { target: { value: "no-s" } });
    press("Enter");
    expect(screen.getByText("No-shows page")).toBeTruthy();
    expect(box().value).toBe("");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("looks a name up in Users or Jobs", async () => {
    await show();
    fireEvent.focus(box());
    fireEvent.change(box(), { target: { value: "Asha & Co" } });
    press("ArrowDown");
    expect(screen.getByRole("option", { selected: true }).textContent).toBe("Find “Asha & Co” in Jobs");
    fireEvent.click(screen.getByRole("option", { name: "Find “Asha & Co” in Users" }));
    expect(screen.getByText("/admin/users?q=Asha%20%26%20Co")).toBeTruthy();
  });

  it("Escape closes the list, and Enter then goes nowhere", async () => {
    await show();
    fireEvent.focus(box());
    press("Escape");
    expect(screen.queryByRole("listbox")).toBeNull();
    press("Enter");
    expect(screen.getByText("KPI page")).toBeTruthy();
  });

  it("offers only what can be found", async () => {
    const labels = (q: string) => searchOptions(q).map((o) => o.label);
    expect(labels("")).toHaveLength(26);
    expect(labels("re").slice(0, 3)).toEqual(["Reports", "Refunds", "Excel reports"]);
    expect(labels("98765")).toEqual([]); // part of a number is never searched
    expect(labels("98765 43210")).toEqual(["Find “98765 43210” in Users"]);
    expect(searchOptions("0b9f3c1e-1111-4222-8333-444455556666").map((o) => o.to)).toEqual([
      "/admin/users/0b9f3c1e-1111-4222-8333-444455556666",
      "/admin/jobs/0b9f3c1e-1111-4222-8333-444455556666",
    ]);
  });
});
