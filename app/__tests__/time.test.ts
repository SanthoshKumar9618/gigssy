import { endTime, formatTime, istDateKey, istIso, parseHhMm, stepHours, suggestedStart, timeFrom12h, timeTo12h } from "../src/lib/time";

describe("IST time helpers (post-a-gig form)", () => {
  it("uses the IST date even when UTC is still the previous day", () => {
    // 20:00 UTC on 3 Dec = 01:30 IST on 4 Dec
    expect(istDateKey(0, new Date("2026-12-03T20:00:00Z"))).toBe("2026-12-04");
    expect(istDateKey(1, new Date("2026-12-03T20:00:00Z"))).toBe("2026-12-05");
  });

  it("parses 24-hour times and rejects nonsense", () => {
    expect(parseHhMm("09:30")).toEqual({ h: 9, m: 30 });
    expect(parseHhMm("9.05")).toEqual({ h: 9, m: 5 });
    expect(parseHhMm("24:00")).toBeNull();
    expect(parseHhMm("7pm")).toBeNull();
  });

  it("builds an ISO string with the +05:30 offset", () => {
    const iso = istIso("2026-12-04", 9, 30);
    expect(iso).toBe("2026-12-04T09:30:00+05:30");
    expect(new Date(iso).toISOString()).toBe("2026-12-04T04:00:00.000Z");
  });
});

describe("choosing a time by tapping", () => {
  it("goes between 24-hour and AM / PM, with midnight and noon right", () => {
    for (const [h24, shown] of [["00:00", "12:00 AM"], ["09:30", "9:30 AM"], ["12:15", "12:15 PM"], ["23:45", "11:45 PM"]]) {
      expect(formatTime(h24)).toBe(shown);
      expect(timeFrom12h(timeTo12h(h24)!)).toBe(h24);
    }
  });

  it("says when the gig ends, and when that is the next day", () => {
    expect(endTime("09:30", 4)).toEqual({ time: "13:30", nextDay: false });
    expect(endTime("22:00", 4)).toEqual({ time: "02:00", nextDay: true });
    expect(endTime("", 4)).toBeNull();
  });

  it("keeps hours between 1 and 24", () => {
    expect([stepHours("1", -1), stepHours("4", 1), stepHours("24", 1)]).toEqual(["1", "5", "24"]);
  });

  it("suggests a time today that has not passed", () => {
    expect(suggestedStart(0, new Date("2026-12-04T04:40:00Z"))).toBe("12:00"); // 10:10 IST
    expect(suggestedStart(0, new Date("2026-12-04T17:40:00Z"))).toBe("23:00"); // 23:10 IST
    expect(suggestedStart(1)).toBe("09:00");
  });
});
