// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { ContactChangesPage } from "../ContactChangesPage";

const api = vi.hoisted(() => ({ roles: ["admin"], asked: [] as unknown[], decided: [] as unknown[] }));
vi.mock("../../auth/AuthContext", () => ({
  useAuth: () => ({ state: { status: "authenticated", me: { user_id: "admin-1", roles: api.roles } } }),
}));
const row = {
  change_id: "c-1", user_id: "u-1", user_name: "Asha Rao", kind: "phone_removed", source: "staff", status: "requested", old: "+919876543210",
  new: null, reason: "Network gave it away", requested_by: "admin-2", requested_by_name: "Bea", requested_at: "2026-12-31T04:00:00Z",
  decided_by: null, decided_by_name: null, decided_at: null, decision_note: null,
};
vi.mock("../../api/client", () => ({
  ApiError: class ApiError extends Error {},
  gigssyWebApi: {
    listContactChanges: async (f: { status: string }) => {
      api.asked.push(f.status);
      return f.status === "requested" ? [row] : [];
    },
    decideContactChange: async (...a: unknown[]) => {
      api.decided.push(a);
    },
  },
}));

function open() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <ContactChangesPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}
afterEach(() => {
  cleanup();
  api.roles = ["admin"];
  api.asked = [];
});

it("shows what waits, and rejects with a note", async () => {
  open();
  expect((await screen.findByRole("link", { name: "Asha Rao" })).getAttribute("href")).toBe("/admin/users/u-1");
  expect(screen.getByText("+919876543210 → none")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Decide…" }));
  fireEvent.change(screen.getByLabelText(/What did you check/), { target: { value: "still theirs" } });
  fireEvent.click(screen.getByRole("button", { name: "Reject" }));
  await waitFor(() => expect(api.decided).toEqual([["c-1", false, "still theirs"]]));
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  expect(await screen.findByText("No changes in the last 180 days.")).toBeTruthy();
});

it("is for admins only", () => {
  api.roles = ["reviewer"];
  open();
  expect(screen.getByRole("alert").textContent).toContain("Only admins");
});
