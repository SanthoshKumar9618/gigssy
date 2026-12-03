import { istDateKey, istIso, parseHhMm } from "../src/lib/time";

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
