import React from "react";
import { BackHandler, Text } from "react-native";
import { act, fireEvent, screen } from "@testing-library/react-native";
import { renderRouter } from "expo-router/testing-library";
import TabsLayout from "../app/(tabs)/_layout";
import { RoleProvider } from "../src/state/RoleContext";

// The real Expo Router tabs, so a tab that should not be there is seen (fake options once hid
// a bug where all six tabs were drawn).
jest.mock("../src/auth/SessionContext", () => ({ useSession: () => ({ status: "signedIn" }) }));
jest.mock("../src/api/queries", () => ({
  useMe: () => ({ isPending: false, data: { terms_accepted: true, profile_complete: true } }),
  useConversations: () => ({ data: [] }),
  useInbox: () => ({ data: undefined }),
}));
jest.mock("expo-secure-store", () => ({
  getItemAsync: () => Promise.resolve(null),
  setItemAsync: () => Promise.resolve(),
}));

const page = (name: string) =>
  function Page() {
    return <Text>{`page:${name}`}</Text>;
  };

async function open() {
  await renderRouter(
    {
      "(tabs)/_layout": () => (
        <RoleProvider>
          <TabsLayout />
        </RoleProvider>
      ),
      "(tabs)/feed": page("feed"),
      "(tabs)/post": page("post"),
      "(tabs)/chat": page("chat"),
      "(tabs)/profile": page("profile"),
    },
    { initialUrl: "/feed" },
  );
}

describe("Bottom bar", () => {
  it("has exactly four tabs", async () => {
    await open();
    expect(screen.getAllByRole("tab").map((tab) => tab.props.accessibilityLabel)).toEqual([
      "Find work",
      "Need help",
      "Chat",
      "Profile",
    ]);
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
    await fireEvent.press(screen.getByRole("tab", { name: "Need help" }));
    await fireEvent.press(screen.getByRole("tab", { name: "Profile" }));
    expect(screen.getByRole("tab", { name: "Profile" })).toBeSelected();
    await fireEvent.press(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("tab", { name: "Need help" })).toBeSelected();

    await fireEvent.press(screen.getByRole("tab", { name: "Profile" }));
    await act(async () => void pressBack());
    expect(screen.getByRole("tab", { name: "Need help" })).toBeSelected();
  });
});
