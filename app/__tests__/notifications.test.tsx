import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import NotificationSettingsScreen from "../app/notification-settings";
import { hhmm, inboxTarget, parseQuietHours } from "../src/lib/notifications";

const mockMutate = jest.fn();
let mockPrefs: Record<string, unknown>;

jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ setQueryData: jest.fn() }),
  useMutation: () => ({ mutate: mockMutate, isPending: false }),
}));
jest.mock("../src/api/instance", () => ({ api: { put: jest.fn() } }));
jest.mock("../src/api/client", () => ({ friendlyMessage: (e: Error) => e.message }));
jest.mock("../src/lib/location", () => ({ preciseFix: jest.fn() }));
jest.mock("../src/api/queries", () => ({
  queryKeys: { notificationPrefs: ["me", "notification-prefs"] },
  useNotificationPrefs: () => mockPrefs,
}));

describe("inboxTarget", () => {
  it("opens the gig, the unlock screen or KYC depending on the alert", () => {
    expect(inboxTarget({ type: "job_nearby", data: { job_id: "j1" } })).toBe("/jobs/j1");
    expect(inboxTarget({ type: "application_new", data: { job_id: "j1", application_id: "a1" } })).toBe("/jobs/j1");
    expect(inboxTarget({ type: "application_accepted", data: { job_id: "j1", application_id: "a1" } })).toBe(
      "/unlock/a1?jobId=j1",
    );
    expect(inboxTarget({ type: "kyc_decided", data: {} })).toBe("/(auth)/kyc");
    expect(inboxTarget({ type: "police_decided", data: {} })).toBe("/police-check");
    expect(inboxTarget({ type: "account_warning", data: {} })).toBe("/(tabs)/profile");
    expect(inboxTarget({ type: "apply_banned", data: {} })).toBe("/(tabs)/applications");
    expect(inboxTarget({ type: "anything", data: { conversation_id: "c1" } })).toBe("/chat/c1");
  });

  it("opens nothing when there is nothing more to see", () => {
    expect(inboxTarget({ type: "refund_issued", data: {} })).toBeNull();
    expect(inboxTarget({ type: "job_nearby", data: null })).toBeNull();
    expect(inboxTarget({ type: "job_nearby", data: { job_id: "" } })).toBeNull();
  });
});

describe("quiet hours", () => {
  it("accepts both times or neither", () => {
    expect(parseQuietHours("", " ")).toEqual({ quiet_from: null, quiet_to: null });
    expect(parseQuietHours("22:00", "7:00")).toEqual({ quiet_from: "22:00", quiet_to: "07:00" });
    expect(parseQuietHours("22:00", "")).toMatch(/both/);
    expect(parseQuietHours("22:00", "22:00")).toMatch(/same time/);
    expect(hhmm("22:00:00")).toBe("22:00");
    expect(hhmm(null)).toBe("");
  });
});

describe("Notification settings screen", () => {
  const prefs = {
    push_enabled: true,
    job_alert_radius_km: 5,
    max_job_pushes_per_day: 20,
    quiet_from: null,
    quiet_to: null,
    alert_lat: null,
    alert_lng: null,
  };

  beforeEach(() => mockMutate.mockReset());

  it("saves the chosen radius and quiet hours", async () => {
    mockPrefs = { isPending: false, isError: false, data: prefs };
    await render(<NotificationSettingsScreen />);
    await fireEvent.press(screen.getByText("10 km"));
    await fireEvent.changeText(screen.getByPlaceholderText("22:00"), "22:30");
    await fireEvent.changeText(screen.getByPlaceholderText("07:00"), "06:00");
    await fireEvent.press(screen.getByText("Save settings"));
    expect(mockMutate).toHaveBeenCalledWith({
      ...prefs,
      job_alert_radius_km: 10,
      quiet_from: "22:30",
      quiet_to: "06:00",
    });
  });

  it("refuses half-filled quiet hours without calling the server", async () => {
    mockPrefs = { isPending: false, isError: false, data: prefs };
    await render(<NotificationSettingsScreen />);
    await fireEvent.changeText(screen.getByPlaceholderText("22:00"), "22:00");
    await fireEvent.press(screen.getByText("Save settings"));
    expect(mockMutate).not.toHaveBeenCalled();
    expect(screen.getByText(/leave both empty/)).toBeTruthy();
  });

  it("says plainly that phone push isn't on yet", async () => {
    mockPrefs = { isPending: false, isError: false, data: { ...prefs, alert_lat: 12.97, alert_lng: 77.64 } };
    await render(<NotificationSettingsScreen />);
    expect(screen.getByText(/push needs the Firebase setup/)).toBeTruthy();
    expect(screen.getByText(/Your alert spot/)).toBeTruthy();
    expect(screen.queryByText(/no new-gig alerts/)).toBeNull();
    await fireEvent.press(screen.getByText("Remove spot"));
    expect(screen.getByText("Not set yet")).toBeTruthy();
    // The server only alerts people with a spot: say so instead of implying it follows them.
    expect(screen.getByText(/no new-gig alerts until you set a spot/)).toBeTruthy();
  });

  it("shows the real load error", async () => {
    mockPrefs = { isPending: false, isError: true, isFetching: false, error: new Error("Network down"), refetch: jest.fn() };
    await render(<NotificationSettingsScreen />);
    expect(screen.getByText("Network down")).toBeTruthy();
  });
});
