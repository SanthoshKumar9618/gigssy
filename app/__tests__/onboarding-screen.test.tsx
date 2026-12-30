import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import OnboardingScreen from "../app/onboarding";

const mockReplace = jest.fn();
const mockSetMode = jest.fn();
const mockMutate = jest.fn();
const mockSetAvatar = jest.fn();
let mockAvatarUrl: string | null = null;
let mockKyc = "none";

let mockSkills: string[] = [];
let mockRoles: string[] = [];
let mockCity: string | null = "BLR"; // null = a new account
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
    data: {
      display_name: "Gigssy User",
      home_city_code: mockCity,
      skills: mockSkills,
      roles: mockRoles,
      avatar_url: mockAvatarUrl,
      kyc_status: mockKyc,
    },
  }),
  useMeta: () => ({
    isPending: false,
    isError: false,
    data: {
      cities: [{ code: "BLR", name: "Bengaluru", is_live: true }],
      categories: [
        { code: "delivery", name: "Delivery" },
        { code: "tuition", name: "Tuition" },
      ],
    },
  }),
}));
jest.mock("../src/api/profile", () => ({
  useSaveProfile: () => ({ mutate: mockMutate, isPending: false }),
  useSetAvatar: () => ({ mutate: mockSetAvatar, isPending: false }),
  useRemoveAvatar: () => ({ mutate: jest.fn(), isPending: false }),
}));
jest.mock("../src/config/env", () => ({ apiUrl: (u: string) => u }));
jest.mock("../src/media/upload", () => ({
  pickPhoto: () => Promise.resolve("file:///me.jpg"),
  UploadFailed: class extends Error {},
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockAvatarUrl = "https://files.example/me.jpg";
  mockKyc = "none";
  mockSkills = [];
  mockRoles = [];
  mockCity = "BLR";
});

describe("Onboarding screen", () => {
  it("starts with an empty name instead of the placeholder", async () => {
    await render(<OnboardingScreen />);
    expect(screen.getByLabelText("Your name")).toHaveProp("value", "");
    expect(screen.getByRole("button", { name: "Bengaluru" })).toBeSelected();
  });

  it("asks for a real name before saving", async () => {
    await render(<OnboardingScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getAllByText(/at least 2 letters/)).toHaveLength(2); // at the field and next to the button
    expect(mockMutate).not.toHaveBeenCalled();
  });

  it("saves name, city, roles and skills, then opens the ID check", async () => {
    mockMutate.mockImplementation((_changes, opts) => opts.onSuccess());
    await render(<OnboardingScreen />);
    await fireEvent.changeText(screen.getByLabelText("Your name"), "  Asha   Rao ");
    await fireEvent.press(screen.getByRole("radio", { name: "Both" }));
    await fireEvent.press(screen.getByRole("button", { name: "Open the category list" }));
    await fireEvent.press(screen.getByRole("button", { name: "Delivery" }));
    expect(screen.getByRole("button", { name: "Remove Delivery" })).toBeOnTheScreen();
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
    expect(mockReplace).toHaveBeenCalledWith("/why-id?first=1");
  });

  it("back only for a photo: keeps their role, skills and side (29 Dec 2026)", async () => {
    mockRoles = ["client", "freelancer"];
    mockSkills = ["tuition"];
    mockKyc = "verified";
    mockMutate.mockImplementation((_changes, opts) => opts.onSuccess());
    await render(<OnboardingScreen />);
    expect(screen.getByText("Add your profile photo")).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText("Your name"), "Asha Rao");
    await fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    expect(mockMutate).toHaveBeenCalledWith(
      expect.objectContaining({ roles: ["freelancer", "client"], skills: ["tuition"] }),
      expect.any(Object),
    );
    expect(mockSetMode).not.toHaveBeenCalled();
  });

  it("back only for a photo as a client: stays a client", async () => {
    mockRoles = ["client"];
    await render(<OnboardingScreen />);
    await fireEvent.changeText(screen.getByLabelText("Your name"), "Asha Rao");
    await fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    expect(mockMutate).toHaveBeenCalledWith(expect.objectContaining({ roles: ["client"], skills: undefined }), expect.any(Object));
  });

  it("skips the ID check when it was already sent", async () => {
    mockKyc = "in_review";
    mockMutate.mockImplementation((_changes, opts) => opts.onSuccess());
    await render(<OnboardingScreen />);
    await fireEvent.changeText(screen.getByLabelText("Your name"), "Asha Rao");
    await fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    expect(mockReplace).toHaveBeenCalledWith("/allow-notifications");
  });

  it("takes an optional address from anywhere in India, and checks the PIN code", async () => {
    await render(<OnboardingScreen />);
    await fireEvent.changeText(screen.getByLabelText("Your name"), "Asha Rao");
    await fireEvent.changeText(screen.getByLabelText("City or village"), "Leh");
    await fireEvent.changeText(screen.getByLabelText("PIN code"), "1941");
    await fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByText(/has 6 digits/)).toBeOnTheScreen();
    expect(mockMutate).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByLabelText("PIN code"), "194101");
    await fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    expect(mockMutate).toHaveBeenCalledWith(
      expect.objectContaining({ address: { line: "", city: "Leh", state: "", pincode: "194101" } }),
      expect.any(Object),
    );
  });

  it("needs a profile photo before continuing", async () => {
    mockAvatarUrl = null;
    await render(<OnboardingScreen />);
    await fireEvent.changeText(screen.getByLabelText("Your name"), "Asha Rao");
    await fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getAllByText("Add a profile photo to continue.").length).toBeGreaterThan(0);
    expect(mockMutate).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "Take photo" }));
    await waitFor(() => expect(mockSetAvatar).toHaveBeenCalledWith("file:///me.jpg", expect.any(Object)));
  });

  it("hides skills for someone who only needs help", async () => {
    await render(<OnboardingScreen />);
    await fireEvent.press(screen.getByRole("radio", { name: "Need help" }));
    expect(screen.queryByRole("button", { name: "Open the category list" })).toBeNull();
  });

  it("U4: intents are cards with what they mean; languages are offered", async () => {
    mockCity = null;
    await render(<OnboardingScreen />);
    expect(screen.getByRole("radio", { name: "Find work" })).toBeChecked();
    expect(screen.getByText("Post a gig and pick a verified person")).toBeOnTheScreen();
    for (const name of ["English", "हिन्दी", "ಕನ್ನಡ", "తెలుగు"]) {
      expect(screen.getByRole("button", { name })).toBeOnTheScreen();
    }
  });
});
