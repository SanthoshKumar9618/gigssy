import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { ApplicantCard } from "../src/components/ApplicantCard";
import { CancelGigCard } from "../src/components/CancelGigCard";
import {
  applicationStatusInfo,
  canAccept,
  CANCEL_REASONS,
  slotsSummary,
  sortApplicants,
} from "../src/lib/applicants";
import type { Schemas } from "../src/api/types";

jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("../src/components/PosterAvatar", () => ({ PosterAvatar: () => null }));

function applicant(over: Partial<Schemas["ApplicantOut"]> = {}): Schemas["ApplicantOut"] {
  return {
    application_id: "app-1",
    freelancer_id: "user-1",
    status: "pending",
    note: "I have done events before",
    applied_at: "2026-12-04T05:00:00Z",
    display_name: "Asha K",
    id_verified: true,
    police_cleared: false,
    rating_avg: 4.6,
    jobs_done: 3,
    ...over,
  };
}

describe("applicant helpers", () => {
  it("puts people waiting for a decision first, oldest first", () => {
    const list = [
      { status: "declined", applied_at: "1" },
      { status: "accepted", applied_at: "2" },
      { status: "pending", applied_at: "4" },
      { status: "pending", applied_at: "3" },
    ];
    expect(sortApplicants(list).map((a) => `${a.status}${a.applied_at}`)).toEqual([
      "pending3",
      "pending4",
      "accepted2",
      "declined1",
    ]);
  });

  it("counts slots and allows accepting only on an open gig with room", () => {
    expect(slotsSummary({ slots: 3, filled_slots: 1 })).toBe("1 of 3 filled · 2 left");
    expect(slotsSummary({ slots: 2, filled_slots: 2 })).toBe("2 of 2 filled · all slots taken");
    expect(canAccept({ status: "open", slots: 2, filled_slots: 1 })).toBe(true);
    expect(canAccept({ status: "filled", slots: 2, filled_slots: 2 })).toBe(false);
    expect(canAccept({ status: "cancelled", slots: 2, filled_slots: 0 })).toBe(false);
  });

  it("labels statuses and keeps reasons within the server's 60 characters", () => {
    expect(applicationStatusInfo("pending").label).toBe("Waiting for you");
    expect(applicationStatusInfo("odd_state").label).toBe("odd state");
    for (const r of CANCEL_REASONS) expect(r.code.length).toBeLessThanOrEqual(60);
  });
});

describe("ApplicantCard", () => {
  const handlers = () => ({ onAccept: jest.fn(), onDecline: jest.fn(), onChat: jest.fn(), onOpen: jest.fn() });

  it("shows the person's details and both decisions", async () => {
    const h = handlers();
    await render(<ApplicantCard applicant={applicant()} acceptAllowed busy={null} disabled={false} {...h} />);
    expect(screen.getByText("Asha K")).toBeTruthy();
    expect(screen.getByText("★ 4.6 · 3 gigs done")).toBeTruthy();
    expect(screen.getByLabelText("ID verified")).toBeTruthy(); // step 4.6: a shield next to the name
    expect(screen.queryByText("Police verified")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "See Asha K's profile, ID verified" }));
    expect(h.onOpen).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText("Accept"));
    await fireEvent.press(screen.getByText("Decline"));
    expect(h.onAccept).toHaveBeenCalled();
    expect(h.onDecline).toHaveBeenCalled();
  });

  it("hides Accept when the gig is full, but still lets the client decline", async () => {
    await render(
      <ApplicantCard applicant={applicant({ rating_avg: null, jobs_done: 1 })} acceptAllowed={false} busy={null} disabled={false} {...handlers()} />,
    );
    expect(screen.queryByText("Accept")).toBeNull();
    expect(screen.getByText("Decline")).toBeTruthy();
    expect(screen.getByText("No ratings yet · 1 gig done")).toBeTruthy();
  });

  it("offers chat once accepted", async () => {
    const h = handlers();
    await render(<ApplicantCard applicant={applicant({ status: "accepted" })} acceptAllowed busy={null} disabled={false} {...h} />);
    await fireEvent.press(screen.getByText("Open chat"));
    expect(h.onChat).toHaveBeenCalled();
    expect(screen.queryByText("Decline")).toBeNull();
    expect(screen.getByText("Accepted")).toBeTruthy(); // the pill shows once decided
  });

  it("U5: a waiting applicant shows no status pill, the note in a bubble, Decline then Accept", async () => {
    await render(
      <ApplicantCard applicant={applicant({ note: "Can reach by 3 pm" })} acceptAllowed busy={null} disabled={false} {...handlers()} />,
    );
    expect(screen.queryByText("Waiting")).toBeNull();
    expect(screen.getByText("“Can reach by 3 pm”")).toBeTruthy();
    const buttons = screen.getAllByRole("button").map((b) => b.props.accessibilityLabel ?? "");
    expect(buttons.indexOf("Decline")).toBeLessThan(buttons.indexOf("Accept"));
  });
});

describe("CancelGigCard", () => {
  it("needs a reason before it cancels, and sends that reason", async () => {
    const onConfirm = jest.fn();
    await render(<CancelGigCard title="Stage crew" acceptedCount={1} loading={false} onConfirm={onConfirm} />);
    await fireEvent.press(screen.getByText("Cancel this gig"));
    expect(screen.getByText(/The person you accepted will be told/)).toBeTruthy();
    await fireEvent.press(screen.getByText("Cancel gig"));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByText("Stage crew")).toBeTruthy(); // which gig
    await fireEvent.press(screen.getByRole("radio", { name: "My plans changed" }));
    expect(screen.getByRole("radio", { name: "My plans changed" })).toBeChecked();
    await fireEvent.press(screen.getByText("Cancel gig"));
    expect(onConfirm).toHaveBeenCalledWith("plans_changed");
  });

  it("can be closed without cancelling", async () => {
    await render(<CancelGigCard title="Stage crew" acceptedCount={0} loading={false} onConfirm={jest.fn()} />);
    await fireEvent.press(screen.getByText("Cancel this gig"));
    await fireEvent.press(screen.getByText("Keep it"));
    expect(screen.queryByText("Why are you cancelling?")).toBeNull();
    expect(screen.getByText("Cancel this gig")).toBeTruthy();
  });
});
