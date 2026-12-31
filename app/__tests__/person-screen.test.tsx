import React from "react";
import { Share } from "react-native";
import { fireEvent, render, screen } from "@testing-library/react-native";
import PersonScreen from "../app/people/[userId]";
import { personHref } from "../src/lib/safety";

const mockPush = jest.fn();
const mockRefetch = jest.fn();
let mockMine = "me-1";
let mockProfile: Record<string, unknown>;
let mockRatings: Record<string, unknown>;

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush }),
  useLocalSearchParams: () => ({ userId: "u-2", jobId: "job-9" }),
}));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("../src/api/client", () => ({ friendlyMessage: (e: Error) => e.message }));
let mockFavourites: { user_id: string }[] = [];
jest.mock("../src/api/presence", () => ({ usePresence: () => new Map() }));
jest.mock("../src/api/queries", () => ({
  REVIEWS_LIMIT: 50,
  useFavourites: () => ({ data: mockFavourites }),
  useMe: () => ({ data: { user_id: mockMine } }),
  useMeta: () => ({ data: { cities: [{ code: "BLR", name: "Bengaluru" }] } }),
  usePublicProfile: () => ({ isPending: false, isError: false, isFetching: false, refetch: mockRefetch, ...mockProfile }),
  useUserRatings: () => ({ isPending: false, isError: false, isFetching: false, refetch: mockRefetch, ...mockRatings }),
}));

const RAVI = {
  user_id: "u-2",
  display_name: "Ravi Kumar",
  home_city_code: "BLR",
  id_verified: true,
  police_cleared: false,
  rating_avg: 4.5,
  rating_count: 2,
  jobs_done: 14,
  avatar_url: null,
};
const GOOD = { stars: 5, comment: "Came early.", created_at: "2026-12-03T20:00:00Z", rater_name: "Sneha Kulkarni" };
const OK = { stars: 4, comment: null, created_at: "2026-12-02T06:00:00Z", rater_name: null };

beforeEach(() => {
  jest.clearAllMocks();
  mockMine = "me-1";
  mockProfile = { data: RAVI };
  mockRatings = { data: { count: 2, items: [GOOD, OK] } };
});

it("has a green dot only for someone who said they are free today (6.9)", async () => {
  await render(<PersonScreen />);
  expect(screen.queryByText("Free today")).toBeNull();
  await screen.unmount();
  mockProfile = { data: { ...RAVI, available_today: true } };
  await render(<PersonScreen />);
  expect(screen.getByText("Free today")).toBeOnTheScreen();
});

it("shows badges, numbers, how the stars spread and each review with its Indian date", async () => {
  await render(<PersonScreen />);
  expect(screen.getByText("Ravi Kumar")).toBeOnTheScreen();
  expect(screen.getByText("Bengaluru")).toBeOnTheScreen();
  expect(screen.getByText("ID verified")).toBeOnTheScreen();
  expect(screen.getByLabelText("14 gigs done")).toBeOnTheScreen();
  expect(screen.getByLabelText("5 stars: 1")).toBeOnTheScreen();
  expect(screen.getByLabelText("1 star: 0")).toBeOnTheScreen();
  expect(screen.getByText("Came early.")).toBeOnTheScreen();
  expect(screen.getByText("4 Dec 2026")).toBeOnTheScreen(); // 20:00 UTC is the next day in India
  expect(screen.getByText("Gigssy user")).toBeOnTheScreen(); // a rater without a name
});

it("with more ratings than the API sends, says so and draws no misleading bars", async () => {
  mockRatings = { data: { count: 80, items: [GOOD, OK] } };
  await render(<PersonScreen />);
  expect(screen.queryByLabelText("5 stars: 1")).toBeNull();
  expect(screen.getByText("Showing the newest 50 reviews.")).toBeOnTheScreen();
});

it("nobody rated yet: says so, with a dash instead of a made-up rating", async () => {
  mockProfile = { data: { ...RAVI, rating_avg: null, rating_count: 0 } };
  mockRatings = { data: { count: 0, items: [] } };
  await render(<PersonScreen />);
  expect(screen.getByText(/No reviews yet/)).toBeOnTheScreen();
  expect(screen.getByLabelText("– rating")).toBeOnTheScreen();
});

it("reports someone else with the gig attached, but never yourself", async () => {
  const { rerender } = await render(<PersonScreen />);
  await fireEvent.press(screen.getByRole("button", { name: "Report or block" }));
  expect(mockPush).toHaveBeenCalledWith("/report/u-2?name=Ravi+Kumar&jobId=job-9");
  mockMine = "u-2";
  await rerender(<PersonScreen />);
  expect(screen.queryByRole("button", { name: "Report or block" })).toBeNull();
});

it("reviews that fail to load don't hide the person", async () => {
  mockRatings = { data: undefined, isError: true, error: new Error("No internet") };
  await render(<PersonScreen />);
  expect(screen.getByText("Ravi Kumar")).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
  expect(mockRefetch).toHaveBeenCalledTimes(1);
});

it("links carry the gig only when there is one", () => {
  expect(personHref("u-2")).toBe("/people/u-2");
  expect(personHref("u-2", "job-9")).toBe("/people/u-2?jobId=job-9");
});

it("offers to invite only somebody I rated 5 stars (6.8)", async () => {
  mockFavourites = [{ user_id: "somebody-else" }];
  const view = await render(<PersonScreen />);
  expect(screen.queryByRole("button", { name: "Invite to a gig" })).toBeNull();
  mockFavourites = [{ user_id: "u-2" }];
  await view.rerender(<PersonScreen />);
  expect(screen.getByRole("button", { name: "Invite to a gig" })).toBeOnTheScreen();
  mockFavourites = [];
});

it("only your own page can be shared", async () => {
  const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction" } as never);
  await render(<PersonScreen />);
  expect(screen.queryByText("Share my profile")).toBeNull();
  await screen.unmount();
  mockMine = "u-2";
  await render(<PersonScreen />);
  await fireEvent.press(screen.getByText("Share my profile"));
  expect(share).toHaveBeenCalledWith({
    message: "I'm Ravi Kumar on Gigssy, Bengaluru.\nGigs done: 14\nRating: 4.5 out of 5\nGigssy: same-day gigs near you.",
  });
  share.mockRestore();
});
