import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import PostGigScreen from "../app/jobs/new";

const mockMutate = jest.fn();
const mockReplace = jest.fn();
const mockBack = jest.fn();

jest.mock("expo-router", () => ({
  useRouter: () => ({ replace: mockReplace, push: jest.fn(), back: mockBack }),
  // The page sets its own header; draw it so the back arrow can be pressed.
  Stack: { Screen: ({ options }: { options: { header: () => React.ReactNode } }) => options.header() },
}));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
  useMutation: () => ({ mutate: mockMutate, isPending: false }),
}));
jest.mock("../src/api/instance", () => ({ api: { post: jest.fn() } }));
jest.mock("../src/api/queries", () => ({
  queryKeys: { myJobs: ["me", "jobs"], feedAll: ["feed"] },
  useMeta: () => ({
    isPending: false,
    isError: false,
    data: { categories: [{ code: "event_staff", name: "Event staff", requires_police_check: false, unlock_paise: 2900 }] },
  }),
}));
jest.mock("../src/lib/location", () => ({
  useCurrentLocation: () => ({ state: { status: "ready", coords: { lat: 12.9784, lng: 77.6408 } }, retry: jest.fn() }),
  areaNameFor: () => Promise.resolve("Indiranagar"),
  preciseFix: jest.fn(),
}));

beforeEach(() => jest.clearAllMocks());

async function fillStepOne() {
  await fireEvent.changeText(screen.getByLabelText("Search or pick a category"), "staff");
  await fireEvent.press(screen.getByRole("button", { name: "Event staff" }));
  await fireEvent.changeText(screen.getByLabelText("Gig title"), "Stage crew for a fest");
  await fireEvent.changeText(screen.getByLabelText("What needs doing"), "Set up the stage and carry sound gear.");
  await fireEvent.changeText(screen.getByLabelText("Pay (₹)"), "1200");
}

describe("Post a gig in three steps (U4)", () => {
  it("starts on step 1 of 3 and keeps the privacy promise in the bottom bar", async () => {
    await render(<PostGigScreen />);
    expect(screen.getByText("What kind of gig?")).toBeOnTheScreen();
    expect(screen.getByText("1 of 3")).toBeOnTheScreen();
    expect(screen.getByText("Only the area name is public. The exact address stays private.")).toBeOnTheScreen();
    expect(screen.queryByLabelText("Start time")).toBeNull(); // step 2's fields wait
  });

  it("checks only step 1's fields before moving on", async () => {
    await render(<PostGigScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Next: when and where" }));
    expect(screen.getByText("What kind of gig?")).toBeOnTheScreen();
    expect(screen.queryByText(/start time/i)).toBeNull(); // no errors from step 2 yet
    expect(screen.getAllByRole("alert").length).toBeGreaterThan(0);
  });

  it("counts people with − and + between 1 and the maximum", async () => {
    await render(<PostGigScreen />);
    expect(screen.getByRole("button", { name: "Fewer people" })).toBeDisabled();
    await fireEvent.press(screen.getByRole("button", { name: "More people" }));
    await fireEvent.press(screen.getByRole("button", { name: "More people" }));
    expect(screen.getByText("3")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Fewer people" }));
    expect(screen.getByText("2")).toBeOnTheScreen();
  });

  it("goes through when and where to a review, then posts; Back and Edit return", async () => {
    await render(<PostGigScreen />);
    await fillStepOne();
    await fireEvent.press(screen.getByRole("button", { name: "Next: when and where" }));
    expect(screen.getByText("When and where")).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByLabelText("Gig title")).toHaveProp("value", "Stage crew for a fest"); // kept
    expect(mockBack).not.toHaveBeenCalled(); // the arrow went to step 1, it did not leave the form
    await fireEvent.press(screen.getByRole("button", { name: "Next: when and where" }));

    await fireEvent.press(screen.getByRole("button", { name: "Tomorrow" }));
    await fireEvent.changeText(screen.getByLabelText("Start time"), "10:00");
    await fireEvent.changeText(screen.getByLabelText("Area (shown publicly)"), "Indiranagar");
    await fireEvent.changeText(screen.getByLabelText("Exact address (private)"), "12 CMH Road, 2nd floor");
    await fireEvent.press(screen.getByRole("button", { name: "Next: check and post" }));

    expect(screen.getByText("Check and post")).toBeOnTheScreen();
    expect(screen.getByText("Stage crew for a fest")).toBeOnTheScreen();
    expect(screen.getByText("₹1200")).toBeOnTheScreen();
    expect(screen.getByText(/Tomorrow · 10:00/)).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole("button", { name: "Publish gig" }));
    expect(mockMutate).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getAllByRole("button", { name: "Edit" })[0]);
    expect(screen.getByText("What kind of gig?")).toBeOnTheScreen();
  });
});
