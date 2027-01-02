import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import NotificationSettingsScreen from "../app/notification-settings";
import { alertsSummary, dayLabel, hhmm, inboxKind, inboxSections, inboxTarget, parseQuietHours, pushTarget, shortWhen } from "../src/lib/notifications";

const mockMutate = jest.fn();
let mockPrefs: Record<string, unknown>;
const mockEnable = jest.fn();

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
jest.mock("expo-notifications", () => ({}));
jest.mock("expo-router", () => ({ router: { push: jest.fn() } }));
jest.mock("../src/lib/push", () => ({
  ...jest.requireActual("../src/lib/push"),
  push: { enable: (...args: unknown[]) => mockEnable(...args) },
}));
jest.mock("../src/api/queries", () => ({
  queryKeys: { notificationPrefs: ["me", "notification-prefs"] },
  useNotificationPrefs: () => mockPrefs,
  useMeta: () => ({ data: { cities: [{ code: "BLR", name: "Bengaluru", is_live: true, lat: 12.97, lng: 77.59 }] } }),
}));

it("names the day of a chat message", () => {
  const now = new Date("2026-12-11T09:30:00Z");
  expect(dayLabel("2026-12-11T05:00:00Z", now)).toBe("Today");
  expect(dayLabel("2026-12-10T05:00:00Z", now)).toBe("Yesterday");
});

describe("a tap on a push", () => {
  it("opens the page it is about, else the inbox", () => {
    expect(pushTarget({ type: "chat_message", conversation_id: "c1" })).toBe("/chat/c1");
    expect(pushTarget({ type: "gig_soon", job_id: "j1", "google.sent_time": 1 })).toBe("/gig-day/j1");
    expect(pushTarget({ type: "gig_soon_client", job_id: "j1" })).toBe("/applicants/j1");
    expect(pushTarget({ type: "reminder", day: "2027-01-20" })).toBe("/calendar?day=2027-01-20");
    expect(pushTarget({ type: "plan_paid" })).toBe("/plan");
    expect(pushTarget({ type: "application_declined", job_id: "j1" })).toBe("/(tabs)/feed");
    expect(pushTarget({ type: "refund_issued" })).toBe("/inbox");
    expect(pushTarget({})).toBe("/inbox"); // an older server sends no data
  });

  it("never builds an address from something that isn't an id", () => {
    expect(pushTarget({ type: "job_nearby", job_id: "../settings?x=1" })).toBe("/inbox");
    expect(pushTarget({ type: "gig_boosted", job_id: { a: 1 } })).toBe("/inbox");
  });
});

describe("inboxTarget", () => {
  it("opens the gig, the unlock screen or KYC depending on the alert", () => {
    expect(inboxTarget({ type: "job_nearby", data: { job_id: "j1" } })).toBe("/jobs/j1");
    expect(inboxTarget({ type: "application_new", data: { job_id: "j1", application_id: "a1" } })).toBe("/applicants/j1");
    expect(inboxTarget({ type: "application_accepted", data: { job_id: "j1", application_id: "a1" } })).toBe(
      "/unlock/a1?jobId=j1",
    );
    expect(inboxTarget({ type: "kyc_decided", data: {} })).toBe("/(auth)/kyc");
    expect(inboxTarget({ type: "account_warning", data: {} })).toBe("/(tabs)/profile");
    expect(inboxTarget({ type: "profile_removed", data: {} })).toBe("/edit-profile");
    expect(inboxTarget({ type: "account_suspended", data: {} })).toBe("/suspended");
    expect(inboxTarget({ type: "contact_changed", data: {} })).toBe("/settings");
    expect(inboxTarget({ type: "second_step_changed", data: {} })).toBe("/settings");
    expect(inboxTarget({ type: "apply_banned", data: {} })).toBe("/applications");
    // F4.7: a voided no-show opens the gig it was about, else the Applications tab.
    expect(inboxTarget({ type: "no_show_voided", data: { job_id: "j1" } })).toBe("/jobs/j1");
    expect(inboxTarget({ type: "no_show_voided", data: {} })).toBe("/applications");
    expect(inboxTarget({ type: "client_no_show", data: { job_id: "j1" } })).toBe("/help/new?jobId=j1");
    expect(inboxTarget({ type: "gig_hidden", data: { job_id: "j1" } })).toBe("/jobs/j1");
    expect(inboxTarget({ type: "anything", data: { conversation_id: "c1" } })).toBe("/chat/c1");
  });

  it("opens nothing when there is nothing more to see", () => {
    expect(inboxTarget({ type: "refund_issued", data: {} })).toBeNull();
    expect(inboxTarget({ type: "job_nearby", data: null })).toBeNull();
    expect(inboxTarget({ type: "job_nearby", data: { job_id: "" } })).toBeNull();
  });
});

it("sums up the alert settings, and says when no gig alert can come", () => {
  const p = { push_enabled: true, job_alert_radius_km: 5, quiet_from: null, quiet_to: null, alert_lat: 12.9, alert_lng: 77.6 };
  expect(alertsSummary(p)).toBe("Alerts within 5 km");
  expect(alertsSummary({ ...p, quiet_from: "22:00:00", quiet_to: "07:00:00" })).toBe("Alerts within 5 km · quiet 22:00 to 07:00");
  expect(alertsSummary({ ...p, alert_lat: null })).toMatch(/No alert spot yet/);
  expect(alertsSummary({ ...p, push_enabled: false })).toBe("New gig alerts are off");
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

  beforeEach(() => {
    mockMutate.mockReset();
    mockEnable.mockReset();
    mockEnable.mockResolvedValue({ kind: "off" });
  });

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

  it("the whole alert row is a switch, and Save sends what it shows", async () => {
    mockPrefs = { isPending: false, isError: false, data: prefs };
    await render(<NotificationSettingsScreen />);
    const alerts = () => screen.getByRole("switch", { name: "Alert me about new gigs nearby" });
    expect(alerts()).toBeChecked();
    await fireEvent.press(alerts());
    expect(alerts()).not.toBeChecked();
    await fireEvent.press(screen.getByText("Save settings"));
    expect(mockMutate).toHaveBeenCalledWith({ ...prefs, push_enabled: false });
  });

  it("refuses half-filled quiet hours without calling the server", async () => {
    mockPrefs = { isPending: false, isError: false, data: prefs };
    await render(<NotificationSettingsScreen />);
    await fireEvent.changeText(screen.getByPlaceholderText("22:00"), "22:00");
    await fireEvent.press(screen.getByText("Save settings"));
    expect(mockMutate).not.toHaveBeenCalled();
    expect(screen.getByText(/leave both empty/)).toBeTruthy();
  });

  it("phone push: checks quietly, asks only when 'Turn on' is tapped", async () => {
    mockPrefs = { isPending: false, isError: false, data: prefs };
    mockEnable.mockResolvedValueOnce({ kind: "off" }).mockResolvedValueOnce({ kind: "on" });
    await render(<NotificationSettingsScreen />);
    expect(await screen.findByText(/Off on this phone/)).toBeTruthy();
    expect(mockEnable).toHaveBeenCalledWith({ ask: false });
    await fireEvent.press(screen.getByText("Turn on phone notifications"));
    expect(mockEnable).toHaveBeenLastCalledWith({ ask: true });
    expect(await screen.findByText(/new alerts reach this phone/)).toBeTruthy();
    expect(screen.queryByText("Turn on phone notifications")).toBeNull();
  });

  it("phone push: blocked points to phone settings; no Firebase says so", async () => {
    mockPrefs = { isPending: false, isError: false, data: prefs };
    mockEnable.mockResolvedValueOnce({ kind: "blocked" });
    await render(<NotificationSettingsScreen />);
    expect(await screen.findByText("Open phone settings")).toBeTruthy();
    expect(screen.queryByText("Turn on phone notifications")).toBeNull();

    mockEnable.mockResolvedValueOnce({ kind: "no_firebase" });
    await render(<NotificationSettingsScreen />);
    expect(await screen.findByText(/no Firebase setup yet/)).toBeTruthy();
  });

  it("alert spot: says there are no job alerts until one is set", async () => {
    mockPrefs = { isPending: false, isError: false, data: { ...prefs, alert_lat: 12.97, alert_lng: 77.64 } };
    await render(<NotificationSettingsScreen />);
    expect(screen.getByText("Your alert spot")).toBeTruthy();
    expect(screen.getByText("Bengaluru · 12.9700, 77.6400")).toBeTruthy();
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

describe("U5 inbox and chat list helpers", () => {
  // 11 Dec 2026, 15:00 IST
  const NOW = new Date("2026-12-11T09:30:00Z");

  it("splits by IST day: just after midnight IST counts as today", () => {
    const items = [
      { id: "a", created_at: "2026-12-10T18:45:00Z" }, // 00:15 IST on the 11th
      { id: "b", created_at: "2026-12-10T18:00:00Z" }, // 23:30 IST on the 10th
      { id: "c", created_at: null },
    ];
    const s = inboxSections(items, NOW);
    expect(s.map((x) => [x.key, x.items.map((i) => i.id)])).toEqual([
      ["today", ["a"]],
      ["earlier", ["b", "c"]],
    ]);
    expect(inboxSections([], NOW)).toEqual([]);
  });

  it("gives each real server alert type an icon family; unknown ones stay general", () => {
    expect(inboxKind("application_accepted")).toBe("good");
    expect(inboxKind("kyc_decided")).toBe("id"); // may be a refusal: never a tick
    expect(inboxKind("rate_gig")).toBe("rate");
    expect(inboxKind("account_suspended")).toBe("warning");
    expect(inboxKind("job_nearby")).toBe("general");
    expect(inboxKind("something_new")).toBe("general");
  });

  it("writes short times: clock today, Yesterday, then a date", () => {
    expect(shortWhen("2026-12-11T09:32:00Z", NOW)).toBe("3:02 pm");
    expect(shortWhen("2026-12-10T05:00:00Z", NOW)).toBe("Yesterday");
    expect(shortWhen("2026-12-03T05:00:00Z", NOW)).toBe("3 Dec");
  });
});
