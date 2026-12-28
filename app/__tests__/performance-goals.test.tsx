/** Redesign 6.9: your performance, the monthly goal with its badges, and when you can work. */
import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import AvailabilityScreen from "../app/availability";
import GoalsScreen from "../app/goals";
import PerformanceScreen from "../app/performance";
import { ApiError } from "../src/api/errors";
import {
  againstBefore,
  badges,
  goalView,
  type HiringStats,
  monthDays,
  niceTop,
  parseGoal,
  pickBreak,
  shortDuration,
  toggleDay,
  toggleSlot,
  type WorkStats,
} from "../src/lib/stats";

const mockRouter = { push: jest.fn() };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter }));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
const mockApi = { put: jest.fn(), delete: jest.fn() };
jest.mock("../src/api/instance", () => ({
  api: { put: (...a: unknown[]) => mockApi.put(...a), delete: (...a: unknown[]) => mockApi.delete(...a) },
}));
let mockMode = "freelancer";
jest.mock("../src/state/RoleContext", () => ({ useRoleMode: () => ({ mode: mockMode }) }));
let mockWork: unknown;
let mockHiring: unknown;
let mockSaved: unknown;
let mockPolice = "none";
jest.mock("../src/api/queries", () => ({
  queryKeys: { workStats: ["me", "stats", "work"], availability: ["me", "availability"], publicProfile: (id: string) => ["users", id, "public"] },
  useWorkStats: () => mockWork,
  useHiringStats: () => mockHiring,
  useAvailability: () => mockSaved,
  useMe: () => ({ data: { user_id: "me-1", police_status: mockPolice } }),
  useNotificationPrefs: () => ({ data: undefined }),
}));

const ok = (data: unknown) => ({
  isPending: false, isError: false, isFetching: false, isRefetching: false, isFetchedAfterMount: true, data, refetch: jest.fn(),
}); // prettier-ignore
const WEEKS = ["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21"];
const WORK: WorkStats = {
  month: "2026-12",
  earned_paise: 450_000,
  earned_before_paise: 360_000,
  goal_paise: 800_000,
  last_gig_title: "Stage crew",
  last_gig_paise: 120_000,
  weeks: WEEKS.map((starts_on, i) => ({ starts_on, earned_paise: i * 50_000 })),
  streak_weeks: 3,
  gigs_done: 14,
  gigs_this_month: 3,
  rating_avg: 4.9,
  rating_count: 12,
  five_star_count: 10,
  decided: 9,
  hired: 6,
  no_shows: 0,
  repeat_clients: 2,
};
const HIRING: HiringStats = {
  weeks: WEEKS.slice(2).map((starts_on, i) => ({ starts_on, posted: i, filled: Math.max(0, i - 1) })),
  posted: 15,
  filled: 10,
  still_open: 2,
  first_applicant_minutes: 22,
  fill_minutes: 84,
  rehired: 3,
  rating_avg: 4.8,
  rating_count: 5,
};
const NOTHING = { available_today: false, week: [], paused_from: null, paused_to: null };

async function show(page: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: Infinity }, queries: { gcTime: Infinity } } });
  await render(<QueryClientProvider client={client}>{page}</QueryClientProvider>);
}
const tap = async (role: "button" | "checkbox" | "switch" | "link", name: string | RegExp) => {
  await fireEvent.press(screen.getByRole(role, { name }));
  await act(async () => undefined);
};

beforeEach(() => {
  jest.clearAllMocks();
  mockMode = "freelancer";
  mockPolice = "none";
  mockWork = ok(WORK);
  mockHiring = ok(HIRING);
  mockSaved = ok(NOTHING);
  mockApi.put.mockResolvedValue(undefined);
  mockApi.delete.mockResolvedValue(undefined);
});

describe("the sums", () => {
  it("compares with last month, and says nothing when both are empty", () => {
    expect(againstBefore(WORK)).toEqual({ up: true, text: "↑ ₹900 vs last month, same days" });
    expect(againstBefore({ earned_paise: 0, earned_before_paise: 5_000 })).toEqual({ up: false, text: "↓ ₹50 vs last month, same days" });
    expect(againstBefore({ earned_paise: 0, earned_before_paise: 0 })).toBeNull();
  });

  it("never rounds a goal up to reached", () => {
    expect(goalView(WORK)).toEqual({ percent: 56, reached: false, toGo: "3 more gigs like Stage crew get you there." });
    expect(goalView({ ...WORK, earned_paise: 799_900 })).toMatchObject({ percent: 99, reached: false, toGo: "1 more gig like Stage crew gets you there." });
    expect(goalView({ ...WORK, earned_paise: 900_000 })).toEqual({ percent: 100, reached: true, toGo: null });
    expect(goalView({ ...WORK, last_gig_title: null, last_gig_paise: null })?.toGo).toBeNull();
    expect(goalView({ ...WORK, goal_paise: null })).toBeNull();
  });

  it.each(["", "abc", "99", "1000001", "500.5", "-500"])("refuses %p as a goal", (text) => {
    expect(parseGoal(text)).toBe("Enter whole rupees from ₹100 to ₹1000000.");
  });

  it("reads a goal as people type it", () => {
    expect(parseGoal("8,000")).toBe(800_000);
    expect(parseGoal("₹ 100")).toBe(10_000);
  });

  it("has round chart tops and short times", () => {
    expect([0, 1, 3, 7, 10, 45_000, 350_000].map(niceTop)).toEqual([1, 1, 5, 10, 10, 50_000, 500_000]);
    expect([0, 22, 60, 84, 660, 2880, 4400].map(shortDuration)).toEqual(["0m", "22m", "1h", "1.4h", "11h", "2d", "3d"]);
  });

  it("gives a badge only for what really happened", () => {
    const earned = (s: Partial<WorkStats>, police = false) => badges({ ...WORK, ...s }, police).filter((b) => b.earned).map((b) => b.code);
    expect(earned({})).toEqual(["first", "stars", "there"]);
    expect(earned({ no_shows: 1 }, true)).toEqual(["first", "stars", "police"]);
    expect(earned({ gigs_done: 0, five_star_count: 0 })).toEqual([]);
    expect(earned({ gigs_done: 50, repeat_clients: 5 })).toEqual(["first", "stars", "there", "repeat", "fifty"]);
  });

  it("turns a time or a whole day on and off", () => {
    expect(toggleSlot([], "mon_morning")).toEqual(["mon_morning"]);
    expect(toggleSlot(["mon_morning"], "mon_morning")).toEqual([]);
    const day = toggleDay(["mon_morning", "sun_evening"], "mon");
    expect(day).toEqual(["sun_evening", "mon_morning", "mon_afternoon", "mon_evening"]);
    expect(toggleDay(day, "mon")).toEqual(["sun_evening"]);
  });

  it("picks a break with two taps and starts again on the third", () => {
    const first = pickBreak({ from: null, to: null }, "2026-12-28");
    expect(first).toEqual({ from: "2026-12-28", to: null });
    expect(pickBreak(first, "2027-01-02")).toEqual({ from: "2026-12-28", to: "2027-01-02" });
    expect(pickBreak(first, "2026-12-26")).toEqual({ from: "2026-12-26", to: null });
    expect(pickBreak({ from: "2026-12-28", to: "2027-01-02" }, "2026-12-30")).toEqual({ from: "2026-12-30", to: null });
  });

  it("starts the calendar's weeks on Monday", () => {
    const feb = monthDays("2027-02"); // 1 February 2027 is a Monday
    expect([feb.length, feb[0]]).toEqual([28, "2027-02-01"]);
    const dec = monthDays("2026-12"); // a Tuesday
    expect(dec.slice(0, 2)).toEqual([null, "2026-12-01"]);
    expect(dec).toHaveLength(32);
  });
});

describe("Your performance", () => {
  it("shows a worker's numbers and opens the goal", async () => {
    await show(<PerformanceScreen />);
    expect(screen.getByText("Earned in December")).toBeOnTheScreen();
    expect(screen.getByText("₹4500")).toBeOnTheScreen();
    expect(screen.getByText("56%")).toBeOnTheScreen();
    for (const tile of ["14 gigs done, 3 this month", "4.9 rating from clients (12)", "67% hired, 6 of 9 answered", "0 no-shows"]) {
      expect(screen.getByLabelText(tile)).toBeOnTheScreen();
    }
    await tap("button", "Goal and badges");
    expect(mockRouter.push).toHaveBeenCalledWith("/goals");
  });

  it("tells the numbers of a week that is tapped", async () => {
    await show(<PerformanceScreen />);
    expect(screen.getByRole("button", { name: "This week: ₹3500" })).toBeSelected();
    await tap("button", "Week from 9 Nov: ₹500");
    expect(screen.getByRole("button", { name: "Week from 9 Nov: ₹500" })).toBeSelected();
    expect(screen.getByText("₹500")).toBeOnTheScreen();
  });

  it("offers the police check only to someone who hasn't got or asked for one", async () => {
    await show(<PerformanceScreen />);
    await tap("link", /^Get more kinds of gigs/);
    expect(mockRouter.push).toHaveBeenCalledWith("/police-check");
    await screen.unmount();
    mockPolice = "cleared";
    await show(<PerformanceScreen />);
    expect(screen.queryByText("Get more kinds of gigs")).toBeNull();
  });

  it("has dashes and words for a new person, no empty chart", async () => {
    mockWork = ok({
      ...WORK, earned_paise: 0, earned_before_paise: 0, goal_paise: null, last_gig_title: null, last_gig_paise: null,
      gigs_done: 0, gigs_this_month: 0, rating_avg: null, rating_count: 0, decided: 0, hired: 0,
    }); // prettier-ignore
    await show(<PerformanceScreen />);
    expect(screen.getByText("Your weeks appear here after your first finished gig.")).toBeOnTheScreen();
    expect(screen.queryAllByTestId("bar")).toHaveLength(0);
    expect(screen.getByLabelText("– hired, 0 of 0 answered")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Set a goal" })).toBeOnTheScreen();
  });

  it("opens on the hiring side for a client, with both bars named", async () => {
    mockMode = "client";
    await show(<PerformanceScreen />);
    expect(screen.getByText("10 of 15 filled")).toBeOnTheScreen();
    expect(screen.getByText("2 still open")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "This week: 5 posted, 4 filled" })).toBeOnTheScreen();
    for (const tile of ["22m to the first applicant", "1.4h to fill a gig", "3 people worked for you again", "4.8 rating from workers (5)"]) {
      expect(screen.getByLabelText(tile)).toBeOnTheScreen();
    }
    await tap("link", /^Rehire people/);
    expect(mockRouter.push).toHaveBeenCalledWith("/favourites");
    await tap("button", "My work");
    expect(screen.getByText("Earned in December")).toBeOnTheScreen();
  });

  it("asks a client without gigs to post one, and can try again after an error", async () => {
    mockMode = "client";
    mockHiring = ok({ ...HIRING, posted: 0, filled: 0, still_open: 0, first_applicant_minutes: null, fill_minutes: null });
    await show(<PerformanceScreen />);
    expect(screen.getByText("You posted no gigs in the last 6 weeks.")).toBeOnTheScreen();
    expect(screen.getByLabelText("– to fill a gig")).toBeOnTheScreen();
    await screen.unmount();
    const failed = { ...ok(undefined), isError: true, error: new Error("x") };
    mockHiring = failed;
    await show(<PerformanceScreen />);
    await tap("button", "Try again");
    expect(failed.refetch).toHaveBeenCalled();
  });
});

describe("Your goal", () => {
  it("shows how far, the weeks in a row and the badges", async () => {
    mockPolice = "cleared";
    await show(<GoalsScreen />);
    expect(screen.getByText("₹4500 / ₹8000")).toBeOnTheScreen();
    expect(screen.getByText("3 more gigs like Stage crew get you there.")).toBeOnTheScreen();
    expect(screen.getByText("3 weeks in a row")).toBeOnTheScreen();
    for (const b of ["First gig, Earned", "Police verified, Earned", "5 repeat clients, 2 of 5", "50 gigs, 14 of 50"]) {
      expect(screen.getByLabelText(b)).toBeOnTheScreen();
    }
  });

  it("sets a first goal", async () => {
    mockWork = ok({ ...WORK, goal_paise: null });
    await show(<GoalsScreen />);
    await tap("button", "Set a goal");
    expect(screen.queryByRole("button", { name: "Remove goal" })).toBeNull();
    await tap("button", "Save goal");
    expect(screen.getByText(/^Enter whole rupees/)).toBeOnTheScreen();
    expect(mockApi.put).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByLabelText("Each month"), "12000");
    await tap("button", "Save goal");
    expect(mockApi.put).toHaveBeenCalledWith("/v1/me/goal", { body: { monthly_paise: 1_200_000 } });
    expect(screen.queryByRole("button", { name: "Save goal" })).toBeNull();
  });

  it("removes it, and keeps the sheet open when saving failed", async () => {
    await show(<GoalsScreen />);
    await tap("button", "Change goal");
    mockApi.put.mockRejectedValueOnce(new ApiError(503, "DOWN"));
    await tap("button", "Save goal");
    expect(screen.getByRole("button", { name: "Save goal" })).toBeOnTheScreen();
    await tap("button", "Remove goal");
    expect(mockApi.delete).toHaveBeenCalledWith("/v1/me/goal");
  });
});

describe("When can you work?", () => {
  it("saves today, the week and says what the alerts do", async () => {
    mockApi.put.mockImplementation((_: string, { body }: { body: unknown }) => Promise.resolve(body));
    await show(<AvailabilityScreen />);
    expect(screen.getByText("Nothing chosen: alerts come for gigs at any time.")).toBeOnTheScreen();
    await tap("switch", "Available today");
    await tap("checkbox", "Mon, Morning");
    await tap("button", "Sun, whole day");
    expect(screen.getByRole("checkbox", { name: "Sun, Evening" })).toBeChecked();
    expect(screen.getByText(/^New-gig alerts come only for gigs that start in these times/)).toBeOnTheScreen();
    await tap("button", "Save");
    expect(mockApi.put).toHaveBeenCalledWith("/v1/me/availability", {
      body: {
        available_today: true,
        week: ["mon_morning", "sun_morning", "sun_afternoon", "sun_evening"],
        paused_from: null,
        paused_to: null,
      },
    });
    expect(screen.getByText("Saved.")).toBeOnTheScreen();
    await tap("checkbox", "Mon, Morning");
    expect(screen.queryByText("Saved.")).toBeNull();
  });

  it("chooses a break on the calendar, and takes it away again", async () => {
    jest.useFakeTimers({ now: new Date("2026-12-24T06:00:00Z"), doNotFake: ["setTimeout", "setImmediate", "queueMicrotask", "nextTick"] });
    try {
      await show(<AvailabilityScreen />);
      await tap("button", "Set dates");
      expect(screen.getByRole("button", { name: "Done" })).toBeDisabled();
      expect(screen.getByRole("button", { name: /23 Dec 2026/ })).toBeDisabled();
      await tap("button", /28 Dec 2026/);
      await tap("button", "Month after");
      await tap("button", /\b2 Jan 2027/);
      await tap("button", "Done");
      expect(screen.getByText("No new-gig alerts: 28 Dec – 2 Jan")).toBeOnTheScreen();
      await tap("button", "Save");
      expect(mockApi.put.mock.calls[0][1].body).toMatchObject({ paused_from: "2026-12-28", paused_to: "2027-01-02" });
      await tap("button", "Remove the break");
      expect(screen.getByText("Pause new-gig alerts")).toBeOnTheScreen();
    } finally {
      jest.useRealTimers();
    }
  });

  it("waits for a fresh answer, so yesterday's 'today' is never shown", async () => {
    mockSaved = { ...ok({ ...NOTHING, available_today: true }), isFetching: true, isFetchedAfterMount: false };
    await show(<AvailabilityScreen />);
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("says why saving failed", async () => {
    mockApi.put.mockRejectedValueOnce(new ApiError(503, "DOWN"));
    await show(<AvailabilityScreen />);
    await tap("button", "Save");
    expect(screen.getByRole("alert")).toHaveTextContent(/Something went wrong/);
  });
});
