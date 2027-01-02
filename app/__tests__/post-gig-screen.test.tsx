import React from "react";
import { Alert } from "react-native";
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
let mockParams: { invite?: string; again?: string; category?: string } = {};
let mockOld: Record<string, unknown> = { data: undefined };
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
  useJob: () => mockOld,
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

jest.mock("expo-secure-store", () => ({ getItemAsync: jest.fn(() => Promise.resolve(null)), setItemAsync: jest.fn(() => Promise.resolve()) }));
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
  await fireEvent.press(screen.getByRole("button", { name: "Write my own" }));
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
    ["tuition", "Tuition"], ["delivery", "Delivery"], ["house_cleaning", "House cleaning"], ["home_cook", "Home cook"],
    ["handyman", "Handyman"], ["movers_helper", "Movers helper"], ["gardening", "Gardening"], ["other", "Other"],
  ];
  afterEach(() => {
    mockCategories = [mockCategory("event_staff", "Event staff")];
  });

  it("five tiles, and the full list behind All categories; the picked one is a row with Change", async () => {
    mockCategories = MANY.map(([code, name]) => mockCategory(code, name));
    await render(<PostGigScreen />);
    expect(screen.queryByRole("button", { name: "Gardening" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Handyman" }));
    expect(screen.queryByRole("button", { name: "Delivery" })).toBeNull(); // the tiles made room
    expect(screen.getByText("Handyman")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Change" }));
    expect(screen.getByRole("button", { name: "Handyman" })).toBeSelected();
    await fireEvent.press(screen.getByRole("button", { name: "All categories" }));
    await fireEvent.press(screen.getByRole("button", { name: "Gardening" }));
    expect(screen.getByText("Gardening")).toBeOnTheScreen();
    expect(screen.queryByLabelText("Search or pick a category")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Change" }));
    expect(screen.getByLabelText("Search or pick a category")).toHaveProp("value", "Gardening"); // it has no tile
    await fireEvent.press(screen.getByRole("button", { name: "Delivery" }));
    expect(screen.getByRole("button", { name: "Deliver a parcel" })).toBeOnTheScreen();
  });

  it("sends the pay unit, and opens boost only if asked", async () => {
    mockCategories = [mockCategory("event_staff", "Event staff")];
    await render(<PostGigScreen />);
    await fillStepOne();
    await fireEvent.press(screen.getByRole("button", { name: "Per hour" })); // beside the amount, in step 1
    await fireEvent.press(screen.getByRole("button", { name: "Next: when and where" }));
    expect(screen.queryByRole("button", { name: "Per hour" })).toBeNull();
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

describe("Post again (2 Jan 2027)", () => {
  const OLD = {
    job_id: "old1",
    is_mine: true,
    title: "Kitchen deep clean",
    description: "Clean the kitchen, hob and sink.",
    category: "event_staff",
    pay_paise: 80000,
    pay_unit: "hour",
    pay_note: "+ lunch",
    slots: 2,
    area_label: "HSR Layout",
    address: "Flat 4, 27th Main, HSR Layout",
    lat: 12.91,
    lng: 77.64,
    starts_at: "2026-12-06T03:30:00Z",
    ends_at: "2026-12-06T06:30:00Z",
  };
  beforeEach(() => {
    mockParams = { again: "old1" };
    mockOld = { data: OLD };
  });
  afterEach(() => {
    mockParams = {};
    mockOld = { data: undefined };
  });

  it("fills in everything but the time, and posts it as a new gig", async () => {
    await render(<PostGigScreen />);
    expect(screen.getByLabelText("Gig title").props.value).toBe("Kitchen deep clean");
    expect(screen.getByText("2")).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText("Pay per person"), "900");
    await fireEvent.press(screen.getByRole("button", { name: "Next: when and where" }));
    expect(screen.getByText(OLD.address)).toBeOnTheScreen();
    expect(mockPlaceFor).not.toHaveBeenCalled(); // the saved address is kept as it was
    await fireEvent.press(screen.getByRole("button", { name: "Next: check and post" }));
    expect(screen.getByText("When and where")).toBeOnTheScreen(); // no time yet: stays here
    await fireEvent.press(screen.getByText("Tomorrow"));
    await fireEvent.press(screen.getByLabelText(/^Start time/));
    await fireEvent.press(screen.getByRole("button", { name: "Done" }));
    await fireEvent.press(screen.getByRole("button", { name: "Next: check and post" }));
    await act(async () => void (await mockMutation.opts!.mutationFn()));
    const { api } = jest.requireMock("../src/api/instance");
    const { body } = api.post.mock.calls[0][1];
    expect(body).toMatchObject({
      title: OLD.title,
      description: OLD.description,
      pay_amount_paise: 90000,
      pay_unit: "hour",
      pay_note: "+ lunch",
      slots: 2,
      lat: 12.91,
      lng: 77.64,
      area_label: "HSR Layout",
      address: OLD.address,
      urgency: "normal",
    });
    expect(Date.parse(body.starts_at)).toBeGreaterThan(Date.now());
    expect(Date.parse(body.ends_at) - Date.parse(body.starts_at)).toBe(3 * 3_600_000);
    expect(JSON.stringify(body)).not.toContain("old1");
  });

  it("another place brings its own address and area", async () => {
    await render(<PostGigScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Next: when and where" }));
    expect(screen.getByLabelText(/^Area/).props.value).toBe("HSR Layout");
    mockPlaceFor.mockResolvedValue({ area: "Koramangala", address: "80 Feet Road, Koramangala" });
    await fireEvent.press(screen.getByRole("button", { name: "Choose on map" }));
    await fireEvent(screen.getByTestId("place-map"), "regionChangeComplete", { latitude: 12.93, longitude: 77.62 }, { isGesture: true });
    await fireEvent.press(screen.getByRole("button", { name: "Use this place" }));
    expect(await screen.findByText("80 Feet Road, Koramangala")).toBeOnTheScreen();
    expect(screen.queryByText(OLD.address)).toBeNull();
    expect(screen.getByLabelText(/^Area/).props.value).toBe("Koramangala");
  });

  it("never fills in somebody else's gig; waits for its own, and says when it can't be loaded", async () => {
    mockOld = { data: { ...OLD, is_mine: false } };
    const first = await render(<PostGigScreen />);
    expect(screen.getByLabelText("Gig title").props.value).toBe("");
    await first.unmount();
    mockOld = { data: undefined, isPending: true };
    const second = await render(<PostGigScreen />);
    expect(screen.queryByLabelText("Gig title")).toBeNull();
    await second.unmount();
    mockOld = { data: undefined, isError: true, error: new Error("x"), refetch: jest.fn() };
    await render(<PostGigScreen />);
    expect(screen.getByRole("button", { name: "Try again" })).toBeOnTheScreen();
  });
});

describe("from a tile on My gigs (2 Jan 2027)", () => {
  const button = (name: string) => screen.queryByRole("button", { name });
  beforeEach(() => {
    mockCategories = [
      ["house_cleaning", "House cleaning"], ["home_cook", "Home cook"], ["handyman", "Handyman"], ["movers_helper", "Movers helper"],
      ["delivery", "Delivery"], ["gardening", "Gardening"], ["other", "Other"],
    ].map(([code, name]) => mockCategory(code, name));
  });
  afterEach(() => {
    mockParams = {};
    mockCategories = [mockCategory("event_staff", "Event staff")];
  });

  it("opens with the category picked and its jobs", async () => {
    mockParams = { category: "home_cook" };
    await render(<PostGigScreen />);
    expect(screen.getByText("Home cook")).toBeOnTheScreen();
    expect(button("Change")).toBeOnTheScreen();
    expect(button("Cook one meal at home")).toBeOnTheScreen();
    expect(button("Delivery")).toBeNull();
  });

  it.each(["driving", "nonsense", "__proto__"])("ignores %s, which isn't open", async (category) => {
    mockParams = { category };
    await render(<PostGigScreen />);
    expect(button("House cleaning")).toBeOnTheScreen(); // the tiles, nothing picked
    expect(button("Change")).toBeNull();
    expect(screen.queryByLabelText("Search or pick a category")).toBeNull();
    expect(button("Save as draft")).toBeNull();
  });

  it("All categories opens the full list", async () => {
    mockParams = { category: "all" };
    await render(<PostGigScreen />);
    expect(screen.getByLabelText("Search or pick a category")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Gardening" }));
    expect(button("Grass cutting")).toBeOnTheScreen();
  });

  it("the ID check comes back to the same category, and the form keeps it", async () => {
    const store = jest.requireMock("expo-secure-store") as { setItemAsync: jest.Mock };
    mockKyc = "none";
    mockParams = { category: "home_cook" };
    const view = await render(<PostGigScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Verify my ID" }));
    expect(String(store.setItemAsync.mock.calls.at(-1))).toContain("/jobs/new?category=home_cook");
    mockKyc = "verified";
    await view.rerender(<PostGigScreen />);
    expect(button("Cook one meal at home")).toBeOnTheScreen();
  });
});

describe("Ready-made jobs (2 Jan 2027)", () => {
  const press = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
  const boxes = () => [screen.getByLabelText("Gig title").props.value, screen.getByLabelText("What needs doing").props.value];
  let alert: jest.SpyInstance;
  /** Presses a button of the last warning. */
  const answer = (text: string) => act(async () => (alert.mock.calls.at(-1)![2] as { text: string; onPress?: () => void }[]).find((b) => b.text === text)!.onPress?.());

  beforeEach(() => {
    mockParams = {};
    mockCategories = [mockCategory("house_cleaning", "House cleaning"), mockCategory("delivery", "Delivery"), mockCategory("other", "Other")];
    alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  });
  afterEach(() => {
    alert.mockRestore();
    mockCategories = [mockCategory("event_staff", "Event staff")];
  });

  it("a job fills only the title and description; the pay stays empty and is asked for", async () => {
    await render(<PostGigScreen />);
    await press("House cleaning");
    expect(screen.getByText("Choose the job")).toBeOnTheScreen();
    expect(screen.queryByLabelText("Gig title")).toBeNull();
    await press("Kitchen cleaning");
    expect(screen.getByText("Kitchen cleaning")).toBeOnTheScreen();
    expect(screen.getByText("Clean the kitchen.")).toBeOnTheScreen(); // no detail nobody tapped
    expect(screen.getByLabelText("Pay per person")).toHaveProp("value", "");
    await press("Next: when and where");
    expect(screen.getByText("Step 1 of 3")).toBeOnTheScreen();

    await fireEvent.changeText(screen.getByLabelText("Pay per person"), "600");
    await press("2 BHK");
    await press("Next: when and where");
    await press("Tomorrow");
    await press("Start time: Choose a time");
    await press("Done");
    await press("Next: check and post");
    const { api } = jest.requireMock("../src/api/instance") as { api: { post: jest.Mock } };
    await mockMutation.opts!.mutationFn();
    expect(api.post.mock.calls.at(-1)![1].body).toMatchObject({
      category_code: "house_cleaning",
      title: "Kitchen cleaning",
      description: "Clean the kitchen.\n2 BHK",
      pay_amount_paise: 60000,
      pay_unit: "fixed",
    });
  });

  it("details go on and off, one of a kind, and Edit opens the boxes with the same text", async () => {
    await render(<PostGigScreen />);
    await press("House cleaning");
    await press("Full house cleaning");
    await press("1 BHK");
    await press("Bring materials");
    await press("3 BHK");
    expect(screen.getByRole("button", { name: "1 BHK" })).not.toBeSelected();
    expect(screen.getByRole("button", { name: "3 BHK" })).toBeSelected();
    await press("Bring materials");
    await press("Edit");
    expect(boxes()).toEqual(["Full house cleaning", "Clean the whole house.\n3 BHK"]);
  });

  it("changes the job without a question until the client has written something", async () => {
    await render(<PostGigScreen />);
    await press("House cleaning");
    await press("Kitchen cleaning");
    await press("1 BHK");
    await press("Choose another job");
    await press("Bathroom cleaning");
    expect(alert).not.toHaveBeenCalled();
    expect(screen.getByText("Clean the bathroom.")).toBeOnTheScreen(); // the old detail went too

    await press("Edit");
    await fireEvent.changeText(screen.getByLabelText("Gig title"), "Two bathrooms to clean");
    await press("Choose another job");
    await press("Kitchen cleaning");
    expect(alert).toHaveBeenCalledTimes(1);
    await press("Write my own"); // not answered: nothing is lost
    expect(boxes()).toEqual(["Two bathrooms to clean", "Clean the bathroom."]);
    await press("Choose another job");
    await press("Kitchen cleaning");
    await answer("Replace");
    expect(screen.getByText("Clean the kitchen.")).toBeOnTheScreen();
  });

  it("asks before another category takes the text away, and can keep it", async () => {
    await render(<PostGigScreen />);
    await press("House cleaning");
    await press("Write my own");
    expect(boxes()).toEqual(["", ""]);
    expect(screen.queryByText("Add details (optional)")).toBeNull();
    await fireEvent.changeText(screen.getByLabelText("Gig title"), "Clean my shop");
    await press("Change");
    await press("Delivery");
    expect(alert).toHaveBeenCalledTimes(1);
    expect(boxes()[0]).toBe("Clean my shop");
    await answer("Keep my text");
    expect(screen.getByText("Delivery")).toBeOnTheScreen();
    expect(boxes()[0]).toBe("Clean my shop");

    await press("Change");
    await press("House cleaning");
    await answer("Replace");
    expect(screen.getByRole("button", { name: "Kitchen cleaning" })).toBeOnTheScreen();
    await press("Write my own");
    expect(boxes()).toEqual(["", ""]);
  });

  it("text typed before the first category stays, without a question", async () => {
    await render(<PostGigScreen />);
    await fireEvent.changeText(screen.getByLabelText("Gig title"), "Clean my shop");
    await press("House cleaning");
    expect(alert).not.toHaveBeenCalled();
    expect(boxes()[0]).toBe("Clean my shop");
  });

  it("Other has the normal boxes", async () => {
    await render(<PostGigScreen />);
    await press("Other");
    expect(boxes()).toEqual(["", ""]);
    expect(screen.queryByText("Choose the job")).toBeNull();
    expect(screen.queryByRole("button", { name: "Choose the job" })).toBeNull();
  });

  it("does not go on while no job is chosen", async () => {
    await render(<PostGigScreen />);
    await press("House cleaning");
    await fireEvent.changeText(screen.getByLabelText("Pay per person"), "600");
    await press("Next: when and where");
    expect(screen.getByText("Choose a job or write your own.")).toBeOnTheScreen();
    await press("Kitchen cleaning");
    await press("Next: when and where");
    expect(screen.getByText("Step 2 of 3")).toBeOnTheScreen();
    await press("Back");
    expect(screen.getByText("Clean the kitchen.")).toBeOnTheScreen(); // still the card
  });

  it("an invite keeps the chosen person with a ready-made job", async () => {
    const RAVI = "11111111-1111-4111-8111-111111111111";
    mockParams = { invite: RAVI };
    mockFavourites = [{ user_id: RAVI, display_name: "Ravi" }];
    await render(<PostGigScreen />);
    await press("House cleaning");
    await press("Kitchen cleaning");
    const { api } = jest.requireMock("../src/api/instance") as { api: { post: jest.Mock } };
    await mockMutation.opts!.mutationFn();
    expect(api.post.mock.calls.at(-1)![1].body).toMatchObject({ title: "Kitchen cleaning", invite: [RAVI] });
    mockFavourites = undefined;
  });

  it("after the ID check the form opens with the jobs", async () => {
    mockKyc = "in_review";
    const view = await render(<PostGigScreen />);
    expect(screen.queryByRole("button", { name: "House cleaning" })).toBeNull();
    mockKyc = "verified";
    await view.rerender(<PostGigScreen />);
    await press("House cleaning");
    expect(screen.getByRole("button", { name: "Kitchen cleaning" })).toBeOnTheScreen();
  });

  it("Post again opens with the old text in the boxes, and asks before a job replaces it", async () => {
    mockParams = { again: "old1" };
    mockOld = {
      data: {
        job_id: "old1", is_mine: true, title: "Kitchen deep clean", description: "Clean the kitchen, hob and sink.", category: "house_cleaning",
        pay_paise: 80000, pay_unit: "hour", pay_note: null, slots: 2, area_label: "HSR Layout", address: "27th Main", lat: 12.91, lng: 77.64,
        starts_at: "2026-12-20T04:30:00Z", ends_at: "2026-12-20T08:30:00Z",
      },
    };
    await render(<PostGigScreen />);
    expect(boxes()).toEqual(["Kitchen deep clean", "Clean the kitchen, hob and sink."]);
    await press("Choose the job");
    await press("Bathroom cleaning");
    expect(alert).toHaveBeenCalledTimes(1);
    await answer("Replace");
    expect(screen.getByText("Clean the bathroom.")).toBeOnTheScreen();
    expect(screen.getByLabelText("Pay per person")).toHaveProp("value", "800"); // the client's own amount
    mockOld = { data: undefined };
    mockParams = {};
  });
});
