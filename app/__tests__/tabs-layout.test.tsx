import React from "react";
import { BackHandler, Text } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { act, fireEvent, screen } from "@testing-library/react-native";
import { renderRouter } from "expo-router/testing-library";
import TabsLayout from "../app/(tabs)/_layout";
import { RoleSwitch } from "../src/components/RoleSwitch";
import { RoleProvider, useSide } from "../src/state/RoleContext";

// The real Expo Router tabs, so a tab that should not be there is seen (fake options once hid
// a bug where all six tabs were drawn).
jest.mock("../src/auth/SessionContext", () => ({ useSession: () => ({ status: "signedIn" }) }));
jest.mock("../src/api/queries", () => ({
  useMe: () => ({ isPending: false, data: { terms_accepted: true, profile_complete: true } }),
  useConversations: () => ({ data: [] }),
  useMyApplications: (wanted: boolean) => ({
    data: wanted
      ? [
          { status: "accepted", job_status: "open" },
          { status: "pending", job_status: "open" },
          { status: "accepted", job_status: "expired" },
        ]
      : undefined,
  }),
  useInbox: () => ({ data: undefined }),
  useMeta: () => ({ data: undefined }),
}));
jest.mock("expo-secure-store", () => ({
  getItemAsync: () => Promise.resolve(null),
  setItemAsync: () => Promise.resolve(),
}));

const page = (name: string) =>
  function Page() {
    return <Text>{`page:${name}`}</Text>;
  };

function Feed() {
  const { view } = useLocalSearchParams<{ view?: string }>();
  return (
    <>
      <RoleSwitch />
      <Text>{`feed:${view ?? "list"}`}</Text>
    </>
  );
}
function MyGigs() {
  useSide("client");
  return <RoleSwitch />;
}
function Applied() {
  useSide("freelancer");
  return <Text>page:applied</Text>;
}

async function open() {
  await renderRouter(
    {
      "(tabs)/_layout": () => (
        <RoleProvider>
          <TabsLayout />
        </RoleProvider>
      ),
      "(tabs)/feed": Feed,
      "(tabs)/post": MyGigs,
      "(tabs)/applications": Applied,
      "jobs/new": page("new gig"),
      calendar: page("calendar"),
      "(tabs)/chat": page("chat"),
      "(tabs)/profile": page("profile"),
    },
    { initialUrl: "/feed" },
  );
}

const tabs = () => screen.getAllByRole("tab").map((tab) => tab.props.accessibilityLabel);
const tab = (name: string | RegExp) => screen.getByRole("tab", { name });
const button = (name: string) => screen.getByRole("button", { name });

describe("Bottom bar (redesign step 3)", () => {
  it("follows the side picked at the top", async () => {
    await open();
    // One accepted application waits for the person: that is the number on Applied.
    expect(tabs()).toEqual(["Jobs", "Applied, 1", "Chat", "Profile"]);
    await fireEvent.press(button("Need help"));
    expect(tabs()).toEqual(["My gigs", "Chat", "Profile"]);
    expect(tab("My gigs")).toBeSelected();
    await fireEvent.press(button("Find work"));
    expect(tabs()).toEqual(["Jobs", "Applied, 1", "Chat", "Profile"]);
    expect(tab("Jobs")).toBeSelected();
  });

  it("opens the map of gigs from the middle for a worker, from any tab, and Jobs is the list again", async () => {
    await open();
    await fireEvent.press(tab("Chat"));
    await fireEvent.press(button("Gigs near me on a map"));
    expect(screen.getByText("feed:map")).toBeOnTheScreen();
    expect(button("Gigs near me on a map")).toBeSelected();
    expect(tab("Jobs")).not.toBeSelected();
    await fireEvent.press(tab("Jobs"));
    expect(screen.getByText("feed:list")).toBeOnTheScreen();
    expect(tab("Jobs")).toBeSelected();

    await fireEvent.press(button("Gigs near me on a map"));
    await fireEvent.press(tab("Chat"));
    await fireEvent.press(tab("Jobs"));
    expect(screen.getByText("feed:list")).toBeOnTheScreen();
  });

  it("opens Post a gig from the middle for a client", async () => {
    await open();
    await fireEvent.press(button("Need help"));
    expect(screen.queryByRole("button", { name: "Gigs near me on a map" })).toBeNull();
    await fireEvent.press(button("Post a new gig"));
    expect(screen.getByText("page:new gig")).toBeOnTheScreen();
  });

  it("opens the calendar from the top of Applied", async () => {
    await open();
    await fireEvent.press(tab("Applied, 1"));
    await fireEvent.press(button("Calendar"));
    expect(screen.getByText("page:calendar")).toBeOnTheScreen();
  });

  it("changes to the worker's bar when an alert opens Applied on the client's side", async () => {
    await open();
    await fireEvent.press(button("Need help"));
    await act(async () => router.dismissTo("/applications"));
    expect(screen.getByText("page:applied")).toBeOnTheScreen();
    expect(tab("Applied, 1")).toBeSelected();
  });

  it("goes back from Profile to the side you were on, by arrow and by the phone's back button", async () => {
    const handlers: Parameters<typeof BackHandler.addEventListener>[1][] = [];
    jest.spyOn(BackHandler, "addEventListener").mockImplementation((_event, handler) => {
      handlers.push(handler);
      return { remove: () => void handlers.splice(handlers.indexOf(handler), 1) };
    });
    // Android asks the newest listener first and stops at the first `true`.
    const pressBack = () => [...handlers].reverse().some((h) => h({} as never));

    await open();
    await fireEvent.press(button("Need help"));
    await fireEvent.press(tab("Profile"));
    expect(tab("Profile")).toBeSelected();
    await fireEvent.press(button("Back"));
    expect(tab("My gigs")).toBeSelected();

    await fireEvent.press(tab("Profile"));
    await act(async () => void pressBack());
    expect(tab("My gigs")).toBeSelected();
  });
});
