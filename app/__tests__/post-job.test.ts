/// <reference types="node" />
import fs from "fs";
import path from "path";
import {
  areaLabelTooExact,
  buildPostJobBody,
  filterMyPosts,
  jobStatusInfo,
  needsDecision,
  firstStepWithError,
  stepErrors,
  stepSlots,
  validatePostJob,
  type PostJobForm,
} from "../src/lib/postJob";

// 4 Dec 2026, 10:00 IST
const NOW = new Date("2026-12-04T04:30:00Z");
const PIN = { lat: 12.9784, lng: 77.6408 };

function form(over: Partial<PostJobForm> = {}): PostJobForm {
  return {
    category: "event_staff",
    title: "Registration desk staff",
    description: "Hand out badges at the front desk",
    pay: "800",
    payUnit: "fixed",
    payNote: "",
    slots: "2",
    dayOffset: 0,
    startTime: "14:00",
    hours: "4",
    areaLabel: "Indiranagar",
    address: "12, 100 Feet Road, Indiranagar",
    mapAddress: "",
    ...over,
  };
}

describe("validatePostJob", () => {
  it("accepts a complete form", () => {
    expect(validatePostJob(form(), PIN, NOW)).toEqual({});
  });

  it("names every missing or bad field", () => {
    const e = validatePostJob(
      form({ category: null, title: "x", description: "short", pay: "", slots: "0", startTime: "2pm", hours: "", areaLabel: "", address: "" }),
      null,
      NOW,
    );
    expect(Object.keys(e).sort()).toEqual(
      ["address", "areaLabel", "category", "description", "hours", "pay", "pin", "slots", "startTime", "title"].sort(),
    );
  });

  it("matches the server pay and slot limits", () => {
    expect(validatePostJob(form({ pay: "49" }), PIN, NOW).pay).toBe("At least ₹50.");
    expect(validatePostJob(form({ pay: "100001" }), PIN, NOW).pay).toMatch(/At most/);
    expect(validatePostJob(form({ slots: "21" }), PIN, NOW).slots).toBe("1 to 20.");
    expect(validatePostJob(form({ slots: "1.5" }), PIN, NOW).slots).toBe("1 to 20.");
  });

  it("refuses a start time that already passed today, not tomorrow", () => {
    expect(validatePostJob(form({ startTime: "09:00" }), PIN, NOW).startTime).toBe("That time has already passed.");
    expect(validatePostJob(form({ startTime: "09:00", dayOffset: 1 }), PIN, NOW).startTime).toBeUndefined();
  });

  it("limits the pay note to 80 characters", () => {
    expect(validatePostJob(form({ payNote: "x".repeat(81) }), PIN, NOW).payNote).toBeDefined();
  });
});

describe("the private address", () => {
  it("is not asked for when the map pin has one, and joins both when typed", () => {
    const pinned = form({ address: "", mapAddress: "100 Feet Road, Indiranagar, Bengaluru 560038" });
    expect(validatePostJob(pinned, PIN, NOW)).toEqual({});
    expect(buildPostJobBody(pinned, PIN, NOW).address).toBe("100 Feet Road, Indiranagar, Bengaluru 560038");
    expect(buildPostJobBody({ ...pinned, address: " Flat 302 " }, PIN, NOW).address).toBe(
      "Flat 302, 100 Feet Road, Indiranagar, Bengaluru 560038",
    );
  });

  it("is needed when the phone found none, and never passes the server's 300 characters", () => {
    expect(validatePostJob(form({ address: "", mapAddress: "" }), PIN, NOW).address).toBe("Enter the full address.");
    expect(buildPostJobBody(form({ mapAddress: "x".repeat(400) }), PIN, NOW).address).toHaveLength(300);
  });
});

describe("buildPostJobBody", () => {
  it("sends paise, IST times, the pin and today's urgency", () => {
    const body = buildPostJobBody(form({ payNote: "  + lunch " }), PIN, NOW);
    expect(body).toMatchObject({
      pay_amount_paise: 80_000,
      pay_note: "+ lunch",
      slots: 2,
      urgency: "today",
      starts_at: "2026-12-04T14:00:00+05:30",
      ends_at: "2026-12-04T12:30:00.000Z",
      lat: PIN.lat,
      lng: PIN.lng,
    });
  });

  it("sends no pay note when it is blank, and normal urgency for a later day", () => {
    const body = buildPostJobBody(form({ dayOffset: 1 }), PIN, NOW);
    expect(body.pay_note).toBeNull();
    expect(body.urgency).toBe("normal");
  });
});

describe("My posts helpers", () => {
  const jobs = ["open", "filled", "in_progress", "completed", "cancelled", "expired"].map((status) => ({ status }));

  it("splits active from past", () => {
    expect(filterMyPosts(jobs, "active").map((j) => j.status)).toEqual(["open", "filled", "in_progress"]);
    expect(filterMyPosts(jobs, "past").map((j) => j.status)).toEqual(["completed", "cancelled", "expired"]);
    expect(filterMyPosts(jobs, "all")).toHaveLength(6);
  });

  it("labels statuses, and survives one it doesn't know", () => {
    expect(jobStatusInfo("in_progress")).toEqual({ label: "In progress", tone: "amber" });
    // The server keeps a full gig "filled" until it is done; the words follow the clock.
    const start = "2026-12-06T04:30:00Z";
    expect(jobStatusInfo("filled", start, new Date("2026-12-06T04:29:00Z")).label).toBe("Filled");
    expect(jobStatusInfo("filled", start, new Date(start)).label).toBe("In progress");
    expect(jobStatusInfo("completed", start, new Date(start)).label).toBe("Completed");
    expect(jobStatusInfo("on_hold").label).toBe("on hold");
  });
});

// BR-06: the same cases the backend tests (contracts/area_label_cases.json).
describe("area label stays an area, not an address", () => {
  const cases = JSON.parse(
    fs.readFileSync(path.join(__dirname, "..", "..", "contracts", "area_label_cases.json"), "utf8"),
  ) as { allowed: string[]; rejected: string[] };

  it.each(cases.allowed)("allows %s", (label) => expect(areaLabelTooExact(label)).toBe(false));
  it.each(cases.rejected)("rejects %s", (label) => expect(areaLabelTooExact(label)).toBe(true));

  it("shows the message on the area field", () => {
    const e = validatePostJob(form({ areaLabel: "12, 5th Cross, Indiranagar" }), PIN, NOW);
    expect(Object.keys(e)).toEqual(["areaLabel"]);
    expect(e.areaLabel).toMatch(/Only the area name/);
  });
});

describe("needsDecision (U2 client home)", () => {
  const g = (id: string, status: string, pending: number | undefined, starts = "2026-12-06T03:30:00Z") => ({
    job_id: id,
    title: id,
    status,
    starts_at: starts,
    pending,
    interested: pending ?? 0,
  });

  it("picks the open gig with the most people waiting; ties go to the one starting first", () => {
    const r = needsDecision([
      g("late", "open", 2, "2026-12-08T03:30:00Z"),
      g("soon", "open", 2, "2026-12-06T03:30:00Z"),
      g("one", "open", 1),
    ]);
    expect(r.top?.job_id).toBe("soon");
    expect(r.more).toBe(2);
  });

  it("ignores filled, finished and nobody-waiting gigs, and an older server without `pending`", () => {
    const r = needsDecision([g("f", "filled", 4), g("c", "completed", 2), g("z", "open", 0), g("old", "open", undefined)]);
    expect(r).toEqual({ top: null, more: 0 });
  });
});

describe("post form steps (U4)", () => {
  const errs = { title: "t", pay: "p", startTime: "s", pin: "x" };

  it("splits the errors by step; the review step has none of its own", () => {
    expect(stepErrors(errs, 1)).toEqual({ title: "t", pay: "p" });
    expect(stepErrors(errs, 2)).toEqual({ startTime: "s", pin: "x" });
    expect(stepErrors(errs, 3)).toEqual({});
  });

  it("finds the first step that needs fixing", () => {
    expect(firstStepWithError(errs)).toBe(1);
    expect(firstStepWithError({ hours: "h" })).toBe(2);
    expect(firstStepWithError({})).toBeNull();
  });

  it("keeps the people stepper between 1 and the maximum", () => {
    expect(stepSlots("1", -1)).toBe("1");
    expect(stepSlots("3", 1)).toBe("4");
    expect(stepSlots("20", 1)).toBe("20");
    expect(stepSlots("abc", 1)).toBe("2");
  });
});
