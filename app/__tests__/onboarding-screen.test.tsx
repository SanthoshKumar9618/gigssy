import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import OnboardingScreen from "../app/onboarding";

const mockReplace = jest.fn();
const mockSetMode = jest.fn();
const mockMutate = jest.fn();

jest.mock("expo-router", () => ({
  Redirect: () => null,
  useRouter: () => ({ replace: mockReplace, push: jest.fn() }),
}));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return {
    SafeAreaView: View,
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  };
});
jest.mock("../src/auth/SessionContext", () => ({
  useSession: () => ({ status: "signedIn", signOut: jest.fn() }),
}));
jest.mock("../src/state/RoleContext", () => ({
  useRoleMode: () => ({ setMode: mockSetMode }),
}));
jest.mock("../src/api/queries", () => ({
  useMe: () => ({
    isPending: false,
    isError: false,
    data: { display_name: "Gigssy User", home_city_code: "BLR", skills: [], roles: [] },
  }),
  useMeta: () => ({
    isPending: false,
    isError: false,
    data: {
      cities: [{ code: "BLR", name: "Bengaluru", is_live: true }],
      categories: [
        { code: "delivery", name: "Delivery", requires_police_check: false, unlock_paise: 2900 },
        { code: "tuition", name: "Tuition", requires_police_check: true, unlock_paise: 4900 },
      ],
    },
  }),
}));
jest.mock("../src/api/profile", () => ({
  useSaveProfile: () => ({ mutate: mockMutate, isPending: false }),
}));

beforeEach(() => jest.clearAllMocks());

describe("Onboarding screen", () => {
  it("starts with an empty name instead of the placeholder", async () => {
    await render(<OnboardingScreen />);
    expect(screen.getByLabelText("Your name")).toHaveProp("value", "");
    expect(screen.getByRole("button", { name: "Bengaluru" })).toBeSelected();
  });

  it("asks for a real name before saving", async () => {
    await render(<OnboardingScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByText(/at least 2 letters/)).toBeOnTheScreen();
    expect(mockMutate).not.toHaveBeenCalled();
  });

  it("saves name, city, roles and skills, then opens the feed as a client", async () => {
    mockMutate.mockImplementation((_changes, opts) => opts.onSuccess());
    await render(<OnboardingScreen />);
    await fireEvent.changeText(screen.getByLabelText("Your name"), "  Asha   Rao ");
    await fireEvent.press(screen.getByRole("radio", { name: "Both" }));
    await fireEvent.press(screen.getByRole("button", { name: "Delivery" }));
    await fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    expect(mockMutate).toHaveBeenCalledWith(
      {
        displayName: "Asha Rao",
        cityCode: "BLR",
        roles: ["freelancer", "client"],
        skills: ["delivery"],
      },
      expect.any(Object)
    );
    expect(mockSetMode).toHaveBeenCalledWith("freelancer");
    expect(mockReplace).toHaveBeenCalledWith("/(tabs)/feed");
  });

  it("hides skills for someone who only needs help", async () => {
    await render(<OnboardingScreen />);
    await fireEvent.press(screen.getByRole("radio", { name: "Need help" }));
    expect(screen.queryByRole("button", { name: "Delivery" })).toBeNull();
  });

  it("U4: intents are cards with what they mean; languages are offered", async () => {
    await render(<OnboardingScreen />);
    expect(screen.getByRole("radio", { name: "Find work" })).toBeChecked();
    expect(screen.getByText("Post a gig and pick a verified person")).toBeOnTheScreen();
    for (const name of ["English", "हिन्दी", "ಕನ್ನಡ", "తెలుగు"]) {
      expect(screen.getByRole("button", { name })).toBeOnTheScreen();
    }
  });
});
