import { describe, expect, it, vi } from "vitest";
import { createTokenStore, type KeyValueStorage } from "../../auth/session";
import { createApiClient } from "../../api/client";
import {
  applicationTone,
  canStaffCancel,
  cancelReasonProblem,
  isJobStatus,
  jobTone,
  payLine,
  totalCount,
} from "./logic";

describe("job helpers", () => {
  it("knows the job statuses and ignores anything else in the URL", () => {
    expect(isJobStatus("in_progress")).toBe(true);
    expect(isJobStatus("deleted")).toBe(false);
    expect(isJobStatus(null)).toBe(false);
  });

  it("colours job and application states", () => {
    expect(jobTone("open")).toBe("teal");
    expect(jobTone("filled")).toBe("amber");
    expect(jobTone("cancelled")).toBe("coral");
    expect(jobTone("expired")).toBe("ink");
    expect(applicationTone("pending")).toBe("amber");
    expect(applicationTone("unlocked")).toBe("teal");
    expect(applicationTone("no_show")).toBe("coral");
  });

  it("offers cancel only on a live job", () => {
    expect(["open", "filled", "in_progress"].every(canStaffCancel)).toBe(true);
    expect(["completed", "cancelled", "expired"].some(canStaffCancel)).toBe(false);
  });

  it("checks the cancel reason like the server (5..300 characters)", () => {
    expect(cancelReasonProblem("  dup ")).toMatch(/at least 5/);
    expect(cancelReasonProblem("Duplicate of another post")).toBeNull();
    expect(cancelReasonProblem("x".repeat(301))).toMatch(/300/);
  });

  it("writes pay and totals", () => {
    expect(payLine(80000, "fixed", null)).toBe("₹800 fixed");
    expect(payLine(20000, "hour", "+ lunch")).toBe("₹200/hour · + lunch");
    expect(totalCount({ open: 3, expired: 2 })).toBe(5);
  });
});

function memoryStorage(): KeyValueStorage {
  const data = new Map<string, string>();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

describe("jobs API calls", () => {
  const ok = () => new Response(JSON.stringify({ items: [], next_cursor: null, status_counts: {} }), { status: 200 });

  it("sends only the filters that are set", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => ok());
    const api = createApiClient(fetchMock, createTokenStore(memoryStorage()), "http://api");
    await api.listAdminJobs({ status: "open", q: "Indira nagar", cursor: "c1" });
    await api.listAdminJobs();
    expect(fetchMock.mock.calls[0][0]).toBe("http://api/admin/v1/jobs?status=open&q=Indira+nagar&cursor=c1&limit=50");
    expect(fetchMock.mock.calls[1][0]).toBe("http://api/admin/v1/jobs?limit=50");
  });

  it("lists one client's posted jobs (user detail page)", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => ok());
    const api = createApiClient(fetchMock, createTokenStore(memoryStorage()), "http://api");
    await api.listAdminJobs({ clientId: "user-1" });
    expect(fetchMock.mock.calls[0][0]).toBe("http://api/admin/v1/jobs?client_id=user-1&limit=50");
  });

  it("posts the cancel reason", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => new Response("{}", { status: 200 }));
    const api = createApiClient(fetchMock, createTokenStore(memoryStorage()), "http://api");
    await api.staffCancelJob("job-1", "Duplicate of another post");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://api/admin/v1/jobs/job-1/cancel");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ reason: "Duplicate of another post" });
  });
});
