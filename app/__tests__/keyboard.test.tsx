/** The box being typed in stays above the keyboard (Android; iPhone uses built-in props). */
import React from "react";
import { Keyboard, Platform, StyleSheet, Text, View } from "react-native";
import { act, render, screen } from "@testing-library/react-native";
import { KeyboardSpace, coveredBy, scrollNeeded } from "../src/ui/Keyboard";

const HEIGHT = 800;
const handlers: Record<string, (e: unknown) => void> = {};
const realOS = Platform.OS;

beforeEach(() => {
  Platform.OS = "android";
  jest.spyOn(Keyboard, "addListener").mockImplementation(((name: string, fn: (e: unknown) => void) => {
    handlers[name] = fn;
    return { remove: () => delete handlers[name] };
  }) as never);
});
afterEach(() => {
  Platform.OS = realOS;
  jest.restoreAllMocks();
});

it("counts only what the keyboard really covers", () => {
  expect(coveredBy({ top: 0, height: HEIGHT }, 500)).toBe(300);
  expect(coveredBy({ top: 100, height: 600 }, 500)).toBe(200); // a bar under the page is covered first
  expect(coveredBy({ top: 0, height: 500 }, 500)).toBe(0); // the system already shrank the page
});

it("scrolls a covered box up with its hint, and leaves a visible one alone", () => {
  const view = { top: 0, height: 500 };
  expect(scrollNeeded({ top: 600, height: 56 }, view)).toBe(212);
  expect(scrollNeeded({ top: 200, height: 56 }, view)).toBe(0);
  expect(scrollNeeded({ top: 100, height: 900 }, view)).toBe(64); // tall box: its top stays in sight
});

it("gives up the keyboard's space while it is open, and takes it back after", async () => {
  // Views have no size in tests: make this page 800 tall.
  const views = (View as unknown as { prototype: { measureInWindow: (cb: (...n: number[]) => void) => void } }).prototype;
  jest.spyOn(views, "measureInWindow").mockImplementation((cb) => cb(0, 0, 400, HEIGHT));
  await render(
    <KeyboardSpace inset={20}>
      <Text>form</Text>
    </KeyboardSpace>,
  );
  const padding = () => StyleSheet.flatten(screen.getByText("form").parent!.parent!.props.style).paddingBottom;
  expect(padding()).toBe(0);
  await act(async () => handlers.keyboardDidShow!({ endCoordinates: { screenY: 500 } }));
  expect(padding()).toBe(280); // 300 covered, 20 of it already kept free by the page
  await act(async () => handlers.keyboardDidHide!({}));
  expect(padding()).toBe(0);
});
