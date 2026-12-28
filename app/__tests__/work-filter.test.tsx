import React from "react";
import { render, screen } from "@testing-library/react-native";
import { WorkFilter } from "../src/components/maps/WorkFilter";
import type { Category } from "../src/api/queries";

const CATEGORIES = [
  ["delivery", "Delivery"],
  ["tuition", "Tuition"],
  ["driving", "Driving"],
  ["gardening", "Gardening"],
].map(([code, name]) => ({ code, name }) as Category);
const show = (skills: string[]) =>
  render(
    <WorkFilter categories={CATEGORIES} skills={skills} bySkills picked={[]} onAll={jest.fn()} onSkills={jest.fn()} onCategory={jest.fn()} />,
  );

it("names the person's skills, two in the chip and all of them for a screen reader", async () => {
  await show(["driving", "tuition", "delivery"]);
  expect(screen.getByText("My skills: Delivery, Tuition +1")).toBeTruthy();
  expect(screen.getByRole("button", { name: "My skills: Delivery, Tuition, Driving" })).toBeSelected();
  expect(screen.getByRole("button", { name: "All work" })).not.toBeSelected();
});

it("offers no skills choice to someone without skills", async () => {
  await show([]);
  expect(screen.queryByText(/My skills/)).toBeNull();
  expect(screen.getByRole("button", { name: "Gardening" })).toBeTruthy();
});
