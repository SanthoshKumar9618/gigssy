import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { ApiError } from "../src/api/errors";
import MyGigsScreen from "../app/(tabs)/post";

const mockPush = jest.fn();
const mockSide = jest.fn();
const mockMapReady = jest.fn(() => false);
let mockJobs: Record<string, unknown>;
let mockMeta: { data?: { categories: { code: string; name: string }[] } } = {};
let mockFavourites: Record<string, unknown> = { data: undefined, refetch: jest.fn() };
let mockDrafts: Record<string, unknown> = { isPending: true, isError: false, data: undefined };

jest.mock("expo-router", () => ({ useFocusEffect: jest.fn(), useRouter: () => ({ push: mockPush, replace: jest.fn() }) }));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("../src/lib/mapKit", () => ({ mapReady: () => mockMapReady() }));
jest.mock("../src/api/client", () => ({ friendlyMessage: (e: Error) => e.message }));
jest.mock("../src/api/queries", () => ({
  useMe: () => ({ isLoading: false, refetch: jest.fn(), data: { kyc_status: "verified" } }), useMyGigPages: () => mockJobs, useMeta: () => mockMeta, useDrafts: () => mockDrafts, useFavourites: () => mockFavourites, useInbox: () => ({ data: { items: [] } }) }));
jest.mock("../src/state/RoleContext", () => ({
  useSide: (side: string) => mockSide(side),
  useRoleMode: () => ({ mode: "client", setMode: jest.fn() }),
}));

const job = (job_id: string, title: string, status: string, over: Record<string, unknown> = {}) => ({
  job_id,
  title,
  status,
  urgency: "normal",
  slots: 2,
  filled_slots: 1,
  interested: 3,
  pending: 0,
  unlocked: 1,
  area_label: "Indiranagar",
  starts_at: "2026-12-06T03:30:00Z",
  ...over,
});

function loaded(data: unknown[]) {
  return { isPending: false, isError: false, isRefetching: false, isFetching: false, hasNextPage: false, data: Object.assign([...data], { pages: [data] }), refetch: jest.fn() };
}

beforeEach(() => mockPush.mockReset());

it("has the logo header, one Post a new gig button and no filters before the first gig", async () => {
  mockJobs = loaded([]);
  await render(<MyGigsScreen />);
  expect(screen.getAllByRole("button", { name: "Post a new gig" })).toHaveLength(1);
  await fireEvent.press(screen.getByRole("button", { name: "Post a new gig" }));
  expect(mockPush).toHaveBeenCalledWith("/jobs/new");
  expect(screen.queryByText("Past")).toBeNull();
  expect(screen.getByRole("button", { name: "Alerts" })).toBeTruthy();
});

it("leads to the drafts, also when they couldn't be loaded, and stays away without any (6.4)", async () => {
  mockJobs = loaded([]);
  mockDrafts = loaded([]);
  const view = await render(<MyGigsScreen />);
  expect(screen.queryByText(/^Drafts/)).toBeNull();
  mockDrafts = loaded([{}, {}]);
  await view.rerender(<MyGigsScreen />);
  await fireEvent.press(screen.getByText("Drafts · 2"));
  expect(mockPush).toHaveBeenCalledWith("/jobs/drafts");
  mockDrafts = { isPending: false, isError: true, data: undefined, error: new Error("x") };
  await view.rerender(<MyGigsScreen />);
  expect(screen.getByText("Drafts")).toBeTruthy();
});

it("shows active posts first and past ones behind the Past filter", async () => {
  mockJobs = loaded([job("a", "Desk staff", "open"), job("b", "Old move", "completed")]);
  await render(<MyGigsScreen />);
  expect(screen.getByText("Desk staff")).toBeTruthy();
  expect(screen.queryByText("Old move")).toBeNull();
  // U2: numbers instead of one sentence; the sentence stays for screen readers.
  expect(screen.getByLabelText("1 of 2 filled • 3 applied")).toBeTruthy();
  expect(screen.getByText("1/2")).toBeTruthy();
  expect(screen.getByText(/· Indiranagar$/)).toBeTruthy();

  await fireEvent.press(screen.getByText("Past"));
  expect(screen.getByText("Old move")).toBeTruthy();
  expect(screen.getByText("Completed")).toBeTruthy();
  expect(screen.queryByText("Desk staff")).toBeNull();
});

it("opens a post, and leaves posting to the round button of the bar", async () => {
  mockJobs = loaded([job("a", "Desk staff", "open")]);
  await render(<MyGigsScreen />);
  await fireEvent.press(screen.getByText("Desk staff"));
  expect(mockPush).toHaveBeenCalledWith("/jobs/a");
  expect(screen.queryByRole("button", { name: "Post a new gig" })).toBeNull();
  expect(mockSide).toHaveBeenCalledWith("client");
});

describe("U2: needs your decision", () => {
  it("puts the open gig with the most people waiting on top, with an amber review button", async () => {
    mockJobs = loaded([
      job("a", "Desk staff", "open", { pending: 1 }),
      job("b", "Stage crew", "open", { pending: 3 }),
      job("c", "Full gig", "filled", { pending: 5 }), // filled: no decision asked
    ]);
    await render(<MyGigsScreen />);
    expect(screen.getByText("Needs your decision")).toBeTruthy();
    expect(screen.getByText("3 people want “Stage crew”")).toBeTruthy();
    expect(screen.getByText("1 more gig has people waiting")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Review applicants" }));
    expect(mockPush).toHaveBeenCalledWith("/applicants/b"); // step 4.6: straight to the people
  });

  it("says '1 person' for one, and shows no card when nobody waits", async () => {
    mockJobs = loaded([job("a", "Desk staff", "open", { pending: 1 })]);
    const { unmount } = await render(<MyGigsScreen />);
    expect(screen.getByText("1 person wants “Desk staff”")).toBeTruthy();
    await unmount();

    mockJobs = loaded([job("a", "Desk staff", "open", { pending: 0 })]);
    await render(<MyGigsScreen />);
    expect(screen.queryByText("Needs your decision")).toBeNull();
  });

  it("offers a boost on an open gig nobody has applied to", async () => {
    mockJobs = loaded([job("a", "Welcome desk", "open", { interested: 0, filled_slots: 0, unlocked: 0 })]);
    await render(<MyGigsScreen />);
    expect(screen.getByText("No applicants yet")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Boost this gig" }));
    expect(mockPush).toHaveBeenCalledWith("/boost/a");
  });

  it("counts the active gigs on their button", async () => {
    mockJobs = loaded([job("a", "Desk staff", "open"), job("b", "Stage crew", "open")]);
    await render(<MyGigsScreen />);
    expect(screen.getByText("Active · 2")).toBeTruthy();
  });
});

it("tells a new client they haven't posted, and a filter that it is empty", async () => {
  mockJobs = loaded([]);
  const { unmount } = await render(<MyGigsScreen />);
  expect(screen.getByText("You haven't posted a gig")).toBeTruthy();
  await unmount();

  mockJobs = loaded([job("b", "Old move", "expired")]);
  await render(<MyGigsScreen />);
  expect(screen.getByText("No active gigs")).toBeTruthy();
});

it("shows the real error with a retry", async () => {
  mockJobs = { isPending: false, isError: true, isFetching: false, error: new Error("Network down"), refetch: jest.fn() };
  await render(<MyGigsScreen />);
  expect(screen.getByText("Network down")).toBeTruthy();
});

describe("What do you need? (2 Jan 2027)", () => {
  const CATEGORIES = [
    ["event_staff", "Event staff"], ["delivery", "Delivery"], ["tuition", "Tuition"], ["house_cleaning", "House cleaning"],
    ["home_cook", "Home cook"], ["movers_helper", "Movers helper"], ["handyman", "Handyman"], ["other", "Other"],
  ].map(([code, name]) => ({ code, name }));
  const tiles = () => screen.getAllByRole("button").map((b) => b.props.accessibilityLabel as string).filter((n) => n === "All categories" || CATEGORIES.some((c) => c.name === n));
  beforeEach(() => {
    mockMeta = { data: { categories: CATEGORIES } };
  });
  afterEach(() => {
    mockMeta = {};
  });

  it("shows the five and All categories, and each opens the form on it", async () => {
    mockJobs = loaded([]);
    await render(<MyGigsScreen />);
    expect(screen.getByText("What do you need?")).toBeTruthy();
    expect(tiles()).toEqual(["House cleaning", "Home cook", "Handyman", "Movers helper", "Delivery", "All categories"]);
    await fireEvent.press(screen.getByRole("button", { name: "Home cook" }));
    expect(mockPush).toHaveBeenLastCalledWith("/jobs/new?category=home_cook");
    await fireEvent.press(screen.getByRole("button", { name: "All categories" }));
    expect(mockPush).toHaveBeenLastCalledWith("/jobs/new?category=all");
  });

  it("stands under the applicants who are waiting", async () => {
    mockJobs = loaded([job("a", "Desk staff", "open", { pending: 1 })]);
    await render(<MyGigsScreen />);
    const inOrder = screen.getAllByText(/^(Needs your decision|What do you need\?|Active · 1)$/).map((e) => e.props.children);
    expect(inOrder).toEqual(["Needs your decision", "What do you need?", "Active · 1"]);
  });

  it("gives the place of a closed category to the next one, and stays away without the list", async () => {
    mockJobs = loaded([]);
    mockMeta = { data: { categories: CATEGORIES.filter((c) => c.code !== "handyman") } };
    const view = await render(<MyGigsScreen />);
    expect(tiles()).toEqual(["House cleaning", "Home cook", "Movers helper", "Delivery", "Event staff", "All categories"]);
    mockMeta = {};
    await view.rerender(<MyGigsScreen />);
    expect(screen.queryByText("What do you need?")).toBeNull();
  });
});

describe("M4: the door to the worker map", () => {
  it("opens the map, and is hidden in a build that can't draw one", async () => {
    mockJobs = loaded([]);
    mockMapReady.mockReturnValue(true);
    const view = await render(<MyGigsScreen />);
    await fireEvent.press(screen.getByText("See workers near you"));
    expect(mockPush).toHaveBeenCalledWith("/workers-map");
    await view.unmount();
    mockMapReady.mockReturnValue(false);
    await render(<MyGigsScreen />);
    expect(screen.queryByText("See workers near you")).toBeNull();
  });
});

it("leads to the favourites once there is one, and offers no boost while only the invited see a gig (6.8)", async () => {
  const soon = new Date(Date.now() + 20 * 60_000).toISOString();
  mockJobs = loaded([job("a", "Desk staff", "open", { interested: 0, filled_slots: 0, public_from: soon })]);
  mockFavourites = loaded([{}, {}]);
  const view = await render(<MyGigsScreen />);
  await fireEvent.press(screen.getByText("Your favourites · 2"));
  expect(mockPush).toHaveBeenCalledWith("/favourites");
  expect(screen.getByText(/^Only the people you invited see it until/)).toBeTruthy();
  expect(screen.queryByText("No applicants yet")).toBeNull();
  mockFavourites = loaded([]);
  mockJobs = loaded([job("a", "Desk staff", "open", { interested: 0, filled_slots: 0, public_from: new Date(0).toISOString() })]);
  await view.rerender(<MyGigsScreen />);
  expect(screen.queryByText(/^Your favourites/)).toBeNull();
  expect(screen.queryByText(/^Only the people/)).toBeNull(); // the half hour is over
  expect(screen.getByText("No applicants yet")).toBeTruthy();
});

it("says when staff hide a gig, and offers no boost for it (A6)", async () => {
  mockJobs = loaded([job("a", "Desk staff", "open", { interested: 0, filled_slots: 0, hidden: true })]);
  const view = await render(<MyGigsScreen />);
  expect(screen.getByText(/^Gigssy is checking this gig/)).toBeTruthy();
  expect(screen.queryByText("No applicants yet")).toBeNull();
  mockJobs = loaded([job("a", "Desk staff", "cancelled", { interested: 0, filled_slots: 0, hidden: true })]);
  await view.rerender(<MyGigsScreen />);
  expect(screen.queryByText(/^Gigssy is checking/)).toBeNull(); // over: nothing to check any more
});

it("leads to the calendar, also before the first gig", async () => {
  mockJobs = loaded([]);
  await render(<MyGigsScreen />);
  await fireEvent.press(screen.getByRole("button", { name: "Calendar" }));
  expect(mockPush).toHaveBeenCalledWith("/calendar");
});

it("offers Post again on gigs that are over, not on live ones or one hidden by staff", async () => {
  mockJobs = loaded([
    job("a", "Live gig", "open"),
    job("b", "Nobody came", "expired"),
    job("c", "Kitchen clean", "completed"),
    job("d", "Called off", "cancelled"),
    job("e", "Broke the rules", "completed", { hidden: true }),
  ]);
  await render(<MyGigsScreen />);
  await fireEvent.press(screen.getByText("All"));
  expect(screen.getAllByRole("button", { name: /^Post again/ })).toHaveLength(3);
  await fireEvent.press(screen.getByRole("button", { name: "Post again: Nobody came" }));
  expect(mockPush).toHaveBeenCalledTimes(1);
  expect(mockPush).toHaveBeenCalledWith("/jobs/new?again=b");
});

describe("a page at a time", () => {
  const pages = (list: unknown[][], over: Record<string, unknown> = {}) => ({ ...loaded([]), data: { pages: list }, hasNextPage: true, fetchNextPage: jest.fn(), ...over });

  it("shows every page once, and loads the next on request", async () => {
    const both = job("b", "Stage crew", "completed");
    mockJobs = pages([[job("a", "Desk staff", "open"), both], [both, job("c", "Old move", "expired")]]);
    await render(<MyGigsScreen />);
    expect(screen.getByText("Active · 1")).toBeTruthy(); // a past gig was loaded, so no more live ones
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
    await fireEvent.press(screen.getByText("Past"));
    expect(screen.getAllByText("Stage crew")).toHaveLength(1);
    expect(screen.getByText("Old move")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Load more" }));
    expect(mockJobs.fetchNextPage).toHaveBeenCalled();
  });

  it("doesn't count or say 'none' before it knows", async () => {
    mockJobs = pages([[job("a", "Desk staff", "open")]]);
    await render(<MyGigsScreen />);
    expect(screen.getByText("Active")).toBeTruthy();
    await fireEvent.press(screen.getByText("Past"));
    expect(screen.queryByText("No past gigs")).toBeNull();
    expect(screen.getByRole("button", { name: "Load more" })).toBeTruthy();
  });

  it("keeps the list and offers another try when the next page fails", async () => {
    mockJobs = pages([[job("a", "Desk staff", "open")]], { isFetchNextPageError: true, isError: true, error: new ApiError(0, "NETWORK_ERROR", "No internet") });
    await render(<MyGigsScreen />);
    expect(screen.getByText("Desk staff")).toBeTruthy();
    expect(screen.getByText(/No internet/)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(mockJobs.fetchNextPage).toHaveBeenCalled();
  });
});
