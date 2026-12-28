import React from "react";
import { Alert } from "react-native";
import { fireEvent, render, screen, within } from "@testing-library/react-native";
import ApplicationsScreen from "../app/(tabs)/applications";
import { ApiError } from "../src/api/errors";
import { trackerView } from "../src/lib/myApplications";

const mockPush = jest.fn();
const mockMutate = jest.fn();
const mockNavigate = jest.fn();
const mockSide = jest.fn();
let mockApps: Record<string, unknown>;

jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush, navigate: mockNavigate, replace: jest.fn() }) }));
jest.mock("../src/state/RoleContext", () => ({ useSide: (side: string) => mockSide(side) }));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
  useMutation: () => ({ mutate: mockMutate, isPending: false, variables: undefined }),
}));
jest.mock("../src/api/instance", () => ({ api: { post: jest.fn() } }));
jest.mock("../src/api/client", () => ({ friendlyMessage: (e: Error) => e.message }));
jest.mock("../src/api/queries", () => ({
  queryKeys: { myApplications: ["me", "applications"], job: (id: string) => ["job", id] },
  useMyApplications: () => mockApps,
}));

const app = (application_id: string, job_title: string, status: string, job_status = "open") => ({
  application_id,
  status,
  job_id: `job-${application_id}`,
  job_title,
  job_status,
  area_label: "Indiranagar",
  starts_at: "2026-12-06T03:30:00Z",
  applied_at: "2026-12-04T05:00:00Z",
});

function loaded(data: unknown[]) {
  return { isPending: false, isError: false, isRefetching: false, isFetching: false, data, refetch: jest.fn() };
}

beforeEach(() => {
  mockPush.mockReset();
  mockMutate.mockReset();
});

describe("trackerView", () => {
  it("lets a pending or accepted person withdraw only while the gig is live", () => {
    expect(trackerView({ status: "pending", job_status: "open" })).toMatchObject({ label: "Waiting", canWithdraw: true });
    expect(trackerView({ status: "accepted", job_status: "filled" })).toMatchObject({ canWithdraw: true, canUnlock: true });
    expect(trackerView({ status: "unlocked", job_status: "filled" })).toMatchObject({ canWithdraw: false, active: true });
  });

  it("shows expired and cancelled gigs instead of 'waiting' forever", () => {
    expect(trackerView({ status: "pending", job_status: "expired" })).toMatchObject({ label: "Expired", active: false });
    expect(trackerView({ status: "accepted", job_status: "cancelled" })).toMatchObject({ label: "Gig cancelled", canUnlock: false });
  });

  it("puts finished outcomes under past", () => {
    for (const status of ["declined", "withdrawn", "completed", "no_show", "cancelled"]) {
      expect(trackerView({ status, job_status: "completed" }).active).toBe(false);
    }
    expect(trackerView({ status: "on_hold", job_status: "open" }).label).toBe("on hold");
  });
});

describe("Applications screen", () => {
  it("shows active applications first and past ones behind the Past filter", async () => {
    mockApps = loaded([app("a", "Desk staff", "pending"), app("b", "Old move", "declined")]);
    await render(<ApplicationsScreen />);
    expect(screen.getByText("Desk staff")).toBeTruthy();
    expect(screen.getByText("Waiting for the client to decide.")).toBeTruthy();
    expect(screen.queryByText("Old move")).toBeNull();
    await fireEvent.press(screen.getByText(/^Past · \d+$/));
    expect(screen.getByText("Old move")).toBeTruthy();
    expect(screen.getByText("Declined")).toBeTruthy();
  });

  it("asks before withdrawing, then withdraws", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation((_t, _m, buttons) => {
      buttons?.find((b) => b.text === "Withdraw")?.onPress?.();
    });
    mockApps = loaded([app("a", "Desk staff", "pending")]);
    await render(<ApplicationsScreen />);
    await fireEvent.press(screen.getByText("Withdraw"));
    expect(alert).toHaveBeenCalled();
    expect(mockMutate).toHaveBeenCalledWith("a");
    alert.mockRestore();
  });

  it("links an accepted application to unlock, and the card to its gig", async () => {
    mockApps = loaded([app("a", "Desk staff", "accepted")]);
    await render(<ApplicationsScreen />);
    await fireEvent.press(screen.getByText("Open contact"));
    expect(mockPush).toHaveBeenCalledWith("/unlock/a?jobId=job-a");
    await fireEvent.press(screen.getByText("Desk staff"));
    expect(mockPush).toHaveBeenCalledWith("/jobs/job-a");
  });

  it("U5: counts each filter and puts the accepted next step in its own box", async () => {
    mockApps = loaded([app("a", "Desk staff", "accepted"), app("b", "Stage crew", "pending"), app("c", "Old move", "declined")]);
    await render(<ApplicationsScreen />);
    expect(screen.getByText("Active · 2")).toBeTruthy();
    expect(screen.getByText("Past · 1")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Open contact" })).toHaveLength(1);
  });

  it("says Today for a gig ahead, and keeps the year on past ones (redesign step 4.8)", async () => {
    mockApps = loaded([
      { ...app("a", "Desk staff", "pending"), starts_at: new Date().toISOString() },
      { ...app("b", "Old move", "declined"), starts_at: "2025-12-06T03:30:00Z" },
    ]);
    await render(<ApplicationsScreen />);
    expect(screen.getByText(/^Indiranagar · Today, /)).toBeTruthy();
    await fireEvent.press(screen.getByText("Past · 1"));
    expect(screen.getByText(/^Indiranagar · 6 Dec 2025/)).toBeTruthy();
  });

  it("sends a newcomer to the feed", async () => {
    mockApps = loaded([]);
    await render(<ApplicationsScreen />);
    await fireEvent.press(screen.getByText("Find gigs"));
    expect(mockSide).toHaveBeenCalledWith("freelancer"); // even when opened from the client side
    expect(mockNavigate).toHaveBeenCalledWith("/(tabs)/feed");
  });
});

describe("applications screen polish", () => {
  it("keeps the list when a refresh fails, and says it may be out of date", async () => {
    mockApps = { ...loaded([app("1", "Desk staff", "accepted")]), isError: true, error: new ApiError(503, "SERVER_ERROR", "Busy") };
    await render(<ApplicationsScreen />);
    expect(screen.getByText("Desk staff")).toBeOnTheScreen();
    expect(screen.getByRole("alert")).toHaveTextContent(/may be out of date/);
  });

  it("keeps Unlock and Withdraw outside the button that opens the gig", async () => {
    mockApps = loaded([app("1", "Desk staff", "accepted")]);
    await render(<ApplicationsScreen />);
    const open = screen.getByRole("button", { name: /Desk staff/ });
    expect(within(open).queryByText("Open contact")).toBeNull();
    expect(screen.getByRole("button", { name: "Open contact" })).toBeOnTheScreen();
    await fireEvent.press(open);
    expect(mockPush).toHaveBeenCalledWith("/jobs/job-1");
  });
});

describe("Gig day (6.7)", () => {
  it("opens from an unlocked gig only", async () => {
    mockApps = loaded([app("1", "Desk staff", "unlocked", "filled"), app("2", "Packing", "accepted")]);
    await render(<ApplicationsScreen />);
    expect(screen.getAllByText("Open gig day")).toHaveLength(1);
    await fireEvent.press(screen.getByText("Open gig day"));
    expect(mockPush).toHaveBeenCalledWith("/gig-day/job-1");
  });
});
