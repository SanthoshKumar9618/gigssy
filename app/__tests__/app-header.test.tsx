import React from "react";
import { StyleSheet } from "react-native";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { AppHeader } from "../src/components/AppHeader";
import { Button, EmptyState } from "../src/ui";

jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }) }));
jest.mock("../src/api/queries", () => ({ useInbox: () => ({ data: undefined }) }));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 30, bottom: 0, left: 0, right: 0 }) };
});

describe("AppHeader", () => {
  it("shows the title and the Gigssy logo below the status bar", async () => {
    const { toJSON } = await render(<AppHeader title="Alerts" />);
    expect(screen.getByRole("header", { name: "Alerts" })).toBeOnTheScreen();
    expect(screen.getByLabelText("Gigssy")).toBeOnTheScreen();
    const root = toJSON() as unknown as { props: { style: object } };
    expect(Number(StyleSheet.flatten(root.props.style as never)["paddingTop"])).toBeGreaterThan(30);
  });

  it("has a back button only when there is somewhere to go back to", async () => {
    const onBack = jest.fn();
    const { rerender } = await render(<AppHeader title="Alerts" onBack={onBack} />);
    await fireEvent.press(screen.getByRole("button", { name: "Back" }));
    expect(onBack).toHaveBeenCalledTimes(1);
    await rerender(<AppHeader title="Alerts" />);
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
  });
});

describe("button position", () => {
  const style = (name: string) => StyleSheet.flatten(screen.getByRole("button", { name }).props.style);

  it("centres the button of an empty page", async () => {
    await render(<EmptyState title="No applications yet" actionTitle="Find gigs" onAction={jest.fn()} />);
    expect(style("Find gigs").alignSelf).toBe("center");
  });

  it("lets buttons in one row share it", async () => {
    await render(<Button title="Take photo" variant="secondary" grow onPress={jest.fn()} />);
    expect(style("Take photo")).toMatchObject({ flexGrow: 1, alignSelf: "stretch" });
  });
});
