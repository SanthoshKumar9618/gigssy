import { en } from "../src/i18n/en";
import { LANGUAGES, type StringKey, translateIn } from "../src/i18n";
import { READY_JOBS, detailGroups, hasDetail, readyJobs, toggleDetail, wroteText } from "../src/lib/readyJobs";

jest.mock("expo-secure-store", () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn() }));

const CODES = Object.keys(READY_JOBS);
const KEYS = (Object.keys(en) as StringKey[]).filter((k) => /^(rj|rd|ready)\./.test(k));

describe("the list", () => {
  it("has three jobs for each of the 20 categories, and none for Other or an unknown one", () => {
    expect(CODES).toHaveLength(20);
    for (const code of CODES) expect(readyJobs(code)).toHaveLength(3);
    for (const code of ["other", "new_on_the_server", null]) {
      expect(readyJobs(code)).toEqual([]);
      expect(detailGroups(code)).toEqual([]);
    }
  });

  it("uses every text, so none is left over", () => {
    const used = CODES.flatMap((c) => [...readyJobs(c).flatMap((j) => [j.title, j.description]), ...detailGroups(c).flat()]);
    expect([...new Set<string>(used)].sort()).toEqual(KEYS.filter((k) => !k.startsWith("ready.")).sort());
  });

  it.each(LANGUAGES.map((l) => l.code))("has every text in %s, long enough for the server", (lang) => {
    for (const key of KEYS) expect(translateIn(lang, key).trim()).not.toBe("");
    for (const code of CODES) {
      const titles = readyJobs(code).map((j) => translateIn(lang, j.title));
      expect(new Set(titles).size).toBe(3);
      for (const job of readyJobs(code)) {
        expect(translateIn(lang, job.title).length).toBeGreaterThanOrEqual(5);
        expect(translateIn(lang, job.title).length).toBeLessThanOrEqual(120);
        expect(translateIn(lang, job.description).length).toBeGreaterThanOrEqual(10);
      }
      // Two chips with the same words would switch each other on.
      const details = detailGroups(code).flat().map((k) => translateIn(lang, k));
      expect(new Set(details).size).toBe(details.length);
    }
  });

  it.each(["hi", "kn", "te"] as const)("is really translated to %s", (lang) => {
    const same = KEYS.filter((k) => translateIn(lang, k) === en[k]);
    expect(same).toEqual([]);
  });
});

describe("details", () => {
  const SIZE = ["1 BHK", "2 BHK", "3 BHK"];
  it("adds a line, and takes only that line out again", () => {
    const one = toggleDetail("Clean the house.", "2 BHK", SIZE);
    expect(one).toBe("Clean the house.\n2 BHK");
    const two = toggleDetail(one, "Bring materials", ["Materials provided", "Bring materials"]);
    expect(toggleDetail(two, "2 BHK", SIZE)).toBe("Clean the house.\nBring materials");
    expect(toggleDetail("", "2 BHK", SIZE)).toBe("2 BHK");
  });

  it("keeps one of a group, and never touches a longer line with the same words", () => {
    expect(toggleDetail("Clean.\n2 BHK", "3 BHK", SIZE)).toBe("Clean.\n3 BHK");
    const typed = "Clean the 2 BHK on the left.";
    expect(hasDetail(typed, "2 BHK")).toBe(false);
    expect(toggleDetail(toggleDetail(typed, "2 BHK", SIZE), "2 BHK", SIZE)).toBe(typed);
  });
});

describe("did the client write something?", () => {
  const filled = { title: "Kitchen cleaning", description: "Clean the kitchen." };
  const tapped = ["1 BHK"];
  it("not when it is empty, as filled in, or filled in plus tapped details", () => {
    expect(wroteText({ title: " ", description: "" }, null, tapped)).toBe(false);
    expect(wroteText(filled, filled, tapped)).toBe(false);
    expect(wroteText({ ...filled, description: "Clean the kitchen.\n1 BHK" }, filled, tapped)).toBe(false);
  });
  it("yes after any change, and for text that came from somewhere else", () => {
    expect(wroteText({ ...filled, title: "Kitchen" }, filled, tapped)).toBe(true);
    expect(wroteText({ ...filled, description: "Clean the kitchen.\n1 BHK\nRing twice." }, filled, tapped)).toBe(true);
    expect(wroteText(filled, null, tapped)).toBe(true);
  });
});
