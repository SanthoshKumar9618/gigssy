// @vitest-environment jsdom
/**
 * The staff shell on phones, tablets and narrow windows: the sidebar becomes a top bar and a
 * Menu button opens it (CSS hides the menu while `data-open="false"`; jsdom has no layout, so
 * the test checks the state the CSS reads). Picking a page closes the menu again.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminLayout } from "./Layout";

vi.mock("../auth/AuthContext", () => ({
  isStaff: () => true,
  useAuth: () => ({
    state: { status: "authenticated", me: { roles: ["admin"], display_name: "Test Staff" } },
    logout: vi.fn(),
  }),
}));

afterEach(cleanup);

function show() {
  render(
    <MemoryRouter initialEntries={["/admin"]}>
      <Routes>
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<p>KPI page</p>} />
          <Route path="no-shows" element={<p>No-shows page</p>} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
}

describe("AdminLayout menu (small screens)", () => {
  it("starts closed, opens with the Menu button and closes after picking a page", () => {
    show();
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

  it("marks the current page in the menu", () => {
    show();
    expect(screen.getByRole("link", { name: "KPIs & Ops" }).className).toContain("active");
    expect(screen.getByRole("link", { name: "No-shows" }).className).not.toContain("active");
  });
});
