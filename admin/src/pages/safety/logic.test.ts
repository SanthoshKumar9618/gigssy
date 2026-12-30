import { describe, expect, it } from "vitest";
import { daysValid, noteValid, parseStatus, resolvedMessage, suspensionLabel } from "./logic";

describe("safety logic", () => {
  it("opens on the queue for an unknown status", () => {
    expect(parseStatus("dismissed")).toBe("dismissed");
    expect(parseStatus("nonsense")).toBe("open");
    expect(parseStatus(null)).toBe("open");
  });
  it("takes the same days and note lengths as the server", () => {
    for (const ok of ["", "1", "365"]) expect(daysValid(ok)).toBe(true);
    for (const bad of ["0", "366", "7.5", "-1", "week"]) expect(daysValid(bad)).toBe(false);
    expect(noteValid("  ok ")).toBe(false);
    expect(noteValid("spam")).toBe(true);
    expect(noteValid("x".repeat(301))).toBe(false);
  });
  it("tells an automatic hide from a staff suspension", () => {
    expect(suspensionLabel("auto")).toBe("hidden automatically");
    expect(suspensionLabel("staff")).toBe("suspended");
    expect(suspensionLabel(null)).toBeNull();
  });
  it("warns when dismissing leaves the person hidden", () => {
    expect(resolvedMessage("dismiss", true)).toMatch(/still hidden/);
    expect(resolvedMessage("warn", true)).toMatch(/still hidden/);
    expect(resolvedMessage("dismiss", false)).toBe("Report dismissed.");
    expect(resolvedMessage("suspend", true)).toBe("Account suspended.");
  });
});
