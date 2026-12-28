import { describe, expect, it } from "vitest";
import type { WeekMetrics, WeeklyMetrics } from "../../api/types";
import { axisTicks, cohortCsv, csvCell, csvName, fullWeeksWithData, minutesText, pctText, toCsv, weekLabel, weeklyCsv } from "./logic";

const week = (over: Partial<WeekMetrics> = {}): WeekMetrics => ({
  week_start: "2026-12-07",
  partial: false,
  new_freelancers: 3,
  new_clients: 2,
  jobs_posted: 5,
  applications: 9,
  hires: 4,
  unlocks: 2,
  unlock_to_hire_pct: 50,
  median_response_minutes: 42.5,
  finished: 4,
  no_shows: 1,
  no_show_rate_pct: 25,
  unlock_paid_paise: 9800,
  boost_paid_paise: 4900,
  plan_paid_paise: 5782,
  ...over,
});

const METRICS: WeeklyMetrics = {
  generated_at: "2026-12-09T16:00:00Z",
  timezone: "Asia/Kolkata",
  weeks: [week({ week_start: "2026-12-07", partial: true }), week({ week_start: "2026-11-30" })],
  freelancer_cohorts: [
    { week_start: "2026-12-07", size: 4, retention_pct: [null, null, null, null] },
    { week_start: "2026-11-30", size: 10, retention_pct: [40, null, null, null] },
  ],
  client_cohorts: [{ week_start: "2026-11-30", size: 2, retention_pct: [50, null, null, null] }],
};

describe("formatting", () => {
  it("labels a week by its Monday, whatever the browser's timezone", () => {
    expect(weekLabel("2026-12-07")).toBe("7 Dec");
  });
  it("shows a dash, never 0, when there's nothing to measure", () => {
    expect(pctText(null)).toBe("—");
    expect(pctText(12.5)).toBe("12.5%");
    expect(minutesText(null)).toBe("—");
    expect(minutesText(42.4)).toBe("42 min");
    expect(minutesText(150)).toBe("2.5 h");
  });
  it("counts only complete weeks that have activity toward the 8-week goal", () => {
    const empty = week({ unlocks: 0, finished: 0, applications: 0 });
    expect(fullWeeksWithData([week({ partial: true }), week(), empty])).toBe(1);
  });
});

describe("CSV", () => {
  it("quotes commas, quotes and newlines; blocks spreadsheet formulas", () => {
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell(-5)).toBe("-5");
    expect(csvCell(null)).toBe("");
    expect(toCsv(["x", "y"], [[1, "two\nlines"]])).toBe('x,y\r\n1,"two\nlines"\r\n');
  });

  it("weekly CSV is oldest first, money in rupees, partial week marked", () => {
    const lines = weeklyCsv(METRICS).trim().split("\r\n");
    expect(lines[0]).toMatch(/^week_start_ist,complete_week,/);
    expect(lines[1]).toBe("2026-11-30,true,3,2,5,9,4,2,50,42.5,4,1,25,98.00,49.00,57.82");
    expect(lines[2].startsWith("2026-12-07,false,")).toBe(true);
    expect(lines).toHaveLength(3);
  });

  it("cohort CSV has both roles, empty cells for weeks not over", () => {
    const lines = cohortCsv(METRICS).trim().split("\r\n");
    expect(lines).toEqual([
      "role,signup_week_ist,size,week1_active_pct,week2_active_pct,week3_active_pct,week4_active_pct",
      "freelancer,2026-11-30,10,40,,,",
      "freelancer,2026-12-07,4,,,,",
      "client,2026-11-30,2,50,,,",
    ]);
  });

  it("names files by kind and date", () => {
    expect(csvName("weekly", METRICS.generated_at)).toBe("gigssy-weekly-2026-12-09.csv");
  });
});

describe("chart axis", () => {
  it.each([
    [1, [0, 1]],
    [4, [0, 1, 2, 3, 4]],
    [9, [0, 5, 10]],
    [100, [0, 50, 100]],
    [136, [0, 50, 100, 150]],
    [2500, [0, 1000, 2000, 3000]],
  ])("covers %i with round steps", (max, ticks) => {
    expect(axisTicks(max)).toEqual(ticks);
  });
});
