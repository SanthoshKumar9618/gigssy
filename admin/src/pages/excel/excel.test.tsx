// @vitest-environment jsdom
/**
 * Excel reports. What must never happen: a leftover filter sent to a report that ignores it, a
 * download offered to a reviewer, or silence when the server refuses.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcelReport } from "../../api/types";
import { ExcelReportsPage } from "../ExcelReportsPage";
import { dayProblem, filterFor, istToday, periods } from "./logic";

const JOBS: ExcelReport = {
  kind: "jobs",
  filters: ["status", "city", "category", "user_id"],
  statuses: ["open", "completed"],
  date_label: "Posted",
};
const PAYMENTS: ExcelReport = { kind: "payments", filters: ["status", "user_id"], statuses: ["paid"], date_label: "Ordered" };

const api = vi.hoisted(() => ({
  roles: ["admin"],
  asked: [] as unknown[],
  saved: [] as string[],
  fail: null as null | { code: string; message: string; status: number },
}));
vi.mock("../../auth/AuthContext", () => ({
  useAuth: () => ({ state: { status: "authenticated", me: { roles: api.roles } } }),
}));
vi.mock("../../components/download", () => ({ downloadFile: (name: string) => api.saved.push(name) }));
vi.mock("../../api/client", () => {
  class ApiError extends Error {
    status = 0;
  }
  return {
    ApiError,
    gigssyWebApi: {
      listExcelReports: async () => [JOBS, PAYMENTS],
      getMeta: async () => ({ cities: [{ code: "BLR", name: "Bengaluru", is_live: true }] }),
      getCategories: async () => [{ code: "delivery", name: "Delivery" }],
      downloadExcel: async (kind: string, filter: object) => {
        api.asked.push([kind, filter]);
        if (api.fail) throw Object.assign(new ApiError(api.fail.message), { status: api.fail.status });
        return { name: "gigssy-jobs.xlsx", rows: 12, content: new Blob() };
      },
    },
  };
});

beforeEach(() => {
  api.roles = ["admin"];
  api.asked = [];
  api.saved = [];
  api.fail = null;
});
afterEach(cleanup);

function open(query = "") {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[`/admin/excel${query}`]}>
        <ExcelReportsPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("Excel reports", () => {
  it("downloads with the chosen filters and says how many rows", async () => {
    open("?report=jobs&status=open");
    await screen.findByRole("option", { name: "Bengaluru" });
    fireEvent.change(screen.getByLabelText("City"), { target: { value: "BLR" } });
    fireEvent.change(screen.getByLabelText("Posted from"), { target: { value: "2026-12-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Download jobs" }));
    expect((await screen.findByRole("status")).textContent).toBe("Saved 12 rows.");
    expect(api.asked).toEqual([["jobs", { first_day: "2026-12-01", status: "open", city: "BLR" }]]);
    expect(api.saved).toEqual(["gigssy-jobs.xlsx"]);
  });

  it("another report drops the filters it doesn't have", async () => {
    open("?report=jobs&city=BLR&status=open");
    fireEvent.click(await screen.findByRole("radio", { name: /Payments/ }));
    expect(screen.queryByLabelText("City")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Download payments" }));
    await waitFor(() => expect(api.asked).toEqual([["payments", {}]]));
  });

  it("shows why the server refused, and saves nothing", async () => {
    api.fail = { code: "EXPORT_TOO_BIG", message: "Jobs has more than 50,000 rows. Choose fewer days", status: 422 };
    open("?report=jobs");
    fireEvent.click(await screen.findByRole("button", { name: "Download jobs" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Choose fewer days");
    expect(api.saved).toEqual([]);
  });

  it("a reviewer gets no download", () => {
    api.roles = ["reviewer"];
    open();
    expect(screen.getByRole("alert").textContent).toBe("Only admins can download reports.");
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("filters", () => {
  it("knows the periods by the calendar in India", () => {
    expect(istToday(new Date("2026-12-31T19:00:00Z"))).toBe("2027-01-01");
    const [now, last, three] = periods("2027-01-15");
    expect(now).toMatchObject({ first_day: "2027-01-01", last_day: "2027-01-15" });
    expect(last).toMatchObject({ first_day: "2026-12-01", last_day: "2026-12-31" });
    expect(three.first_day).toBe("2026-11-01");
  });

  it("sends only what the report takes", () => {
    const p = new URLSearchParams("first_day=soon&last_day=2026-12-31&status=paid&city=BLR");
    expect(filterFor(PAYMENTS, p)).toEqual({ last_day: "2026-12-31", status: "paid" });
    expect(filterFor(JOBS, p)).toEqual({ last_day: "2026-12-31", city: "BLR" });
    expect(dayProblem({ first_day: "2026-12-02", last_day: "2026-12-01" })).toMatch(/after/);
  });
});
