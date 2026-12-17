import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import FeedScreen from "../app/(tabs)/feed";
import { feedItemToTicket } from "../src/components/JobTicketCard";
import type { Schemas } from "../src/api/types";

const mockPush = jest.fn();
const mockRetryLocation = jest.fn();
const mockFetchNextPage = jest.fn();
const mockRefetch = jest.fn();
const mockUseFeed = jest.fn();
let mockLocation: unknown;
let mockFeed: Record<string, unknown>;
let mockAvatars: Record<string, string | null>;

let mockMode: "freelancer" | "client" = "freelancer";
let mockInboxItems: { read: boolean }[] = [];
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn() }),
  Redirect: ({ href }: { href: string }) => {
    const { Text } = jest.requireActual("react-native");
    return <Text>{`redirect:${href}`}</Text>;
  },
}));
jest.mock("../src/state/RoleContext", () => ({
  useRoleMode: () => ({ mode: mockMode, setMode: jest.fn() }),
}));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("../src/lib/location", () => ({
  useCurrentLocation: () => ({ state: mockLocation, retry: mockRetryLocation }),
}));
jest.mock("../src/api/client", () => ({ friendlyMessage: (e: Error) => e.message }));
jest.mock("../src/api/queries", () => ({
  FEED_RADII_KM: [2, 5, 10, 25],
  DEFAULT_FEED_RADIUS_KM: 10,
  useFeed: (...args: unknown[]) => {
    mockUseFeed(...args);
    return mockFeed;
  },
  useMeta: () => ({
    data: {
      categories: [
        { code: "delivery", name: "Delivery", requires_police_check: false, unlock_paise: 2900 },
        { code: "event_staff", name: "Event staff", requires_police_check: false, unlock_paise: 2900 },
      ],
      cities: [],
    },
  }),
  useInbox: () => ({ data: { items: mockInboxItems } }),
  usePublicProfile: (id: string | null) => ({ data: id ? { avatar_url: mockAvatars[id] ?? null } : undefined }),
}));

function item(over: Partial<Schemas["FeedItemOut"]> = {}): Schemas["FeedItemOut"] {
  return {
    job_id: "job-1",
    title: "Event registration desk",
    category: "event_staff",
    pay_paise: 80_000,
    pay_unit: "fixed",
    pay_note: null,
    area_label: "Indiranagar",
    urgency: "normal",
    starts_at: "2026-12-06T03:30:00Z",
    ends_at: "2026-12-06T08:30:00Z",
    slots: 2,
    filled_slots: 0,
    interested: 0,
    distance_km: 1.24,
    client_name: "Rohan S",
    client_verified: true,
    client_rating: null,
    client_id: "user-rohan",
    ...over,
  };
}

function feedWith(pages: Schemas["FeedItemOut"][][], over: Record<string, unknown> = {}) {
  return {
    isPending: false,
    isFetching: false,
    isRefetching: false,
    isRefetchError: false,
    isFetchingNextPage: false,
    isFetchNextPageError: false,
    hasNextPage: false,
    error: null,
    data: { pages: pages.map((items) => ({ items, next_cursor: null, radius_km: 10 })) },
    fetchNextPage: mockFetchNextPage,
    refetch: mockRefetch,
    ...over,
  };
}

const READY = { status: "ready", coords: { lat: 12.97, lng: 77.64 } };

beforeEach(() => {
  jest.clearAllMocks();
  mockLocation = READY;
  mockFeed = feedWith([[item()]]);
  mockAvatars = {};
  mockMode = "freelancer";
  mockInboxItems = [];
});

describe("Feed: location states", () => {
  it("explains why location is needed and asks again when it is off", async () => {
    mockLocation = { status: "denied", canAskAgain: true };
    await render(<FeedScreen />);
    expect(screen.getByText("Location is off for Gigssy")).toBeOnTheScreen();
    expect(screen.getByText(/never shared with clients/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Allow location" }));
    expect(mockRetryLocation).toHaveBeenCalledTimes(1);
  });

  it("sends the user to settings when Android won't ask again", async () => {
    mockLocation = { status: "denied", canAskAgain: false };
    await render(<FeedScreen />);
    expect(screen.getByRole("button", { name: "Open settings" })).toBeOnTheScreen();
  });

  it("shows a GPS error with a retry instead of an empty feed", async () => {
    mockLocation = { status: "error", message: "Couldn't get your location. Turn on GPS and try again." };
    await render(<FeedScreen />);
    expect(screen.getByText(/Turn on GPS/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(mockRetryLocation).toHaveBeenCalledTimes(1);
  });
});

describe("Feed: tickets", () => {
  it("shows a ticket with distance and opens the job on tap", async () => {
    await render(<FeedScreen />);
    const card = screen.getByRole("button", { name: /Event registration desk, ₹800/ });
    expect(screen.getByText("Indiranagar")).toBeOnTheScreen();
    expect(screen.getByText("1.2 km")).toBeOnTheScreen();
    expect(card.props.accessibilityLabel).toContain("Indiranagar, 1.2 km");
    expect(card.props.accessibilityLabel).toContain("posted by Rohan S, KYC verified");
    await fireEvent.press(card);
    expect(mockPush).toHaveBeenCalledWith("/jobs/job-1");
  });

  it("shows the poster's photo, or their initials when they have none", async () => {
    mockAvatars = { "user-rohan": "/v1/dev-storage/avatars/rohan.jpg" };
    mockFeed = feedWith([[item(), item({ job_id: "job-2", client_id: "user-meera", client_name: "Meera K" })]]);
    await render(<FeedScreen />);
    const photos = screen.getAllByTestId("avatar-photo");
    expect(photos).toHaveLength(1); // only Rohan has a photo
    expect(photos[0].props.source.uri).toMatch(/\/v1\/dev-storage\/avatars\/rohan\.jpg$/);
    expect(screen.getByText("MK")).toBeOnTheScreen(); // Meera has none: initials
    expect(screen.queryByText("RS")).toBeNull();
  });

  it("never shows the same gig twice across pages", async () => {
    mockFeed = feedWith([[item()], [item(), item({ job_id: "job-2", title: "Flyer drop" })]]);
    await render(<FeedScreen />);
    expect(screen.getAllByText("Event registration desk")).toHaveLength(1);
    expect(screen.getByText("Flyer drop")).toBeOnTheScreen();
  });
});

describe("Feed: filters", () => {
  it("asks the API for the chosen category and distance", async () => {
    await render(<FeedScreen />);
    expect(mockUseFeed).toHaveBeenLastCalledWith(READY.coords, null, 10, null);
    await fireEvent.press(screen.getByRole("button", { name: "Open the category list" }));
    await fireEvent.press(screen.getByRole("button", { name: "Delivery" }));
    expect(mockUseFeed).toHaveBeenLastCalledWith(READY.coords, "delivery", 10, null);
    // Distance moved out of a second chip row into the location button's sheet.
    await fireEvent.press(screen.getByRole("button", { name: /Gigs within 10 km of you\. Change distance/ }));
    expect(screen.getByText("How far will you go?")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Within 5 km" }));
    expect(mockUseFeed).toHaveBeenLastCalledWith(READY.coords, "delivery", 5, null);
    expect(screen.getByText("5 km of you")).toBeOnTheScreen();
  });
});

describe("Feed: search everything", () => {
  it("sends the words to the server after a pause, next to the category, and clears them", async () => {
    await render(<FeedScreen />);
    const box = screen.getByLabelText("Search gigs, area or category");
    await fireEvent.changeText(box, " desk indiranagar ");
    await waitFor(() => expect(mockUseFeed).toHaveBeenLastCalledWith(READY.coords, null, 10, "desk indiranagar"));
    await fireEvent.press(screen.getByRole("button", { name: "Open the category list" }));
    await fireEvent.press(screen.getByRole("button", { name: "Delivery" }));
    expect(mockUseFeed).toHaveBeenLastCalledWith(READY.coords, "delivery", 10, "desk indiranagar");
    await fireEvent.press(screen.getByRole("button", { name: "Remove Delivery" }));
    await fireEvent.press(screen.getByRole("button", { name: "Clear search" }));
    await waitFor(() => expect(mockUseFeed).toHaveBeenLastCalledWith(READY.coords, null, 10, null));
  });

  it("says which words found nothing", async () => {
    mockFeed = feedWith([[]]);
    await render(<FeedScreen />);
    await fireEvent.changeText(screen.getByLabelText("Search gigs, area or category"), "plumber");
    expect(await screen.findByText("No gigs match “plumber”")).toBeOnTheScreen();
  });
});

describe("Feed: redesigned header (Dec 2026)", () => {
  it("counts the open gigs under a section title", async () => {
    mockFeed = feedWith([[item(), item({ job_id: "job-2", title: "Flyer drop" })]]);
    await render(<FeedScreen />);
    expect(screen.getByText("Starting soon near you")).toBeOnTheScreen();
    expect(screen.getByText("2 open")).toBeOnTheScreen();
  });

  it("keeps the categories closed until asked, then shows a coloured tile on each (V3)", async () => {
    await render(<FeedScreen />);
    expect(screen.queryByRole("button", { name: "Delivery" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Open the category list" }));
    // list: Delivery + Event staff; ticket: event_staff
    expect(screen.getAllByTestId("category-icon-delivery", { includeHiddenElements: true })).toHaveLength(1);
    expect(screen.getAllByTestId("category-icon-event_staff", { includeHiddenElements: true })).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Delivery" })).toBeOnTheScreen();
  });

  it("says '+' when more pages are waiting", async () => {
    mockFeed = feedWith([[item()]], { hasNextPage: true });
    await render(<FeedScreen />);
    expect(screen.getByText("1+ open")).toBeOnTheScreen();
  });

  it("shows pay big and a spots-left meter on the ticket", async () => {
    mockFeed = feedWith([[item({ slots: 3, filled_slots: 1 })]]);
    await render(<FeedScreen />);
    expect(screen.getByText("₹800")).toBeOnTheScreen();
    expect(screen.getByText("2 of 3 slots left")).toBeOnTheScreen();
    expect(screen.getByTestId("spots-meter").props.children.props.style).toContainEqual({ width: "33%" });
  });

  it("opens my applications, and has no second Find work / Need help switch on top", async () => {
    await render(<FeedScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Applications" }));
    expect(mockPush).toHaveBeenCalledWith("/applications");
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("sends a client to My gigs instead of the worker feed", async () => {
    mockMode = "client";
    await render(<FeedScreen />);
    expect(screen.getByText("redirect:/(tabs)/post")).toBeOnTheScreen();
  });

  it("opens the inbox from the bell and marks unread alerts", async () => {
    mockInboxItems = [{ read: false }, { read: true }, { read: false }];
    await render(<FeedScreen />);
    expect(screen.getByTestId("alerts-dot")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Alerts, 2 new" }));
    expect(mockPush).toHaveBeenCalledWith("/inbox");
  });

  it("shows no dot when every alert is read", async () => {
    mockInboxItems = [{ read: true }];
    await render(<FeedScreen />);
    expect(screen.queryByTestId("alerts-dot")).toBeNull();
    expect(screen.getByRole("button", { name: "Alerts" })).toBeOnTheScreen();
  });
});

describe("Feed: paging and refresh", () => {
  it("loads the next cursor page on 'Load more'", async () => {
    mockFeed = feedWith([[item()]], { hasNextPage: true });
    await render(<FeedScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Load more" }));
    expect(mockFetchNextPage).toHaveBeenCalledTimes(1);
  });

  it("says when every gig in range is shown", async () => {
    await render(<FeedScreen />);
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
    expect(screen.getByText("That's every open gig within 10 km.")).toBeOnTheScreen();
  });

  it("keeps the tickets and offers a retry when the next page fails", async () => {
    mockFeed = feedWith([[item()]], {
      hasNextPage: true,
      isFetchNextPageError: true,
      error: new Error("No internet connection"),
    });
    await render(<FeedScreen />);
    expect(screen.getByText("Event registration desk")).toBeOnTheScreen();
    expect(screen.getByText(/Couldn't load more gigs\. No internet connection/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(mockFetchNextPage).toHaveBeenCalledTimes(1);
  });

  it("keeps the tickets and says so when a refresh fails", async () => {
    mockFeed = feedWith([[item()]], { isRefetchError: true, error: new Error("No internet connection") });
    await render(<FeedScreen />);
    expect(screen.getByText("Event registration desk")).toBeOnTheScreen();
    expect(screen.getByRole("alert")).toHaveTextContent(/Couldn't refresh\. No internet connection/);
  });
});

describe("Feed: empty and error states", () => {
  it("offers a wider radius when nothing is nearby", async () => {
    mockFeed = feedWith([[]]);
    await render(<FeedScreen />);
    expect(screen.getByText("No gigs near you yet")).toBeOnTheScreen();
    expect(screen.getByText(/Nobody within 10 km/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Look within 25 km" }));
    expect(mockUseFeed).toHaveBeenLastCalledWith(READY.coords, null, 25, null);
  });

  it("offers all categories when a category is empty", async () => {
    mockFeed = feedWith([[]]);
    await render(<FeedScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Open the category list" }));
    await fireEvent.press(screen.getByRole("button", { name: "Delivery" }));
    await fireEvent.press(screen.getByRole("button", { name: "Show all categories" }));
    expect(mockUseFeed).toHaveBeenLastCalledWith(READY.coords, null, 10, null);
  });

  it("shows the real error and retries when the first load fails", async () => {
    mockFeed = { ...feedWith([]), data: undefined, error: new Error("Server is busy, try again") };
    await render(<FeedScreen />);
    expect(screen.getByText("Server is busy, try again")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(mockRefetch).toHaveBeenCalledTimes(1);
  });
});

describe("feedItemToTicket", () => {
  it("keeps the poster id and treats unknown urgency as normal", () => {
    const t = feedItemToTicket(item({ urgency: "someday", client_name: null, client_id: null }));
    expect(t).toMatchObject({
      urgency: "normal",
      clientName: "Client",
      clientId: null,
      areaLabel: "Indiranagar",
      distanceKm: 1.24,
    });
  });
});
