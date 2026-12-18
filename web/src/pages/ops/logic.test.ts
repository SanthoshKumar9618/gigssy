import { describe, expect, it } from "vitest";
import type { DeletionRequestItem, OpsKpiSnapshot } from "../../api/types";
import {
  deletionMatches,
  deletionStage,
  formatAge,
  formatSeconds,
  greeting,
  kpiTone,
  missingSteps,
  needsAttention,
  parseDeletionFilter,
  parseNoShowStatus,
  strikeLabel,
  voidedMessage,
} from "./logic";

const req = (over: Partial<DeletionRequestItem> = {}): DeletionRequestItem => ({
  request_id: "r1",
  user_id: "u1",
  status: "requested",
  requested_at: "2026-12-01T00:00:00Z",
  erase_after: "2026-12-08T00:00:00Z",
  started_at: null,
  completed_at: null,
  steps: {},
  stuck: false,
  ...over,
});

describe("KPI targets", () => {
  it("colours each number against its target", () => {
    expect([30, 90, 150].map((v) => kpiTone("oldest_kyc_minutes", v))).toEqual(["teal", "amber", "coral"]);
    expect([0, 1].map((v) => kpiTone("dead_letters_count", v))).toEqual(["teal", "coral"]);
    expect(kpiTone("deletions_stuck", 1)).toBe("coral");
    expect(kpiTone("open_reports", 2)).toBe("amber");
    expect(kpiTone("open_jobs", 500)).toBe("ink");
    expect(kpiTone("open_reports", undefined)).toBe("ink"); // no data is not "all good"
  });
  it("shows ages in minutes, hours or days", () => {
    expect([undefined, 45, 180, 4320].map(formatAge)).toEqual(["—", "45 min", "3 h", "3 days"]);
  });
  it("S3: the worker is down when none runs or it has been quiet over 2 minutes", () => {
    expect([12, 120, 121, null, undefined].map((v) => kpiTone("worker_last_seen_seconds", v))).toEqual([
      "teal", "teal", "coral", "coral", "ink",
    ]);
    expect([0, 90, 400].map((v) => kpiTone("outbox_oldest_seconds", v))).toEqual(["teal", "amber", "coral"]);
    expect([undefined, null, 5, 300, 7200].map(formatSeconds)).toEqual([
      "—", "not running", "5 s ago", "5 min ago", "2 h ago",
    ]);
  });
  it("S3: an older API without the worker field raises no alarm", () => {
    const kpis = { open_reports: 0 } as unknown as OpsKpiSnapshot;
    const { waiting, clear } = needsAttention(kpis);
    expect(waiting).toEqual([]);
    expect(clear).not.toContain("Worker");
  });
});

describe("no-shows", () => {
  it("reads the tab from the address bar", () => {
    expect([null, "voided", "nope"].map(parseNoShowStatus)).toEqual(["counted", "voided", "counted"]);
  });
  it("says when the person can't apply", () => {
    expect(strikeLabel({ strikes_30d: 1, ban_until: null })).toBe("1 in 30 days");
    expect(strikeLabel({ strikes_30d: 2, ban_until: "2026-12-12T00:00:00Z" })).toMatch(/can't apply/);
  });
  it("says whether the ban ended", () => {
    expect(voidedMessage({ strikes_30d: 1, ban_lifted: true })).toMatch(/apply again now/);
    expect(voidedMessage({ strikes_30d: 2, ban_lifted: false })).toMatch(/2 still count/);
  });
});

describe("deletion tracker", () => {
  it("lists the modules that haven't finished", () => {
    expect(missingSteps({ identity: "t", jobs: "t" })).toEqual(["chat", "notifications", "safety", "media", "reviews"]);
    expect(missingSteps(null)).toHaveLength(7);
  });
  it("filters by tab", () => {
    expect(parseDeletionFilter("stuck")).toBe("stuck");
    expect(parseDeletionFilter("x")).toBe("open");
    expect(deletionMatches(req({ status: "in_progress" }), "open")).toBe(true);
    expect(deletionMatches(req({ status: "completed" }), "open")).toBe(false);
    expect(deletionMatches(req({ status: "in_progress", stuck: true }), "stuck")).toBe(true);
  });
  it("describes each stage", () => {
    const now = new Date("2026-12-05T00:00:00Z");
    expect(deletionStage(req(), now).label).toBe("undo window: 3 days left");
    expect(deletionStage(req({ erase_after: "2026-12-05T10:00:00Z" }), now).label).toBe("undo window: 10 h left");
    expect(deletionStage(req({ erase_after: "2026-12-04T00:00:00Z" }), now).tone).toBe("amber");
    expect(deletionStage(req({ status: "in_progress", steps: { identity: "t" } }), now).label).toBe("erasing: 1/7");
    expect(deletionStage(req({ status: "in_progress", stuck: true }), now)).toEqual({ label: "stuck", tone: "coral" });
    expect(deletionStage(req({ status: "completed" }), now).label).toBe("erased");
  });
});

describe("dashboard attention list", () => {
  const kpis = (over: Partial<OpsKpiSnapshot>) => over as OpsKpiSnapshot;

  it("splits waiting from clear and counts in plain words", () => {
    const { waiting, clear } = needsAttention(kpis({ refunds_waiting: 1, oldest_refund_minutes: 20 }));
    expect(waiting).toMatchObject([{ title: "1 refund waiting", minutes: 20, tone: "amber", to: "/admin/payments" }]);
    expect(clear).toHaveLength(7);
    expect(clear).not.toContain("Refunds");
  });

  it("puts late queues before longer but still on-time waits", () => {
    const { waiting } = needsAttention(
      kpis({ kyc_queue_depth: 2, oldest_kyc_minutes: 130, police_checks_waiting: 1, oldest_police_minutes: 2000 })
    );
    expect(waiting.map((w) => [w.key, w.tone])).toEqual([
      ["kyc_queue_depth", "coral"],
      ["police_checks_waiting", "amber"],
    ]);
  });

  it("greets by India time", () => {
    expect(greeting(new Date("2026-12-15T04:00:00Z"))).toBe("Good morning"); // 9:30 IST
    expect(greeting(new Date("2026-12-15T07:00:00Z"))).toBe("Good afternoon"); // 12:30 IST
    expect(greeting(new Date("2026-12-15T18:45:00Z"))).toBe("Good morning"); // 00:15 IST
    expect(greeting(new Date("2026-12-15T13:00:00Z"))).toBe("Good evening"); // 18:30 IST
  });
});
