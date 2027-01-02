/** The calendar page: gigs by the Indian day they start, what was earned, days off. */
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import CalendarScreen from "../app/calendar";
import { byDay, type CalendarGig, earnedOn, firstShown, gigState, onBreak } from "../src/lib/calendar";

const mockPush = jest.fn();
let mockParams: { day?: string; n?: string } = {};
const mockInvalidate = jest.fn();
let mockFocus: () => void = () => undefined;
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush }),
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (fn: () => void) => {
    mockFocus = fn;
  },
}));
jest.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: mockInvalidate }) }));
let mockCal: (month: string) => unknown;
let mockAvail: unknown;
let mockRem: (month: string) => unknown;
jest.mock("../src/api/queries", () => ({
  queryKeys: { calendar: ["me", "calendar"], reminders: ["me", "reminders"] },
  useCalendar: (m: string) => mockCal(m),
  useAvailability: () => mockAvail,
  useReminders: (m: string) => mockRem(m),
}));

const ok = (data: unknown) => ({ isSuccess: true, isPending: false, isError: false, isFetching: false, isRefetching: false, data, refetch: jest.fn() });
const gig = (over: Partial<CalendarGig>): CalendarGig => ({
  kind: "work",
  job_id: "j1",
  title: "Stage crew",
  category: "event_staff",
  area_label: "Indiranagar",
  job_status: "filled",
  application_status: "unlocked",
  starts_at: "2027-01-15T04:30:00Z", // 10:00 in India
  ends_at: "2027-01-15T06:30:00Z",
  pay_paise: 120_000,
  ...over,
});
const DONE = gig({ job_id: "j2", title: "Lunch delivery", starts_at: "2027-01-05T18:45:00Z", ends_at: "2027-01-05T20:00:00Z", job_status: "completed", application_status: "completed", pay_paise: 45_000 });
const POSTED = gig({ kind: "posted", job_id: "j3", title: "Move a sofa", application_status: null, job_status: "open" });
const SAVED = gig({ kind: "saved", job_id: "j4", title: "Dog walk", application_status: null, job_status: "open", starts_at: "2027-01-20T04:30:00Z", ends_at: "2027-01-20T05:30:00Z" });
const ALL = [DONE, gig({}), POSTED, SAVED];

beforeEach(() => {
  jest.useFakeTimers({ now: new Date("2027-01-15T02:00:00Z"), doNotFake: ["setImmediate", "nextTick", "queueMicrotask", "setTimeout", "clearTimeout"] });
  mockPush.mockReset();
  mockInvalidate.mockReset();
  mockParams = {};
  mockRem = (month) => ok({ month, first_month: null, items: [] });
  mockAvail = ok({ available_today: false, week: [], paused_from: null, paused_to: null });
  mockCal = (month) => ok({ month, first_month: "2026-12", items: month === "2027-01" ? ALL : [] });
});
afterEach(() => jest.useRealTimers());

describe("the rules", () => {
  it("puts a gig on its day in India, not in UTC", () => {
    expect([...byDay(ALL).keys()]).toEqual(["2027-01-06", "2027-01-15", "2027-01-20"]);
  });

  it("counts as earned only finished work, never what the person posted", () => {
    expect(earnedOn([DONE, gig({}), { ...POSTED, job_status: "completed" }])).toBe(45_000);
  });

  it("opens on today, else the first day with a gig, else the 1st", () => {
    expect(firstShown("2027-01", "2027-01-15", byDay(ALL).keys())).toBe("2027-01-15");
    expect(firstShown("2027-01", "2027-03-01", byDay(ALL).keys())).toBe("2027-01-06");
    expect(firstShown("2027-02", "2027-01-15", [])).toBe("2027-02-01");
  });

  it("knows the days off, both ends included", () => {
    const away = { from: "2027-01-10", to: "2027-01-12" };
    expect(["2027-01-09", "2027-01-10", "2027-01-12", "2027-01-13"].map((d) => onBreak(d, away))).toEqual([false, true, true, false]);
    expect(onBreak("2027-01-10", null)).toBe(false);
  });

  it("uses the same status words as Applied and My gigs", () => {
    expect(gigState(gig({ application_status: "pending", job_status: "expired" })).label).toBe("Expired");
    expect(gigState({ ...POSTED, job_status: "cancelled" }).tone).toBe("coral");
  });
});

it("shows today's work and posted gigs apart, and opens a gig", async () => {
  await render(<CalendarScreen />);
  expect(screen.getByText("Today, 15 Jan 2027")).toBeOnTheScreen();
  expect(screen.getByText("Stage crew")).toBeOnTheScreen();
  expect(screen.getByText("Move a sofa")).toBeOnTheScreen();
  expect(screen.queryByText("Lunch delivery")).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: /^Move a sofa/ }));
  expect(mockPush).toHaveBeenCalledWith("/jobs/j3");
});

it("a past day says what was done and earned", async () => {
  await render(<CalendarScreen />);
  await fireEvent.press(screen.getByRole("button", { name: "6 Jan 2027, Your work: 1" }));
  expect(screen.getByText("Lunch delivery")).toBeOnTheScreen();
  expect(screen.getByText("Earned ₹450")).toBeOnTheScreen();
  expect(screen.queryByText("Stage crew")).toBeNull();
});

it("a saved gig says when we remind; an empty day says so", async () => {
  await render(<CalendarScreen />);
  await fireEvent.press(screen.getByRole("button", { name: "20 Jan 2027, Saved: 1" }));
  expect(screen.getByText(/remind you 2 hours before/)).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole("button", { name: "21 Jan 2027" }));
  expect(screen.getByText("Nothing on this day.")).toBeOnTheScreen();
});

it("marks the days of a break", async () => {
  mockAvail = ok({ available_today: false, week: [], paused_from: "2027-01-21", paused_to: "2027-01-22" });
  await render(<CalendarScreen />);
  await fireEvent.press(screen.getByRole("button", { name: "21 Jan 2027, Take a break" }));
  expect(screen.getByText(/^No new-gig alerts/)).toBeOnTheScreen();
});

it("goes back to the first month with a gig, and up to a year ahead", async () => {
  await render(<CalendarScreen />);
  await fireEvent.press(screen.getByRole("button", { name: "Month before" }));
  expect(screen.getByText("December 2026")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Month before" })).toBeDisabled();
  for (let i = 0; i < 13; i++) await fireEvent.press(screen.getByRole("button", { name: "Month after" }));
  expect(screen.getByText("January 2028")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Month after" })).toBeDisabled();
});

it("keeps the month visible while loading, and says when it failed", async () => {
  mockCal = () => ({ ...ok(undefined), isPending: true });
  const { rerender } = await render(<CalendarScreen />);
  expect(screen.getByText("January 2027")).toBeOnTheScreen();
  expect(screen.queryByText("Nothing on this day.")).toBeNull(); // not known yet
  mockCal = () => ({ ...ok(undefined), isError: true, error: new Error("x") });
  await rerender(<CalendarScreen />);
  expect(screen.getByRole("button", { name: "Try again" })).toBeOnTheScreen();
});

it("asks again when the person comes back to it", async () => {
  await render(<CalendarScreen />);
  mockFocus();
  expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ["me", "calendar"] }, { cancelRefetch: false });
  expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ["me", "reminders"] }, { cancelRefetch: false });
});

describe("own reminders", () => {
  const NOTE = { reminder_id: "r1", text: "Buy soap", at: "2027-01-17T19:30:00Z", minutes_before: 60 }; // 1:00 am on the 18th in India
  beforeEach(() => {
    mockRem = (month) => ok({ month, first_month: "2026-11", items: month === "2027-01" ? [NOTE] : [] });
  });

  it("stand on their day in India, and open to be changed", async () => {
    await render(<CalendarScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "18 Jan 2027, My reminders: 1" }));
    expect(screen.queryByText("Nothing on this day.")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Buy soap, 1:00 am" }));
    expect(mockPush).toHaveBeenCalledWith("/reminder?id=r1&day=2027-01-18");
  });

  it("can be added for today and later, not for a day that is over", async () => {
    await render(<CalendarScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Add reminder" }));
    expect(mockPush).toHaveBeenCalledWith("/reminder?day=2027-01-15");
    await fireEvent.press(screen.getByRole("button", { name: "14 Jan 2027" }));
    expect(screen.queryByRole("button", { name: "Add reminder" })).toBeNull();
  });

  it("an alert opens its day, and the same day again after another was tapped", async () => {
    mockParams = { day: "2027-01-18", n: "1" };
    const { rerender } = await render(<CalendarScreen />);
    expect(screen.getByText("Buy soap")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "19 Jan 2027" }));
    expect(screen.queryByText("Buy soap")).toBeNull();
    mockParams = { day: "2027-01-18", n: "2" };
    await rerender(<CalendarScreen />);
    expect(screen.getByText("Buy soap")).toBeOnTheScreen();
  });

  it("the months go back to the first reminder", async () => {
    await render(<CalendarScreen />);
    for (let i = 0; i < 2; i++) await fireEvent.press(screen.getByRole("button", { name: "Month before" }));
    expect(screen.getByText("November 2026")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Month before" })).toBeDisabled();
  });

  it("when they can't load, the gigs stay and it says so", async () => {
    mockRem = () => ({ ...ok(undefined), isSuccess: false, isError: true, error: new Error("x") });
    await render(<CalendarScreen />);
    expect(screen.getByText("Stage crew")).toBeOnTheScreen();
    expect(screen.getByText("Couldn't load your reminders.")).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Add reminder" })).toBeNull();
  });
});
