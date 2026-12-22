import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import PostGigScreen from "../app/jobs/new";

const mockMutate = jest.fn();
type MutationOpts = { mutationFn: () => Promise<unknown>; onError: (e: unknown) => void };
const mockMutation: { opts?: MutationOpts } = {};
const mockReplace = jest.fn();
const mockBack = jest.fn();
const mockPlaceFor = jest.fn();
const mockFindAddress = jest.fn();

jest.mock("expo-router", () => ({
  useRouter: () => ({ replace: mockReplace, push: jest.fn(), back: mockBack }),
  // The page sets its own header; draw it so the back arrow can be pressed.
  Stack: { Screen: ({ options }: { options: { header: () => React.ReactNode } }) => options.header() },
}));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
  useMutation: (opts: unknown) => {
    mockMutation.opts = opts as MutationOpts;
    return { mutate: mockMutate, isPending: false };
  },
}));
jest.mock("../src/api/instance", () => ({ api: { post: jest.fn() } }));
jest.mock("../src/api/queries", () => ({
  queryKeys: { myJobs: ["me", "jobs"], feedAll: ["feed"] },
  useMeta: () => ({
    isPending: false,
    isError: false,
    data: { categories: [{ code: "event_staff", name: "Event staff", requires_police_check: false, unlock_paise: 2900 }] },
  }),
}));
jest.mock("../src/lib/location", () => ({
  useCurrentLocation: () => ({ state: { status: "ready", coords: { lat: 12.9784, lng: 77.6408 } }, retry: jest.fn() }),
  placeFor: (at: { lat: number; lng: number }) => mockPlaceFor(at),
  findAddress: (text: string) => mockFindAddress(text),
  preciseFix: jest.fn(),
}));

jest.mock("../src/lib/mapSupport", () => ({ MAP_AVAILABLE: true }));
jest.mock("react-native-maps", () => {
  const { View } = jest.requireActual("react-native");
  return { __esModule: true, default: View, Marker: View };
});

const ROAD = "100 Feet Road, Indiranagar, Bengaluru 560038";
beforeEach(() => {
  jest.clearAllMocks();
  mockPlaceFor.mockResolvedValue({ area: "Indiranagar", address: ROAD });
});

async function toStepTwo() {
  await render(<PostGigScreen />);
  await fillStepOne();
  await fireEvent.press(screen.getByRole("button", { name: "Next: when and where" }));
}


async function fillStepOne() {
  await fireEvent.changeText(screen.getByLabelText("Search or pick a category"), "staff");
  await fireEvent.press(screen.getByRole("button", { name: "Event staff" }));
  await fireEvent.changeText(screen.getByLabelText("Gig title"), "Stage crew for a fest");
  await fireEvent.changeText(screen.getByLabelText("What needs doing"), "Set up the stage and carry sound gear.");
  await fireEvent.changeText(screen.getByLabelText("Pay (₹)"), "1200");
}

describe("Post a gig in three steps (U4)", () => {
  it("starts on step 1 of 3 and keeps the privacy promise in the bottom bar", async () => {
    await render(<PostGigScreen />);
    expect(screen.getByText("What kind of gig?")).toBeOnTheScreen();
    expect(screen.getByText("1 of 3")).toBeOnTheScreen();
    expect(screen.getByText("Only the area name is public. The exact address stays private.")).toBeOnTheScreen();
    expect(screen.queryByLabelText(/^Start time/)).toBeNull(); // step 2's fields wait
  });

  it("checks only step 1's fields before moving on", async () => {
    await render(<PostGigScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Next: when and where" }));
    expect(screen.getByText("What kind of gig?")).toBeOnTheScreen();
    expect(screen.queryByText(/start time/i)).toBeNull(); // no errors from step 2 yet
    expect(screen.getAllByRole("alert").length).toBeGreaterThan(0);
  });

  it("counts people with − and + between 1 and the maximum", async () => {
    await render(<PostGigScreen />);
    expect(screen.getByRole("button", { name: "Fewer people" })).toBeDisabled();
    await fireEvent.press(screen.getByRole("button", { name: "More people" }));
    await fireEvent.press(screen.getByRole("button", { name: "More people" }));
    expect(screen.getByText("3")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Fewer people" }));
    expect(screen.getByText("2")).toBeOnTheScreen();
  });

  it("goes through when and where to a review, then posts; Back and Edit return", async () => {
    await render(<PostGigScreen />);
    await fillStepOne();
    await fireEvent.press(screen.getByRole("button", { name: "Next: when and where" }));
    expect(screen.getByText("When and where")).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByLabelText("Gig title")).toHaveProp("value", "Stage crew for a fest"); // kept
    expect(mockBack).not.toHaveBeenCalled(); // the arrow went to step 1, it did not leave the form
    await fireEvent.press(screen.getByRole("button", { name: "Next: when and where" }));

    await fireEvent.press(screen.getByRole("button", { name: "Tomorrow" }));
    await fireEvent.press(screen.getByRole("button", { name: "Start time: Choose a time" }));
    await fireEvent.press(screen.getByRole("button", { name: "10 o'clock" }));
    await fireEvent.press(screen.getByRole("button", { name: "Done" }));
    // Area and address come from the pin: nothing to type.
    await fireEvent.press(screen.getByRole("button", { name: "Next: check and post" }));

    expect(screen.getByText("Check and post")).toBeOnTheScreen();
    expect(screen.getByText("Stage crew for a fest")).toBeOnTheScreen();
    expect(screen.getByText("₹1200")).toBeOnTheScreen();
    expect(screen.getByText(/Tomorrow · 10:00 AM/)).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole("button", { name: "Publish gig" }));
    expect(mockMutate).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getAllByRole("button", { name: "Edit" })[0]);
    expect(screen.getByText("What kind of gig?")).toBeOnTheScreen();
  });
});

describe("When and where without typing (17 Dec 2026)", () => {
  it("picks AM / PM, shows the end time, and clears the red as soon as it is fixed", async () => {
    await toStepTwo();
    await fireEvent.press(screen.getByRole("button", { name: "Next: check and post" }));
    expect(screen.getByText("Choose a start time.")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Start time: Choose a time" }));
    await fireEvent.press(screen.getByRole("button", { name: "9 o'clock" }));
    await fireEvent.press(screen.getByRole("button", { name: "30 minutes" }));
    await fireEvent.press(screen.getByRole("button", { name: "PM" }));
    await fireEvent.press(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByRole("button", { name: "Start time: 9:30 PM" })).toBeOnTheScreen();
    expect(screen.queryByText("Choose a start time.")).toBeNull();
    expect(screen.getByText("Ends at 1:30 AM the next day")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Fewer hours" }));
    await fireEvent.press(screen.getByRole("button", { name: "Fewer hours" }));
    expect(screen.getByText("Ends at 11:30 PM")).toBeOnTheScreen();
  });

  it("shows the pin's address and asks only for what the map can't know", async () => {
    await toStepTwo();
    expect(await screen.findByText(ROAD)).toBeOnTheScreen();
    expect(screen.getByLabelText("House / flat no., floor, landmark (optional)")).toBeOnTheScreen();
    expect(screen.getByLabelText("Area (shown publicly)")).toHaveProp("value", "Indiranagar");
  });

  it("moves the pin on the map or by search, and updates the address", async () => {
    await toStepTwo();
    mockPlaceFor.mockResolvedValue({ area: "Koramangala", address: "80 Feet Road, Koramangala" });
    await fireEvent.press(screen.getByRole("button", { name: "Choose on map" }));
    await fireEvent(screen.getByTestId("place-map"), "regionChangeComplete", { latitude: 12.93, longitude: 77.62 }, { isGesture: true });
    await fireEvent.press(screen.getByRole("button", { name: "Use this place" }));
    expect(mockPlaceFor).toHaveBeenLastCalledWith({ lat: 12.93, lng: 77.62 });
    expect(await screen.findByText("80 Feet Road, Koramangala")).toBeOnTheScreen();
    expect(screen.getByLabelText("Area (shown publicly)")).toHaveProp("value", "Koramangala");

    await fireEvent.press(screen.getByRole("button", { name: "Choose on map" }));
    mockFindAddress.mockResolvedValueOnce(null);
    await fireEvent.changeText(screen.getByLabelText("Search an address"), "nowhere");
    await fireEvent.press(screen.getByRole("button", { name: "Find" }));
    expect(await screen.findByText(/Couldn't find that place/)).toBeOnTheScreen();
  });

  it("asks for the address when the phone can't name the pin", async () => {
    mockPlaceFor.mockResolvedValue({ area: null, address: "" });
    await toStepTwo();
    await fireEvent.press(screen.getByRole("button", { name: "Next: check and post" }));
    expect(screen.getByLabelText("Exact address (private)")).toBeOnTheScreen();
    expect(screen.getByText("Enter the full address.")).toBeOnTheScreen();
  });
});

describe("One gig per Post tap, even on a weak network (S9)", () => {
  const { api } = jest.requireMock("../src/api/instance") as { api: { post: jest.Mock } };
  const { ApiError } = jest.requireActual("../src/api/errors");
  const keyOf = (n: number) => (api.post.mock.calls[n][1] as { idempotencyKey: string }).idempotencyKey;

  it("keeps the key after a lost answer and changes it after a real rejection", async () => {
    await render(<PostGigScreen />);
    const m = mockMutation.opts!;
    await m.mutationFn();
    await act(async () => m.onError(new ApiError(0, "TIMEOUT"))); // the gig may exist: the retry must reuse the key
    await m.mutationFn();
    expect(keyOf(1)).toBe(keyOf(0));
    await act(async () => m.onError(new ApiError(503, "SERVICE_UNAVAILABLE")));
    await m.mutationFn();
    expect(keyOf(2)).toBe(keyOf(0));
    await act(async () => m.onError(new ApiError(422, "CATEGORY_CLOSED"))); // the server said no: a fixed form is a new post
    await m.mutationFn();
    expect(keyOf(3)).not.toBe(keyOf(0));
  });
});
