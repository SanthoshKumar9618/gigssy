import { describe, expect, it } from "vitest";
import type { DeletionRequestItem } from "../../api/types";
import {
  deletionMatches,
  deletionStage,
  formatAge,
  kpiTone,
  missingSteps,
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
