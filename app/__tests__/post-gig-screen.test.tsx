import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { ApiError } from "../src/api/errors";
import PostGigScreen from "../app/jobs/new";

const mockMutate = jest.fn();
const mockPush = jest.fn();
const mockPut = jest.fn();
const mockCategory = (code: string, name: string) => ({ code, name });
let mockCategories = [mockCategory("event_staff", "Event staff")];
type MutationOpts = { mutationFn: () => Promise<unknown>; onSuccess: (created: { job_id: string }) => void; onError: (e: unknown) => void };
const mockMutation: { opts?: MutationOpts } = {};
const mockReplace = jest.fn();
const mockBack = jest.fn();
const mockPlaceFor = jest.fn();
const mockSearch = jest.fn();

let mockKyc = "verified";
let mockVisibleFrom: string | null = null;
let mockParams: { invite?: string } = {};
let mockFavourites: { user_id: string; display_name: string }[] | undefined;
jest.mock("expo-router", () => ({ useFocusEffect: jest.fn(),
  useRouter: () => ({ replace: mockReplace, push: mockPush, back: mockBack }),
  useLocalSearchParams: () => mockParams,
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
    // The page has two: posting (the one with these tests) and saving a draft.
    if (String((opts as MutationOpts).mutationFn).includes("/v1/jobs")) mockMutation.opts = opts as MutationOpts;
    return { mutate: mockMutate, isPending: false };
  },
}));
jest.mock("../src/api/instance", () => ({ api: { post: jest.fn(), put: (...a: unknown[]) => mockPut(...a) } }));
jest.mock("../src/api/queries", () => ({
  useMe: () => ({ isLoading: false, refetch: jest.fn(), data: { kyc_status: mockKyc } }),
  queryKeys: { myJobs: ["me", "jobs"], feedAll: ["feed"], drafts: ["me", "job-drafts"] },
  useFavourites: () => ({ data: mockFavourites }),
  useDrafts: () => ({ isPending: true, isError: false, isFetching: false, data: undefined }),
  useMeta: () => ({
    isPending: false,
    isError: false,
    data: { addressVisibleFrom: mockVisibleFrom, categories: mockCategories },
  }),
}));
const mockReady = { status: "ready", coords: { lat: 12.9784, lng: 77.6408 } };
let mockLoc: unknown = mockReady;
const mockAskLocation = jest.fn();
jest.mock("../src/lib/location", () => ({
  useCurrentLocation: () => ({ state: mockLoc, retry: mockAskLocation }),
  preciseFix: jest.fn(),
}));
jest.mock("../src/lib/addresses", () => ({
  MIN_SEARCH: 3,
  addressAt: (at: { lat: number; lng: number }) => mockPlaceFor(at),
  searchAddresses: (text: string, near: unknown) => mockSearch(text, near),
}));

jest.mock("../src/lib/mapSupport", () => ({ MAP_AVAILABLE: true }));
jest.mock("react-native-maps", () => {
  const { useImperativeHandle } = jest.requireActual("react");
  const { View } = jest.requireActual("react-native");
  const MapView = ({ ref, ...props }: { ref?: unknown }) => {
    useImperativeHandle(ref, () => ({ animateToRegion: jest.fn() }));
    return <View {...props} />;
  };
  return { __esModule: true, default: MapView, Marker: View };
});

const ROAD = "100 Feet Road, Indiranagar, Bengaluru 560038";
beforeEach(() => {
  jest.clearAllMocks();
  mockKyc = "verified";
  mockPut.mockResolvedValue({});
  mockPlaceFor.mockResolvedValue({ area: "Indiranagar", address: ROAD });
});

async function toStepTwo() {
  await render(<PostGigScreen />);
  await fillStepOne();
  await fireEvent.press(screen.getByRole("button", { name: "Next: when and where" }));
}


async function fillStepOne() {
  await fireEvent.press(screen.getByRole("button", { name: "Event staff" }));
  await fireEvent.changeText(screen.getByLabelText("Gig title"), "Stage crew for a fest");
  await fireEvent.changeText(screen.getByLabelText("What needs doing"), "Set up the stage and carry sound gear.");
  await fireEvent.changeText(screen.getByLabelText("Pay per person"), "1200");
}

describe("Post a gig in three steps (U4)", () => {
  it("starts on step 1 of 3 and keeps the privacy promise in the bottom bar", async () => {
    await render(<PostGigScreen />);
    expect(screen.getByText("What kind of gig?")).toBeOnTheScreen();
    expect(screen.getByText("Step 1 of 3")).toBeOnTheScreen();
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
    expect(screen.getByText(/^Indiranagar · Tomorrow, 10:00 am · 4 h$/i)).toBeOnTheScreen(); // as workers read it

    await fireEvent.press(screen.getByRole("button", { name: "Publish gig" }));
    expect(mockMutate).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getAllByRole("button", { name: "Edit" })[0]);
    expect(screen.getByText("What kind of gig?")).toBeOnTheScreen();
  });
});

describe("Redesign step 4.7", () => {
  const MANY = [
    ["event_staff", "Event staff"], ["delivery", "Delivery"], ["tuition", "Tuition"], ["driving", "Driving"],
    ["dog_walking", "Dog walking"], ["catering", "Catering"], ["gardening", "Gardening"], ["other", "Other"],
  ];
  afterEach(() => {
    mockCategories = [mockCategory("event_staff", "Event staff")];
  });

  it("five tiles, and the full list behind All categories; a category without a tile stays shown", async () => {
    mockCategories = MANY.map(([code, name]) => mockCategory(code, name));
    await render(<PostGigScreen />);
    expect(screen.queryByRole("button", { name: "Gardening" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Tuition" }));
    expect(screen.getByRole("button", { name: "Tuition" })).toBeSelected();
    await fireEvent.press(screen.getByRole("button", { name: "All categories" }));
    await fireEvent.press(screen.getByRole("button", { name: "Gardening" }));
    expect(screen.getByLabelText("Search or pick a category")).toHaveProp("value", "Gardening");
    expect(screen.getByRole("button", { name: "Tuition" })).not.toBeSelected();
    await fireEvent.press(screen.getByRole("button", { name: "Delivery" })); // a tile again: the box goes away
    expect(screen.queryByLabelText("Search or pick a category")).toBeNull();
  });

  it("sends the pay unit, and opens boost only if asked", async () => {
    mockCategories = [mockCategory("event_staff", "Event staff")];
    await toStepTwo();
    await fireEvent.press(screen.getByRole("button", { name: "Per hour" }));
    await fireEvent.press(screen.getByRole("button", { name: "Tomorrow" }));
    await fireEvent.press(screen.getByRole("button", { name: "Start time: Choose a time" }));
    await fireEvent.press(screen.getByRole("button", { name: "Done" }));
    await fireEvent.press(screen.getByRole("button", { name: "Next: check and post" }));

    const { api } = jest.requireMock("../src/api/instance") as { api: { post: jest.Mock } };
    await mockMutation.opts!.mutationFn();
    expect(api.post.mock.calls[0][1].body).toMatchObject({ pay_unit: "hour", pay_amount_paise: 120000 });

    await act(async () => mockMutation.opts!.onSuccess({ job_id: "j9" }));
    expect(mockReplace).toHaveBeenCalledWith(expect.objectContaining({ pathname: "/jobs/posted" }));
    expect(mockPush).not.toHaveBeenCalled();
    await fireEvent(screen.getByLabelText("Boost after publishing"), "valueChange", true);
    await act(async () => mockMutation.opts!.onSuccess({ job_id: "j9" }));
    expect(mockPush).toHaveBeenCalledWith("/boost/j9");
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
    mockSearch.mockResolvedValue([]);
    await fireEvent.changeText(screen.getByLabelText("Search an address"), "nowhere");
    await fireEvent(screen.getByLabelText("Search an address"), "submitEditing");
    expect(await screen.findByText(/Couldn't find that place/)).toBeOnTheScreen();

    // Picking a result uses its address as it is: nobody is asked a second time.
    const asked = mockPlaceFor.mock.calls.length;
    mockSearch.mockResolvedValue([{ at: { lat: 12.97, lng: 77.75 }, area: "Whitefield", address: "Forum, Whitefield" }]);
    await fireEvent.changeText(screen.getByLabelText("Search an address"), "forum");
    await fireEvent(screen.getByLabelText("Search an address"), "submitEditing");
    await fireEvent.press(await screen.findByRole("button", { name: "Forum, Whitefield" }));
    await fireEvent.press(screen.getByRole("button", { name: "Use this place" }));
    expect(await screen.findByText("Forum, Whitefield")).toBeOnTheScreen();
    expect(screen.getByLabelText("Area (shown publicly)")).toHaveProp("value", "Whitefield");
    expect(mockPlaceFor).toHaveBeenCalledTimes(asked);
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

describe("Who sees the address (M6a)", () => {
  afterEach(() => {
    mockVisibleFrom = null;
  });

  it("says so before the address is typed, already when the start is only planned", async () => {
    mockVisibleFrom = "2099-01-15T03:30:00+00:00";
    await render(<PostGigScreen />);
    expect(screen.getByText(/Workers with a verified ID also see the exact address/)).toBeOnTheScreen();
    expect(screen.queryByText(/stays private/)).toBeNull();
    await toStepTwo();
    expect(screen.getByText(/Workers with a verified ID can see it while the gig is open/)).toBeOnTheScreen();
    expect(screen.queryByText(/Shown only to the person you accept/)).toBeNull();
  });
});

it("location never asked: says what the pin is for before the phone's question (step 6.1)", async () => {
  mockLoc = { status: "ask" };
  await render(<PostGigScreen />);
  expect(screen.getByText("Pin your gig on the map")).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole("button", { name: "Allow location" }));
  expect(mockAskLocation).toHaveBeenCalledTimes(1);
  mockLoc = mockReady;
});

describe("Inviting favourites first (redesign 6.8)", () => {
  const RAVI = "11111111-1111-4111-8111-111111111111";
  const NEHA = "22222222-2222-4222-8222-222222222222";
  afterEach(() => {
    mockParams = {};
    mockFavourites = undefined;
  });
  const review = async () => {
    await toStepTwo();
    await fireEvent.press(screen.getByRole("button", { name: "Tomorrow" }));
    await fireEvent.press(screen.getByRole("button", { name: "Start time: Choose a time" }));
    await fireEvent.press(screen.getByRole("button", { name: "Done" }));
    await fireEvent.press(screen.getByRole("button", { name: /^Next: check/ }));
  };
  const sent = async () => {
    const { api } = jest.requireMock("../src/api/instance") as { api: { post: jest.Mock } };
    api.post.mockClear();
    await mockMutation.opts!.mutationFn();
    return api.post.mock.calls[0][1].body.invite;
  };

  it("keeps who came with the link, hides the boost, and tells when everyone sees it", async () => {
    mockParams = { invite: `${RAVI},33333333-3333-4333-8333-333333333333` }; // the second is no favourite
    mockFavourites = [{ user_id: RAVI, display_name: "Ravi" }, { user_id: NEHA, display_name: "Neha" }];
    await review();
    expect(await sent()).toEqual([RAVI]);
    expect(screen.queryByLabelText("Boost after publishing")).toBeNull();
    expect(screen.getByText(/are told 30 minutes later/)).toBeOnTheScreen();
    const publicFrom = "2026-12-24T07:00:00Z";
    await act(async () => mockMutation.opts!.onSuccess({ job_id: "j9", public_from: publicFrom } as never));
    expect(mockReplace).toHaveBeenCalledWith({ pathname: "/jobs/posted", params: expect.objectContaining({ publicFrom }) });

    await fireEvent.press(screen.getByRole("button", { name: "Neha" }));
    expect(await sent()).toEqual([RAVI, NEHA]);
    await fireEvent.press(screen.getByRole("button", { name: "Ravi" }));
    await fireEvent.press(screen.getByRole("button", { name: "Neha" }));
    expect(await sent()).toEqual([]);
    expect(screen.getByLabelText("Boost after publishing")).toBeOnTheScreen(); // back again
  });

  it("asks nothing of a client without favourites", async () => {
    mockFavourites = [];
    await review();
    expect(screen.queryByText("Invite your favourites first")).toBeNull();
    expect(await sent()).toEqual([]);
  });
});

describe("posting needs a verified ID (29 Dec 2026)", () => {
  it("says so before the form, and leads to the check", async () => {
    mockKyc = "none";
    await render(<PostGigScreen />);
    expect(screen.getByText("Verify your ID to post")).toBeOnTheScreen();
    expect(screen.queryByLabelText("Gig title")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Verify my ID" }));
    expect(mockPush).toHaveBeenCalledWith("/(auth)/kyc");
  });

  it("opens the form by itself once verified", async () => {
    mockKyc = "in_review";
    const view = await render(<PostGigScreen />);
    expect(screen.getByRole("button", { name: "Check status" })).toBeOnTheScreen();
    mockKyc = "verified";
    await view.rerender(<PostGigScreen />);
    expect(screen.getByLabelText("Gig title")).toBeOnTheScreen();
  });

  it("lets the gig be written first, and never takes an open form away", async () => {
    mockKyc = "none";
    const view = await render(<PostGigScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Write the gig now, post later" }));
    await fireEvent.changeText(screen.getByLabelText("Gig title"), "Stage crew");
    mockKyc = "rejected";
    await view.rerender(<PostGigScreen />);
    expect(screen.getByLabelText("Gig title")).toHaveProp("value", "Stage crew");
  });

  it("keeps the gig as a draft when the server asks for the ID after all", async () => {
    await render(<PostGigScreen />);
    await fireEvent.changeText(screen.getByLabelText("Gig title"), "Stage crew");
    await act(async () => mockMutation.opts!.onError(new ApiError(403, "KYC_REQUIRED", "x")));
    expect(mockPut).toHaveBeenCalledWith(
      "/v1/me/job-drafts/{draft_id}",
      expect.objectContaining({ body: expect.objectContaining({ form: expect.objectContaining({ title: "Stage crew" }) }) }),
    );
    expect(mockPush).toHaveBeenCalledWith("/(auth)/kyc");
  });
});
