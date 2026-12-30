import { readFileSync } from "fs";
import { join } from "path";
import React from "react";
import { StyleSheet } from "react-native";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { avatarColors, categoryColors, colors, type } from "../src/theme/tokens";
import { CategoryIcon, categoryStyle } from "../src/components/CategoryIcon";
import { Avatar, avatarTone, Badge, Button, EmptyState, ErrorState, SkeletonList, TextField, TicketDivider } from "../src/ui";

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
  ["onPrimary", "amber"],
  ["onDark", "ink"],
  ["onDark", "teal"],
  ["inkMuted", "track"],
  ["onDark", "coralInk"],
  ["amberInk", "amberSoft"],
  ["tealInk", "tealSoft"],
  ["coralInk", "coralSoft"],
  ["coralInk", "surface"],
  ["inkMuted", "surfaceMuted"],
  ["neutralInk", "neutralSoft"],
];

describe("Visual system v3 tokens", () => {
  it.each(TEXT_PAIRS)("%s text on %s is at least 4.5:1", (fg, bg) => {
    expect(contrast(colors[fg], colors[bg])).toBeGreaterThanOrEqual(4.5);
  });

  it("uses a warm light page with white cards on it", () => {
    expect(colors.paper).toBe("#FAF7F0");
    expect(colors.surface).toBe("#FFFFFF");
  });

  it("uses terracotta for the one main action (22 Dec 2026)", () => {
    expect(colors.amber).toBe("#C2521D");
    expect(contrast(colors.amberInk, colors.surface)).toBeGreaterThanOrEqual(4.5);
  });

  it("sets headings in Anek Latin", () => {
    expect(type.display.fontFamily).toBe("AnekLatin_700Bold");
    expect(type.title.fontFamily).toBe("AnekLatin_700Bold");
  });
});

describe.each(["admin", "website"])("%s colours", (project) => {
  // Its src/styles/tokens.css repeats the app's values: a phone app and a web page can't share a file.
  const css = readFileSync(join(__dirname, `../../${project}/src/styles/tokens.css`), "utf8");
  const PAIRS: [string, string][] = [
    ["ink", colors.ink],
    ["ink-muted", colors.inkMuted],
    ["paper", colors.paper],
    ["surface", colors.surface],
    ["border", colors.border],
    ["amber", colors.amber],
    ["on-primary", colors.onPrimary],
    ["amber-soft", colors.amberSoft],
    ["amber-ink", colors.amberInk],
    ["teal", colors.teal],
    ["teal-soft", colors.tealSoft],
    ["teal-ink", colors.tealInk],
    ["coral", colors.coralInk], // the web draws coral as text, so it uses the dark one
    ["coral-soft", colors.coralSoft],
    ["coral-ink", colors.coralInk],
  ];
  it.each(PAIRS)("--color-%s is the app's value", (name, value) => {
    const found = new RegExp(`--color-${name}:\\s*(#[0-9a-f]{6})`, "i").exec(css)?.[1];
    expect(found?.toUpperCase()).toBe(value);
  });
});

describe("Visual system v3 components", () => {
  it("draws the accent button in the action colour with white text", async () => {
    await render(<Button title="Accept" variant="accent" onPress={jest.fn()} />);
    const style = StyleSheet.flatten(screen.getByRole("button", { name: "Accept" }).props.style);
    expect(style.backgroundColor).toBe(colors.amber);
    expect(StyleSheet.flatten(screen.getByText("Accept").props.style).color).toBe(colors.onPrimary);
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

describe("Shared parts (redesign step 2)", () => {
  it("keeps the words on a busy button: never only a dot", async () => {
    await render(<Button title="Send OTP" loading />);
    expect(screen.getByText("Send OTP")).toBeOnTheScreen();
    expect(screen.getByTestId("button-spinner")).toBeOnTheScreen();
  });

  it.each(avatarColors.map((c) => [c.bg, c.fg]))("initials on %s are at least 4.5:1", (bg, fg) => {
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it("gives a person the same avatar colour everywhere, and people different ones", async () => {
    expect(avatarTone(" asha rao ")).toBe(avatarTone("Asha Rao"));
    const names = ["Asha Rao", "Priya Sharma", "Arjun Menon", "Sneha Kulkarni", "Rohan S", "ರವಿ", ""];
    expect(new Set(names.map((n) => avatarTone(n).bg)).size).toBeGreaterThan(1);
    await render(<Avatar name="Asha Rao" />);
    expect(StyleSheet.flatten(screen.getByText("AR").props.style).color).toBe(avatarTone("Asha Rao").fg);
  });

  it("draws the tear line for the eye only", async () => {
    await render(<TicketDivider bleed={16} />);
    expect(screen.queryByTestId("ticket-divider")).toBeNull();
    const line = screen.getByTestId("ticket-divider", { includeHiddenElements: true });
    expect(StyleSheet.flatten(line.props.style).marginHorizontal).toBe(-16);
  });

  it("reads a loading list as one thing, not as empty boxes", async () => {
    await render(<SkeletonList label="Finding gigs near you…" />);
    expect(screen.getByRole("progressbar", { name: "Finding gigs near you…" })).toBeOnTheScreen();
  });

  it("shows an empty page and a problem on different tiles", async () => {
    const empty = await render(<EmptyState title="No gigs" />);
    expect(JSON.stringify(empty.toJSON())).toContain(colors.amberSoft);
    const problem = await render(<ErrorState message="No internet" />);
    expect(JSON.stringify(problem.toJSON())).toContain(colors.coralSoft);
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
