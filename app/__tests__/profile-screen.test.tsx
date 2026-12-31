import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import ProfileScreen from "../app/(tabs)/profile";
import SettingsScreen from "../app/settings";

const mockPush = jest.fn();
const mockOpenSettings = jest.fn();
const mockSignOut = jest.fn(() => Promise.resolve());
let mockHeader: { headerRight?: () => React.ReactElement } = {};
const mockNavigation = { setOptions: (o: typeof mockHeader) => (mockHeader = o) };
const mockRouter = { push: mockPush };
let mockMe: Record<string, unknown>;
let mockContact = { phone_last4: "4321" as string | null, phone_verified: true, email_masked: null as string | null, has_password: true };
let mockLocated: boolean | null = true;

jest.mock("expo-router", () => ({ useRouter: () => mockRouter, useNavigation: () => mockNavigation }));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("../src/auth/SessionContext", () => ({ useSession: () => ({ status: "signedIn", signOut: mockSignOut }) }));
jest.mock("../src/lib/links", () => ({ openAppSettings: () => mockOpenSettings(), openLink: jest.fn() }));
jest.mock("../src/lib/location", () => ({ useLocationAllowed: () => mockLocated }));
jest.mock("../src/api/client", () => ({ friendlyMessage: (e: Error) => e.message }));
const mockSavePresence = jest.fn();
jest.mock("../src/api/presence", () => ({ useMyPresence: () => ({ visible: true, save: mockSavePresence }) }));
jest.mock("../src/api/queries", () => ({
  usePlan: () => ({ data: undefined }),
  useContact: () => ({ data: mockContact }),
  useMe: () => ({ isPending: false, isError: false, data: mockMe }),
  useMeta: () => ({
    data: {
      cities: [{ code: "BLR", name: "Bengaluru" }],
      categories: [{ code: "delivery", name: "Delivery" }],
      legal: { terms_url: "https://x/terms", privacy_url: "https://x/privacy" },
    },
  }),
  useNotificationPrefs: () => ({
    data: { push_enabled: true, job_alert_radius_km: 10, quiet_from: null, quiet_to: null, alert_lat: 12.9, alert_lng: 77.6 },
  }),
}));

beforeEach(() => {
  mockPush.mockReset();
  mockOpenSettings.mockReset();
  mockLocated = true;
  mockMe = {
    display_name: "Asha K",
    avatar_url: null,
    phone_last4: "4321",
    home_city_code: "BLR",
    kyc_status: "verified",
    rating_avg: 4.85,
    rating_count: 6,
    jobs_done: 14,
    bio: null,
    roles: ["freelancer"],
    skills: ["delivery"],
  };
});

describe("Profile", () => {
  it("shows the person, their numbers and what each row is set to", async () => {
    await render(<ProfileScreen />);
    expect(screen.getByText("Mobile ending 4321 · Bengaluru")).toBeTruthy();
    expect(screen.getByLabelText("14 gigs done")).toBeTruthy();
    expect(screen.getByText("Delivery")).toBeTruthy();
    expect(screen.getByText("Alerts within 10 km")).toBeTruthy();
    // "none" may also be a request still being checked, so it never says "not started".
    expect(screen.queryByText(/police/i)).toBeNull();
  });

  it("leads to the performance page, and shows worker rows only to workers (6.9)", async () => {
    mockMe = { ...mockMe, roles: ["client"], skills: [] };
    await render(<ProfileScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "See your performance" }));
    expect(mockPush).toHaveBeenCalledWith("/performance");
    expect(screen.queryByText("When can you work?")).toBeNull();
    expect(screen.queryByText("Your goal")).toBeNull();
  });

  it.each([
    [/^Identity verification/, "/(auth)/kyc"],
    [/^Edit profile/, "/edit-profile"],
    [/^When can you work/, "/availability"],
    [/^Your goal/, "/goals"],
    [/^Notification settings/, "/notification-settings"],
    [/^Privacy/, "/privacy"],
    [/^Notifications inbox/, "/inbox"],
    [/^Invite friends/, "/invite"],
    [/^Language/, "/settings"],
    [/^Blocked people/, "/blocked"],
  ])("%s opens %s", async (name, href) => {
    await render(<ProfileScreen />);
    await fireEvent.press(screen.getByRole("link", { name }));
    expect(mockPush).toHaveBeenCalledWith(href);
  });

  it("tells a suspended person, and only them", async () => {
    const { rerender } = await render(<ProfileScreen />);
    expect(screen.queryByText("Your account is suspended")).toBeNull();
    mockMe = { ...mockMe, status: "suspended" };
    await rerender(<ProfileScreen />);
    await fireEvent.press(screen.getByRole("link", { name: /^Your account is suspended/ }));
    expect(mockPush).toHaveBeenCalledWith("/suspended");
  });

  it("puts Settings in the header, and signs out", async () => {
    const { rerender } = await render(<ProfileScreen />);
    await fireEvent.press(screen.getByText("Sign out"));
    expect(mockSignOut).toHaveBeenCalled();
    await rerender(mockHeader.headerRight!());
    await fireEvent.press(screen.getByRole("button", { name: "Settings" }));
    expect(mockPush).toHaveBeenCalledWith("/settings");
  });
});

describe("Settings", () => {
  it("says so when the number was never checked, or is gone", async () => {
    mockContact = { ...mockContact, phone_verified: false };
    const { rerender } = await render(<SettingsScreen />);
    expect(screen.getByText("Ending 4321 · not confirmed yet")).toBeTruthy();
    mockContact = { ...mockContact, phone_last4: null };
    await rerender(<SettingsScreen />);
    expect(screen.getByText("No mobile number")).toBeTruthy();
    mockContact = { ...mockContact, phone_last4: "4321", phone_verified: true };
  });

  it("switches off that others see when I'm online", async () => {
    await render(<SettingsScreen />);
    const row = screen.getByRole("switch", { name: "Show when I'm online" });
    expect(row.props.accessibilityState).toEqual({ checked: true });
    await fireEvent.press(row);
    expect(mockSavePresence).toHaveBeenCalledWith(false);
  });

  it("says how location stands, and opens the phone's settings for it", async () => {
    mockLocated = false;
    await render(<SettingsScreen />);
    await fireEvent.press(screen.getByRole("link", { name: /^Location/ }));
    expect(mockOpenSettings).toHaveBeenCalled();
    expect(screen.getByText(/^Off\. Tap/)).toBeTruthy();
  });

  it("shows only the end of the number, and leads to its change and to deletion", async () => {
    await render(<SettingsScreen />);
    expect(screen.getByText("Ending 4321")).toBeTruthy();
    expect(screen.getByText("No email address yet")).toBeTruthy();
    await fireEvent.press(screen.getByRole("link", { name: /^Mobile number/ }));
    expect(mockPush).toHaveBeenCalledWith("/change-contact?what=phone");
    await fireEvent.press(screen.getByRole("link", { name: /^Email/ }));
    expect(mockPush).toHaveBeenCalledWith("/change-contact?what=email");
    await fireEvent.press(screen.getByRole("link", { name: /^Delete my account/ }));
    expect(mockPush).toHaveBeenCalledWith("/delete-account");
  });
});
