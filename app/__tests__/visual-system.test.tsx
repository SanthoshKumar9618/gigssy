import React from "react";
import { StyleSheet } from "react-native";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { categoryColors, colors } from "../src/theme/tokens";
import { CategoryIcon, categoryStyle } from "../src/components/CategoryIcon";
import { Badge, Button, TextField } from "../src/ui";

// Visual system v3 (design canvas, applied 17 Dec 2026). These pairs are the ones the app draws text
// with; if a token change drops one below WCAG AA (4.5:1), this fails and names the pair.
function luminance(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = c.map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const TEXT_PAIRS: [keyof typeof colors, keyof typeof colors][] = [
  ["ink", "paper"],
  ["ink", "surface"],
  ["inkMuted", "paper"],
  ["inkMuted", "surface"],
  ["inkFaint", "paper"],
  ["navy", "amber"],
  ["onDark", "ink"],
  ["onDark", "teal"],
  ["inkMuted", "track"],
  ["onDark", "coralInk"],
  ["amberInk", "amberSoft"],
  ["tealInk", "tealSoft"],
  ["coralInk", "coralSoft"],
  ["coralInk", "surface"],
  ["inkMuted", "surfaceMuted"],
];

describe("Visual system v3 tokens", () => {
  it.each(TEXT_PAIRS)("%s text on %s is at least 4.5:1", (fg, bg) => {
    expect(contrast(colors[fg], colors[bg])).toBeGreaterThanOrEqual(4.5);
  });

  it("uses a warm light page with white cards on it", () => {
    expect(colors.paper).toBe("#F6F4EF");
    expect(colors.surface).toBe("#FFFFFF");
  });
});

describe("Visual system v3 components", () => {
  it("draws the accent button in the action colour with navy text", async () => {
    await render(<Button title="Accept" variant="accent" onPress={jest.fn()} />);
    const style = StyleSheet.flatten(screen.getByRole("button", { name: "Accept" }).props.style);
    expect(style.backgroundColor).toBe(colors.amber);
    expect(StyleSheet.flatten(screen.getByText("Accept").props.style).color).toBe(colors.navy);
  });

  it("draws a button that is off in plain grey with readable text", async () => {
    await render(<Button title="Continue" disabled onPress={jest.fn()} />);
    const style = StyleSheet.flatten(screen.getByRole("button", { name: "Continue" }).props.style);
    expect(style.backgroundColor).toBe(colors.track);
    expect(StyleSheet.flatten(screen.getByText("Continue").props.style).color).toBe(colors.inkMuted);
  });

  it("gives a status pill a dot in its text colour and keeps the word", async () => {
    const { toJSON } = await render(<Badge label="Urgent" tone="coral" />);
    expect(screen.getByText("Urgent")).toBeOnTheScreen();
    expect(JSON.stringify(toJSON())).toContain(colors.coralInk);
  });
});

describe("Visual system v2: category colours (V3)", () => {
  // The 21 seeded codes in kernel.categories (backend/sql/gigssy_schema.sql + migration 0015).
  // Admins can add more later; those are drawn like "Other" until the app learns them.
  const SERVER_CODES = [
    "driving", "tuition", "event_staff", "delivery", "senior_tech", "dog_walking", "other",
    "catering", "lifeguard", "security_guard", "house_cleaning", "home_cook", "movers_helper",
    "warehouse", "promoter", "retail_staff", "office_help", "photo_video", "decoration",
    "handyman", "gardening",
  ];

  it("has a colour for every category the server knows", () => {
    expect(Object.keys(categoryColors).sort()).toEqual([...SERVER_CODES].sort());
  });

  it.each(Object.entries(categoryColors))("%s icon is at least 4.5:1 on its tile", (_code, c) => {
    expect(contrast(c.fg, c.bg)).toBeGreaterThanOrEqual(4.5);
  });

  it("draws an unknown (newer) category like Other", async () => {
    expect(categoryStyle("pet_sitting").code).toBe("other");
    await render(<CategoryIcon code="pet_sitting" />);
    expect(screen.getByTestId("category-icon-other", { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it("hides the tile from screen readers (the name is written next to it)", async () => {
    await render(<CategoryIcon code="delivery" />);
    expect(screen.queryByTestId("category-icon-delivery")).toBeNull(); // not in the accessible tree
    expect(screen.getByTestId("category-icon-delivery", { includeHiddenElements: true }).props.importantForAccessibility).toBe("no-hide-descendants");
  });
});

describe("Visual system v2: inputs (V4)", () => {
  const border = () => StyleSheet.flatten(screen.getByLabelText("Your name").props.style);

  it("has a soft grey outline at rest and a 2 px teal one while typing", async () => {
    await render(<TextField label="Your name" />);
    expect(border()).toMatchObject({ borderColor: colors.borderStrong, borderWidth: 1.5 });
    await fireEvent(screen.getByLabelText("Your name"), "focus");
    expect(border()).toMatchObject({ borderColor: colors.teal, borderWidth: 2 });
    await fireEvent(screen.getByLabelText("Your name"), "blur");
    expect(border()).toMatchObject({ borderColor: colors.borderStrong, borderWidth: 1.5 });
  });

  it("turns coral with the message written under it on error", async () => {
    await render(<TextField label="Your name" error="Enter your name" />);
    expect(border()).toMatchObject({ borderColor: colors.coralInk, borderWidth: 2 });
    expect(screen.getByRole("alert")).toHaveTextContent("Enter your name");
  });
});
