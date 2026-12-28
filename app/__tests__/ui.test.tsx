import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { stripCategories } from "../src/lib/categories";
import { formatStart } from "../src/lib/format";
import { JobTicketCard, type JobTicketItem } from "../src/components/JobTicketCard";
import { Button, EmptyState, ErrorState, Logo, PasswordField, TextField } from "../src/ui";

// The ticket loads the poster's photo through React Query; these tests need no server.
jest.mock("../src/api/queries", () => ({ usePublicProfile: () => ({ data: undefined }) }));

describe("Button", () => {
  it("fires onPress when enabled", async () => {
    const onPress = jest.fn();
    await render(<Button title="Send OTP" onPress={onPress} />);
    await fireEvent.press(screen.getByRole("button", { name: "Send OTP" }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("ignores taps while disabled", async () => {
    const onPress = jest.fn();
    await render(<Button title="Publish" disabled onPress={onPress} />);
    await fireEvent.press(screen.getByRole("button", { name: "Publish" }));
    expect(onPress).not.toHaveBeenCalled();
  });

  it("shows a spinner, reports busy, and blocks double submits while loading", async () => {
    const onPress = jest.fn();
    await render(<Button title="Verify" loading onPress={onPress} />);
    const button = screen.getByRole("button", { name: "Verify" });
    expect(button).toBeBusy();
    expect(button).toBeDisabled();
    expect(screen.getByTestId("button-spinner")).toBeOnTheScreen();
    await fireEvent.press(button);
    expect(onPress).not.toHaveBeenCalled();
  });
});

describe("TextField", () => {
  it("is labelled and announces its error", async () => {
    await render(<TextField label="Mobile number" value="+91" error="Enter 10 digits" />);
    expect(screen.getByLabelText("Mobile number")).toBeOnTheScreen();
    expect(screen.getByRole("alert")).toHaveTextContent("Enter 10 digits");
  });

  it("shows the hint when there is no error", async () => {
    await render(<TextField label="Slots" value="1" hint="1 to 20" />);
    expect(screen.getByText("1 to 20")).toBeOnTheScreen();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("state views", () => {
  it("error state offers a retry", async () => {
    const onRetry = jest.fn();
    await render(<ErrorState message="No internet connection" onRetry={onRetry} />);
    expect(screen.getByText("No internet connection")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("empty state action is optional", async () => {
    await render(<EmptyState title="No gigs here yet" />);
    expect(screen.getByText("No gigs here yet")).toBeOnTheScreen();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("JobTicketCard", () => {
  const job: JobTicketItem = {
    id: "j1",
    title: "Event registration desk",
    category: "event_staff",
    areaLabel: "Indiranagar",
    distanceKm: 1.24,
    payPaise: 80_000,
    payUnit: "hour",
    slots: 2,
    filledSlots: 1,
    urgency: "urgent",
    startsAt: "2026-12-06T03:30:00Z",
    clientName: "Rohan S",
    clientVerified: true,
    clientRating: 4.5,
    clientId: null,
  };

  it("reads as one sentence to screen readers and opens on tap", async () => {
    const onPress = jest.fn();
    await render(<JobTicketCard job={job} onPress={onPress} />);
    const card = screen.getByRole("button", { name: /Event registration desk, ₹800 per hour/ });
    expect(card.props.accessibilityLabel).toContain("1 of 2 slots left");
    expect(card.props.accessibilityLabel).toContain("rated 4.5 out of 5");
    expect(screen.getByText("per hour")).toBeOnTheScreen();
    expect(screen.getByText("★ 4.5")).toBeOnTheScreen();
    expect(screen.getByText("Urgent")).toBeOnTheScreen();
    await fireEvent.press(card);
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe("Job ticket wording (redesign step 4.2)", () => {
  const now = new Date("2026-12-22T15:00:00Z"); // 8:30 pm in India

  it("says today and tomorrow by the Indian day, and names the day after that", () => {
    expect(formatStart("2026-12-22T18:00:00Z", now)).toBe("Today, 11:30 pm");
    expect(formatStart("2026-12-22T18:30:00Z", now)).toBe("Tomorrow, 12:00 am");
    expect(formatStart("2026-12-26T03:30:00Z", now)).toMatch(/^Sat,? 26 Dec, 9:00 am$/);
  });

  it("puts the person's own work first in the category row and never hides the picked one", () => {
    const all = Array.from({ length: 20 }, (_, i) => ({ code: `c${i}`, name: `C${i}`, requires_police_check: false }));
    const codes = (skills: string[], picked: string | null) => stripCategories(all, skills, picked ? [picked] : [], 4).map((c) => c.code);
    expect(codes([], null)).toEqual(["c0", "c1", "c2", "c3"]);
    expect(codes(["c9", "c5"], "c1")).toEqual(["c5", "c9", "c0", "c1"]);
    expect(codes([], "c15")).toEqual(["c15", "c0", "c1", "c2", "c3"]);
  });
});

describe("Logo", () => {
  it("is announced once as 'Gigssy' and shows the tagline", async () => {
    await render(<Logo />);
    expect(screen.getByRole("image", { name: "Gigssy" })).toBeOnTheScreen();
    expect(screen.getByText("Local gigs · Verified people")).toBeOnTheScreen();
  });
});

describe("PasswordField", () => {
  it("hides the password until the eye is pressed", async () => {
    await render(<PasswordField label="Password" value="monsoon kite 42" />);
    const input = screen.getByLabelText("Password");
    expect(input.props.secureTextEntry).toBe(true);
    await fireEvent.press(screen.getByRole("button", { name: "Show password" }));
    expect(screen.getByLabelText("Password").props.secureTextEntry).toBe(false);
    expect(screen.getByRole("button", { name: "Hide password" })).toBeOnTheScreen();
  });
});
