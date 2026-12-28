/** Redesign 6.8: favourites, inviting them first, and applicants side by side. */
import React from "react";
import { Alert } from "react-native";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import CompareScreen from "../app/compare/[jobId]";
import FavouritesScreen from "../app/favourites";
import GigPostedScreen from "../app/jobs/posted";
import { ApiError } from "../src/api/errors";
import type { Schemas } from "../src/api/types";
import { optionView } from "../src/lib/boost";
import { comparable, compareRows } from "../src/lib/compare";
import { draftBody } from "../src/lib/drafts";
import { hasHeadStart, heldUntil, inviteHref, isHeld, parseInvites } from "../src/lib/invites";
import { inboxKind, inboxTarget } from "../src/lib/notifications";
import { emptyPostJob } from "../src/lib/postJob";

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true };
let mockParams: Record<string, string>;
jest.mock("expo-router", () => ({ useRouter: () => mockRouter, useLocalSearchParams: () => mockParams }));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
const mockPost = jest.fn();
jest.mock("../src/api/instance", () => ({ api: { post: (...a: unknown[]) => mockPost(...a) } }));
let mockFavourites: unknown;
let mockJob: unknown;
let mockApplicants: unknown;
jest.mock("../src/api/queries", () => ({
  queryKeys: { job: (id: string) => ["job", id], applicants: (id: string) => ["job", id, "applicants"], myJobs: ["me", "jobs"] },
  useFavourites: () => mockFavourites,
  useJob: () => mockJob,
  useApplicants: () => mockApplicants,
}));
jest.mock("../src/components/PosterAvatar", () => ({ PosterAvatar: () => null }));

const RAVI = "11111111-1111-4111-8111-111111111111";
const ANJALI = "22222222-2222-4222-8222-222222222222";
const ok = (data: unknown) => ({ isPending: false, isError: false, isFetching: false, isRefetching: false, data, refetch: jest.fn() });
const failed = () => ({ ...ok(undefined), isError: true, error: new Error("x") });

type A = Schemas["ApplicantOut"];
const person = (id: string, name: string, over: Partial<A> = {}): A => ({
  application_id: id,
  freelancer_id: `u-${id}`,
  status: "pending",
  note: null,
  applied_at: `2026-12-24T05:0${id}:00Z`,
  display_name: name,
  id_verified: true,
  police_cleared: false,
  rating_avg: 4.5,
  jobs_done: 3,
  category_gigs: 0,
  gigs_with_me: 0,
  ...over,
});
const JOB = { job_id: "j1", title: "Desk staff", category: "event_staff", status: "open", slots: 2, filled_slots: 0 };

async function compare(people: A[], job: object = {}) {
  mockJob = ok({ ...JOB, ...job });
  mockApplicants = ok(people);
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: Infinity }, queries: { gcTime: Infinity } } });
  await render(
    <QueryClientProvider client={client}>
      <CompareScreen />
    </QueryClientProvider>,
  );
}
const tap = async (role: "button" | "radio", name: string | RegExp) => {
  await fireEvent.press(screen.getByRole(role, { name }));
  await act(async () => undefined);
};

beforeEach(() => {
  jest.restoreAllMocks();
  jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  [mockRouter.push, mockRouter.replace, mockRouter.back].forEach((f) => f.mockReset());
  mockPost.mockReset().mockResolvedValue({});
  mockParams = { jobId: "j1" };
});

describe("the rules of an invite", () => {
  const now = new Date("2026-12-24T06:00:00Z"); // 11:30 in India

  it("reads people from the link, each once, and drops anything that isn't an id", () => {
    expect(parseInvites(inviteHref([RAVI, ANJALI]).split("=")[1])).toEqual([RAVI, ANJALI]);
    expect(parseInvites(`${RAVI},${RAVI},../x,`)).toEqual([RAVI]);
    expect(parseInvites(undefined)).toEqual([]);
  });

  it("gives 30 minutes only when the gig starts in an hour or later, as the server does", () => {
    expect(hasHeadStart("2026-12-24T07:00:00Z", now)).toBe(true);
    expect(hasHeadStart("2026-12-24T06:59:00Z", now)).toBe(false);
    expect(hasHeadStart(null, now)).toBe(false);
  });

  it("knows until when a gig is held", () => {
    expect(isHeld("2026-12-24T06:30:00Z", now)).toBe(true);
    expect(isHeld("2026-12-24T06:00:00Z", now)).toBe(false); // the page is older than the moment
    expect(isHeld(null, now)).toBe(false);
    expect(heldUntil("2026-12-24T06:30:00Z", now)).toBe("12:00 pm");
    expect(heldUntil("2026-12-24T18:45:00Z", now)).toMatch(/Tomorrow, 12:15 am/);
  });

  it("keeps the invited people in a draft, says why a boost waits, and opens the gig from the alert", () => {
    expect(draftBody(1, emptyPostJob, null, now, [RAVI]).form.invite).toEqual([RAVI]);
    expect(draftBody(1, emptyPostJob, null, now).form).not.toHaveProperty("invite");
    const held = { tier: "wide", available: false, reason: "invite_only", price_paise: 4900 } as never;
    expect(optionView(held)).toMatchObject({ kind: "blocked", note: expect.stringMatching(/Only the people you invited/) });
    expect(inboxKind("gig_invite")).toBe("good");
    expect(inboxTarget({ type: "gig_invite", data: { job_id: "j9" } } as never)).toBe("/jobs/j9");
  });
});

describe("Your favourites", () => {
  const ravi = { user_id: RAVI, display_name: "Ravi", rating_avg: 4.9, gigs_with_me: 4, last_gig_at: "2026-12-20T05:00:00Z" };
  const anjali = { user_id: ANJALI, display_name: "Anjali", rating_avg: 5, gigs_with_me: 1, last_gig_at: "2026-12-19T05:00:00Z" };

  it("says who is free today, only when they said so themselves (6.9)", async () => {
    mockFavourites = ok([{ ...ravi, available_today: true }, { ...anjali, available_today: false }]);
    await render(<FavouritesScreen />);
    expect(screen.getAllByText("Free today")).toHaveLength(1);
  });

  it("invites one person or everybody, and opens a person", async () => {
    mockFavourites = ok([ravi, anjali]);
    await render(<FavouritesScreen />);
    expect(screen.getByText(/4\.9 · Worked with you 4 times|Worked with you 4 times/)).toBeOnTheScreen();
    expect(screen.getByText(/Worked with you once/)).toBeOnTheScreen();
    await tap("button", "Invite Ravi");
    expect(mockRouter.push).toHaveBeenLastCalledWith(`/jobs/new?invite=${RAVI}`);
    await tap("button", "Post a gig for my favourites");
    expect(mockRouter.push).toHaveBeenLastCalledWith(`/jobs/new?invite=${RAVI},${ANJALI}`);
    await tap("button", "See Anjali's profile");
    expect(mockRouter.push).toHaveBeenLastCalledWith(`/people/${ANJALI}`);
  });

  it("explains an empty list and can retry after an error", async () => {
    mockFavourites = ok([]);
    const view = await render(<FavouritesScreen />);
    expect(screen.getByText("No favourites yet")).toBeOnTheScreen();
    const broken = failed();
    mockFavourites = broken;
    await view.rerender(<FavouritesScreen />);
    await tap("button", "Try again");
    expect(broken.refetch).toHaveBeenCalled();
  });
});

describe("Compare", () => {
  it("marks the best only where people differ, and never treats new as bad", () => {
    const rows = compareRows([person("1", "Ravi", { jobs_done: 23 }), person("2", "Neha", { rating_avg: null, police_cleared: true })], "event_staff");
    const row = (key: string) => rows.find((r) => r.key === key)!.cells;
    expect(row("rating")).toEqual([{ text: "4.5", best: true }, { text: "New", best: false }]);
    expect(row("gigs").map((c) => c.best)).toEqual([true, false]);
    expect(row("category").some((c) => c.best)).toBe(false); // 0 and 0
    expect(row("id").some((c) => c.best)).toBe(false); // both yes
    expect(row("police").map((c) => c.text)).toEqual(["No", "Yes"]);
    const nobody = compareRows([person("1", "A", { rating_avg: null }), person("2", "B", { rating_avg: null })], "delivery");
    expect(nobody[0].cells.some((c) => c.best)).toBe(false);
  });

  it("takes only people still waiting, first come first", () => {
    expect(comparable([person("3", "C"), person("1", "A"), person("2", "B", { status: "accepted" })]).map((a) => a.application_id)).toEqual(["1", "3"]);
  });

  it("accepts the chosen person and goes back to the list", async () => {
    await compare([person("1", "Ravi Kumar"), person("2", "Neha")]);
    expect(screen.getByRole("button", { name: "Accept" })).toBeDisabled();
    await tap("radio", /^Ravi Kumar, Rating: 4\.5/);
    await tap("button", "Accept Ravi");
    expect(mockPost).toHaveBeenCalledWith("/v1/applications/{application_id}/accept", { path: { application_id: "1" } });
    expect(mockRouter.back).toHaveBeenCalled();
  });

  it("stays and says why when the server refuses", async () => {
    mockPost.mockRejectedValue(new ApiError(409, "SLOTS_FULL"));
    await compare([person("1", "Ravi"), person("2", "Neha")]);
    await tap("radio", /^Neha/);
    await tap("button", "Accept Neha");
    expect(Alert.alert).toHaveBeenCalled();
    expect(mockRouter.back).not.toHaveBeenCalled();
  });

  it("shows three of four, and swaps", async () => {
    await compare(["Ravi", "Neha", "Farhan", "Asha"].map((n, i) => person(String(i + 1), n)));
    const shown = () => screen.getAllByRole("radio").map((r) => String(r.props.accessibilityLabel).split(",")[0]);
    expect(shown()).toEqual(["Ravi", "Neha", "Farhan"]);
    await tap("button", "Asha");
    expect(shown()).toEqual(["Neha", "Farhan", "Asha"]);
    await tap("button", "Asha");
    await tap("button", "Neha"); // two stay
    expect(shown()).toEqual(["Neha", "Farhan"]);
  });

  it("needs two people, and a gig with a free place", async () => {
    await compare([person("1", "Ravi"), person("2", "Neha", { status: "withdrawn" })]);
    expect(screen.getByText("Nobody to compare")).toBeOnTheScreen();
    await compare([person("1", "Ravi"), person("2", "Neha")], { filled_slots: 2 });
    expect(screen.getByText("This gig has no free place now.")).toBeOnTheScreen();
    expect(screen.getAllByRole("radio")[0]).toBeDisabled();
  });
});

it("says after posting when everyone else sees the gig", async () => {
  mockParams = { id: "j1", title: "Desk staff", publicFrom: new Date(Date.now() + 1_800_000).toISOString() };
  await render(<GigPostedScreen />);
  expect(screen.getByText(/Only the people you invited see it now/)).toBeOnTheScreen();
});
