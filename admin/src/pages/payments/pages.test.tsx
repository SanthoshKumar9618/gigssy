// @vitest-environment jsdom
/**
 * Orders and Refunds. What must never happen: a refund button for a reviewer, an admin approving
 * their own request, or money moving without a confirm.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RefundForm } from "./RefundForm";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminOrder, RefundQueueItem } from "../../api/types";
import { OrdersPage } from "../OrdersPage";
import { ReceiptPage } from "../ReceiptPage";
import { PaymentsRefundsPage } from "../PaymentsRefundsPage";

const ME = "0b9f3c1e-1111-4222-8333-44445555aaaa";
const OTHER = "0b9f3c1e-1111-4222-8333-44445555bbbb";
const ASHA = "0b9f3c1e-1111-4222-8333-44445555cccc";
const api = vi.hoisted(() => ({
  roles: ["admin"],
  orders: [] as unknown[],
  askedOrders: [] as unknown[],
  refunds: {} as Record<string, unknown[]>,
  requested: [] as unknown[],
  decided: [] as unknown[],
  retried: [] as string[],
  checked: [] as string[],
  receipt: (async () => ({})) as () => Promise<unknown>,
  check: (async () => ({ outcome: "unlocked" })) as () => Promise<unknown>,
}));
vi.mock("../../auth/AuthContext", () => ({
  useAuth: () => ({
    state: { status: "authenticated", me: { roles: api.roles, user_id: "0b9f3c1e-1111-4222-8333-44445555aaaa" } },
  }),
}));
vi.mock("../../api/client", () => ({
  ApiError: class ApiError extends Error {},
  formatPaise: (p: number) => `₹${p / 100}`,
  gigssyWebApi: {
    paymentReceipt: () => api.receipt(),
    checkOrder: (id: string) => {
      api.checked.push(id);
      return api.check();
    },
    listOrders: async (f: unknown) => {
      api.askedOrders.push(f);
      return api.orders;
    },
    listRefunds: async (status?: string) => api.refunds[status ?? "all"] ?? [],
    requestRefund: async (body: unknown) => {
      api.requested.push(body);
      return { refund_id: "r", status: "requested" };
    },
    decideRefund: async (id: string, approve: boolean) => {
      api.decided.push({ id, approve });
      return { refund_id: id, status: approve ? "approved" : "rejected" };
    },
    retryRefund: async (id: string) => {
      api.retried.push(id);
      return { refund_id: id, status: "approved" };
    },
  },
}));

const order = (more: Partial<AdminOrder> = {}): AdminOrder => ({
  order_id: "0b9f3c1e-1111-4222-8333-444455550001",
  user_id: ASHA,
  user_name: "Asha Rao",
  kind: "unlock",
  application_id: "app-1",
  amount_paise: 2900,
  gateway: "razorpay",
  gateway_order_id: "order_Q1a",
  status: "paid",
  created_at: "2026-12-10T08:00:00Z",
  paid_at: "2026-12-10T08:01:00Z",
  payment_id: "pay-1",
  refundable_paise: 2900,
  ...more,
});
const refund = (more: Partial<RefundQueueItem> = {}): RefundQueueItem => ({
  refund_id: "refund-0001",
  payment_id: "pay-1",
  order_id: "0b9f3c1e-1111-4222-8333-444455550001",
  user_id: ASHA,
  amount_paise: 2900,
  reason: "goodwill",
  status: "requested",
  source: "manual",
  requested_by: OTHER,
  approved_by: null,
  attempts: 0,
  last_error: null,
  gateway_refund_id: null,
  created_at: "2026-12-10T08:00:00Z",
  processed_at: null,
  ...more,
});

beforeEach(() => {
  api.roles = ["admin"];
  api.orders = [
    order(),
    order({
      order_id: "0b9f3c1e-1111-4222-8333-444455550002",
      user_id: OTHER,
      user_name: null,
      kind: "boost",
      status: "created",
      gateway_order_id: "order_Zz9",
      paid_at: null,
      payment_id: null,
      refundable_paise: 0,
    }),
  ];
  api.askedOrders = [];
  api.refunds = {};
  api.requested = [];
  api.decided = [];
  api.retried = [];
  api.checked = [];
  api.check = async () => ({ outcome: "unlocked" });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function open(page: "orders" | "refunds", query = "") {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[`/${query}`]}>{page === "orders" ? <OrdersPage /> : <PaymentsRefundsPage />}</MemoryRouter>
    </QueryClientProvider>
  );
}
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

describe("Ask the bank now (A8)", () => {
  it("asks about the unpaid order only, and says what came back", async () => {
    open("orders");
    fireEvent.click(await screen.findByRole("button", { name: "Ask the bank now" }));
    expect(await screen.findByText(/^Paid\. What they bought is open now/)).toBeTruthy();
    expect(api.checked).toEqual(["0b9f3c1e-1111-4222-8333-444455550002"]);
    api.check = async () => ({ outcome: "amount_mismatch" });
    fireEvent.click(await screen.findByRole("button", { name: "Ask the bank now" }));
    expect(await screen.findByText(/amount mismatch.*full refund/)).toBeTruthy();
  });

  it("does not call it unpaid when nobody answered", async () => {
    api.check = async () => {
      throw new Error("down");
    };
    open("orders");
    fireEvent.click(await screen.findByRole("button", { name: "Ask the bank now" }));
    expect(await screen.findByText(/Can't reach the Gigssy API/)).toBeTruthy();
    expect(screen.queryByText(/Not paid/)).toBeNull();
  });

  it("is not there for a reviewer", async () => {
    api.roles = ["reviewer"];
    open("orders");
    await screen.findByRole("link", { name: "Asha Rao" });
    expect(screen.queryByRole("button", { name: "Ask the bank now" })).toBeNull();
  });
});

describe("Orders page", () => {
  it("lists orders, falls back to the id for a hidden person, and offers a refund only on paid money", async () => {
    open("orders");
    expect(await screen.findByRole("link", { name: "Asha Rao" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "…5555bbbb" })).toBeTruthy();
    expect(screen.getByText("Gig boost")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Refund…" })).toHaveLength(1);
    expect(screen.getByText(/2 orders/).textContent).toContain("₹29");
  });

  it("typing filters what is loaded; Enter on a full user id asks the server for that person", async () => {
    open("orders");
    await screen.findByText("Asha Rao");
    const box = screen.getByLabelText("Name, user ID or gateway order ID");
    fireEvent.change(box, { target: { value: "zz9" } });
    expect(screen.queryByText("Asha Rao")).toBeNull();
    expect(screen.getByText(/1 order ·/)).toBeTruthy();
    fireEvent.submit(box.closest("form")!);
    expect(api.askedOrders).toHaveLength(1); // not a full id: nothing to ask
    fireEvent.change(box, { target: { value: ASHA } });
    fireEvent.submit(box.closest("form")!);
    await waitFor(() => expect(api.askedOrders).toContainEqual({ status: undefined, userId: ASHA, limit: 200, offset: 0 }));
    fireEvent.click(await screen.findByRole("button", { name: "Show everyone" }));
    expect(screen.queryByRole("button", { name: "Show everyone" })).toBeNull();
  });

  it("an admin requests a refund with a note; it still needs a second admin", async () => {
    open("orders");
    fireEvent.click(await screen.findByRole("button", { name: "Refund…" }));
    const form = within(screen.getByRole("form", { name: "Request refund" }));
    fireEvent.click(form.getByRole("button", { name: "Request refund" }));
    expect(form.getByRole("alert").textContent).toMatch(/at least 5 characters/);
    fireEvent.change(form.getByLabelText("Note for the audit log"), { target: { value: "Client never came" } });
    fireEvent.click(form.getByRole("button", { name: "Request refund" }));
    expect((await screen.findByRole("status")).textContent).toContain("A second admin must approve");
    expect(api.requested).toEqual([
      { payment_id: "pay-1", amount_paise: 2900, reason: "client_cancelled", note: "Client never came" },
    ]);
  });

  it("says that a full plan refund takes the unused days back, and only for a plan", () => {
    const form = (kind: string) =>
      render(
        <QueryClientProvider client={new QueryClient()}>
          <RefundForm order={order({ kind })} onClose={() => {}} />
        </QueryClientProvider>,
      );
    form("subscription");
    expect(screen.getByText(/A full refund also takes back this plan's unused days/)).toBeTruthy();
    cleanup();
    form("boost");
    expect(screen.queryByText(/unused days/)).toBeNull();
  });

  it("a reviewer sees orders but no refund button", async () => {
    api.roles = ["reviewer"];
    open("orders");
    await screen.findByText("Asha Rao");
    expect(screen.queryByRole("button", { name: "Refund…" })).toBeNull();
  });
});

describe("Refunds page", () => {
  it("approves another admin's request only after a confirm", async () => {
    api.refunds = { requested: [refund()] };
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    open("refunds");
    fireEvent.click(await screen.findByRole("button", { name: "Approve refund" }));
    expect(confirm).toHaveBeenCalledOnce();
    expect(api.decided).toEqual([]);
    confirm.mockReturnValue(true);
    fireEvent.click(button("Approve refund"));
    await waitFor(() => expect(api.decided).toEqual([{ id: "refund-0001", approve: true }]));
    expect((await screen.findByRole("status")).textContent).toContain("is now approved");
  });

  it("your own request waits for someone else", async () => {
    api.refunds = { requested: [refund({ requested_by: ME })] };
    open("refunds");
    expect(await screen.findByText("Needs another admin")).toBeTruthy();
    expect(screen.getByText("you")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve refund" })).toBeNull();
  });

  it("a reviewer can't decide", async () => {
    api.roles = ["reviewer"];
    api.refunds = { requested: [refund()] };
    open("refunds");
    expect(await screen.findByText("Waiting for an admin")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
  });

  it("shows the last ones paid back under an empty queue, and who decided them", async () => {
    api.refunds = {
      processed: [
        refund({ status: "processed", source: "system", requested_by: null, reason: "client_cancelled" }),
        refund({ refund_id: "refund-0002", status: "processed", approved_by: OTHER }),
      ],
    };
    open("refunds");
    expect(await screen.findByText("No refunds are waiting for approval.")).toBeTruthy();
    const done = within(await screen.findByRole("region", { name: "Done recently" }));
    expect(done.getByText("automatic")).toBeTruthy();
    expect(done.getByText("admin …5555bbbb")).toBeTruthy();
  });

  it("a failed one shows the gateway's error and can be sent again", async () => {
    api.refunds = { failed: [refund({ status: "failed", last_error: "gateway said no" })] };
    vi.spyOn(window, "confirm").mockReturnValue(true);
    open("refunds", "?status=failed");
    expect(await screen.findByText("gateway said no")).toBeTruthy();
    fireEvent.click(button("Retry"));
    await waitFor(() => expect(api.retried).toEqual(["refund-0001"]));
  });
});

describe("Receipt", () => {
  const RECEIPT = {
    payment_id: "pay-1", kind: "boost", job_id: "j1", gig_title: "Stage crew", amount_paise: 4900, tax_paise: 747,
    gstin: null, paid_at: "2026-12-31T19:00:00Z", reference: "order_Q1a", refunds: [], user_id: ASHA, user_name: "Asha Rao",
  };
  const openReceipt = () =>
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={["/admin/orders/pay-1/receipt"]}>
          <Routes>
            <Route path="/admin/orders/:paymentId/receipt" element={<ReceiptPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

  it("is offered for paid orders only, also to a reviewer", async () => {
    api.roles = ["reviewer"];
    open("orders");
    const links = await screen.findAllByRole("link", { name: "Receipt" });
    expect(links.map((l) => l.getAttribute("href"))).toEqual(["/admin/orders/pay-1/receipt"]);
  });

  it("shows who paid, the GST and India's time, and prints", async () => {
    api.receipt = async () => RECEIPT;
    const print = vi.spyOn(window, "print").mockImplementation(() => undefined);
    openReceipt();
    const paper = await screen.findByRole("article", { name: "Payment receipt" });
    for (const text of ["Asha Rao", "₹7.47", "Gig boost · Stage crew", "order_Q1a", "Paid"]) within(paper).getByText(text);
    within(paper).getByText(/1 Jan 2027/); // 00:30 in India, still 31 December elsewhere
    fireEvent.click(screen.getByRole("button", { name: "Print or save as PDF" }));
    expect(print).toHaveBeenCalledOnce();
  });

  it("says part refunded, and lists the refund", async () => {
    api.receipt = async () => ({
      ...RECEIPT,
      refunds: [{ refund_id: "r", amount_paise: 1000, reason: "goodwill", status: "refunded", decided_at: "2027-01-01T05:00:00Z", refunded_at: "2027-01-01T06:00:00Z" }],
    });
    openReceipt();
    await screen.findByText("Partly refunded");
    screen.getByText(/^₹10 · /);
  });

  it("offers to try again when it can't load", async () => {
    api.receipt = async () => Promise.reject(new Error("down"));
    openReceipt();
    await screen.findByText("Can't load the receipt.");
    api.receipt = async () => RECEIPT;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("Asha Rao");
  });
});
