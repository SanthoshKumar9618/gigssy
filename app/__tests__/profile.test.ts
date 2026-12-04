import {
  MAX_SKILLS,
  PLACEHOLDER_NAME,
  editableName,
  nameProblem,
  rolesFor,
  startModeFor,
  tidyName,
  toggleSkill,
} from "../src/lib/profile";

describe("profile rules", () => {
  it("tidies spaces in a name", () => {
    expect(tidyName("  Asha   Rao ")).toBe("Asha Rao");
  });

  it("explains a bad name and accepts a good one", () => {
    expect(nameProblem(" A ")).toMatch(/at least 2/);
    expect(nameProblem("x".repeat(81))).toMatch(/80/);
    expect(nameProblem("gigssy  user")).toMatch(/own name/);
    expect(nameProblem("Asha Rao")).toBeNull();
  });

  it("never prefills the placeholder name", () => {
    expect(editableName(PLACEHOLDER_NAME)).toBe("");
    expect(editableName("Asha Rao")).toBe("Asha Rao");
  });

  it("maps the intent to roles and the starting mode", () => {
    expect(rolesFor("both")).toEqual(["freelancer", "client"]);
    expect(rolesFor("client")).toEqual(["client"]);
    expect(startModeFor("client")).toBe("client");
    expect(startModeFor("both")).toBe("freelancer");
  });

  it("toggles skills without going over the limit", () => {
    expect(toggleSkill(["delivery"], "delivery")).toEqual([]);
    expect(toggleSkill([], "delivery")).toEqual(["delivery"]);
    const full = Array.from({ length: MAX_SKILLS }, (_, i) => `c${i}`);
    expect(toggleSkill(full, "extra")).toBe(full);
  });
});
