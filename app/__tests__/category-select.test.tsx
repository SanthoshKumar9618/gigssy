import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { CategorySelect } from "../src/components/CategorySelect";
import { searchCategories } from "../src/lib/categories";

const cat = (code: string, name: string) => ({ code, name, requires_police_check: false, unlock_paise: 2900 });
const CATS = [cat("delivery", "Delivery"), cat("home_help", "Home help"), cat("repair", "Wheel repair"), cat("other", "Other")];

describe("searchCategories", () => {
  it("matches the start of any word and keeps the server's order", () => {
    expect(searchCategories(CATS, "hel").map((c) => c.code)).toEqual(["home_help"]);
    expect(searchCategories(CATS, "  HOME he ").map((c) => c.code)).toEqual(["home_help"]);
    expect(searchCategories(CATS, "")).toBe(CATS);
  });
});

describe("CategorySelect", () => {
  it("opens with the arrow, picks one and closes", async () => {
    const onPick = jest.fn();
    await render(<CategorySelect categories={CATS} selected={[]} onPick={onPick} />);
    expect(screen.queryByRole("button", { name: "Delivery" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Open the category list" }));
    await fireEvent.press(screen.getByRole("button", { name: "Delivery" }));
    expect(onPick).toHaveBeenCalledWith("delivery");
    expect(screen.queryByRole("button", { name: "Delivery" })).toBeNull();
  });

  it("shows the picked name, filters while typing, and takes the last match on Done", async () => {
    const onPick = jest.fn();
    await render(<CategorySelect categories={CATS} selected={["delivery"]} onPick={onPick} />);
    const box = screen.getByLabelText("Search or pick a category");
    expect(box).toHaveProp("value", "Delivery");
    await fireEvent.changeText(box, "home");
    expect(screen.getByRole("button", { name: "Home help" })).toBeOnTheScreen();
    expect(screen.queryByRole("button", { name: "Delivery" })).toBeNull();
    await fireEvent(box, "submitEditing");
    expect(onPick).toHaveBeenCalledWith("home_help");
  });

  it("offers Other when nothing matches", async () => {
    await render(<CategorySelect categories={CATS} selected={[]} onPick={jest.fn()} />);
    await fireEvent.changeText(screen.getByLabelText("Search or pick a category"), "zzz");
    expect(screen.getByText("No category matches “zzz”.")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Other" })).toBeOnTheScreen();
  });
});
