import React from "react";
import { Text as RNText } from "react-native";
import { fireEvent, render, screen, within } from "@testing-library/react-native";
import { FloatingDock } from "../src/components/FloatingDock";
import { colors } from "../src/theme/tokens";

// The dock is given what the tabs navigator gives any custom tab bar; these are fakes of that.
type Opts = Record<string, unknown>;
function setup(focusedIndex: number, opts: Record<string, Opts>, prevent = false) {
  const names = Object.keys(opts);
  const routes = names.map((name) => ({ key: `${name}-key`, name }));
  const descriptors = Object.fromEntries(
    names.map((name) => [
      `${name}-key`,
      {
        options: {
          tabBarIcon: ({ color }: { color: string }) => <RNText testID={`icon-${name}`}>{color}</RNText>,
          ...opts[name],
        },
      },
    ]),
  );
  const emit = jest.fn(() => ({ defaultPrevented: prevent }));
  const navigateToTab = jest.fn();
  const props = {
    state: { index: focusedIndex, routes },
    descriptors,
    emitter: { emit },
    navigateToTab,
    insets: { top: 0, bottom: 0, left: 0, right: 0 },
  } as unknown as React.ComponentProps<typeof FloatingDock>;
  return { props, emit, navigateToTab };
}

const WORKER = {
  feed: { tabBarLabel: "Jobs" },
  // exactly what Expo Router makes of `href: null`
  post: { tabBarLabel: "My gigs", tabBarItemStyle: { display: "none" } },
  applications: { title: "Applications" },
  chat: { title: "Chat", tabBarBadge: "3" },
  profile: { title: "Profile" },
};

describe("FloatingDock (Visual system v2, V2)", () => {
  it("draws only the visible tabs", async () => {
    const { props } = setup(0, WORKER);
    await render(<FloatingDock {...props} />);
    expect(screen.getAllByRole("tab")).toHaveLength(4);
    expect(screen.queryByText("My gigs")).toBeNull();
  });

  it("marks the active tab and draws its icon in the action colour", async () => {
    const { props } = setup(0, WORKER);
    await render(<FloatingDock {...props} />);
    expect(screen.getByRole("tab", { name: "Jobs" })).toBeSelected();
    expect(screen.getByRole("tab", { name: "Profile" })).not.toBeSelected();
    expect(screen.getByTestId("icon-feed")).toHaveTextContent(colors.amberInk);
    expect(screen.getByTestId("icon-profile")).toHaveTextContent(colors.inkMuted);
  });

  it("shows the unread count as a badge and says it to screen readers", async () => {
    const { props } = setup(0, WORKER);
    await render(<FloatingDock {...props} />);
    expect(screen.getByTestId("tab-badge-chat")).toHaveTextContent("3");
    expect(screen.getByRole("tab", { name: "Chat, 3" })).toBeOnTheScreen();
  });

  it("emits tabPress, then switches tab", async () => {
    const { props, emit, navigateToTab } = setup(0, WORKER);
    await render(<FloatingDock {...props} />);
    await fireEvent.press(screen.getByRole("tab", { name: "Profile" }));
    expect(emit).toHaveBeenCalledWith({ type: "tabPress", target: "profile-key", canPreventDefault: true });
    expect(navigateToTab).toHaveBeenCalledWith("profile-key");
  });

  it("does not switch when a listener cancels the press ", async () => {
    const { props, navigateToTab, emit } = setup(0, { post: { tabBarLabel: "My gigs" }, "post-gig": { tabBarLabel: "Post a gig" } }, true);
    await render(<FloatingDock {...props} />);
    await fireEvent.press(screen.getByRole("tab", { name: "Post a gig" }));
    expect(emit).toHaveBeenCalled();
    expect(navigateToTab).not.toHaveBeenCalled();
  });

  it("puts the round button in the middle: the last two tabs right of it, the rest left", async () => {
    const onPress = jest.fn();
    const { props, emit } = setup(0, WORKER);
    const action = { label: "Nearby", accessibilityLabel: "Gigs near me on a map", icon: null, onPress };
    const { rerender } = await render(<FloatingDock {...props} action={action} />);
    expect(screen.getAllByRole("tab")).toHaveLength(4); // a button, not a fifth tab
    expect(within(screen.getByTestId("dock-left")).getAllByRole("tab")).toHaveLength(2);
    // Edge to edge and centred: a "50%" position stood 12 px left of the middle on a phone.
    expect(screen.getByTestId("dock-action-row")).toHaveStyle({ left: 0, right: 0, alignItems: "center" });
    await fireEvent.press(screen.getByRole("button", { name: "Gigs near me on a map" }));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(emit).not.toHaveBeenCalled();
    // What it opened is on screen: the tab underneath must not look active too.
    await rerender(<FloatingDock {...props} action={{ ...action, selected: true }} />);
    expect(screen.getByRole("tab", { name: "Jobs" })).not.toBeSelected();
    expect(screen.getByRole("button", { name: "Gigs near me on a map" })).toBeSelected();
  });

  it("does not re-navigate when the active tab is pressed again", async () => {
    const { props, navigateToTab } = setup(0, WORKER);
    await render(<FloatingDock {...props} />);
    await fireEvent.press(screen.getByRole("tab", { name: "Jobs" }));
    expect(navigateToTab).not.toHaveBeenCalled();
  });
});
