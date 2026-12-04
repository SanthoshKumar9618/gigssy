import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Avatar, initials } from "../src/ui";
import EditProfileScreen from "../app/edit-profile";

const mockSetAvatar = jest.fn();
const mockRemoveAvatar = jest.fn();
const mockPickPhoto = jest.fn();
let mockAvatarUrl: string | null = null;

jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn() }),
}));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return {
    SafeAreaView: View,
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  };
});
jest.mock("../src/config/env", () => ({
  apiUrl: (u: string) => (u.startsWith("/") ? `http://192.168.1.5:8080${u}` : u),
}));
jest.mock("../src/media/upload", () => ({
  pickPhoto: (...args: unknown[]) => mockPickPhoto(...args),
  UploadFailed: class extends Error {},
}));
jest.mock("../src/api/queries", () => ({
  useMe: () => ({
    isPending: false,
    isError: false,
    data: {
      display_name: "Asha Rao",
      home_city_code: "BLR",
      skills: [],
      roles: [],
      avatar_url: mockAvatarUrl,
    },
  }),
  useMeta: () => ({
    isPending: false,
    isError: false,
    data: {
      cities: [{ code: "BLR", name: "Bengaluru", is_live: true }],
      categories: [],
    },
  }),
}));
jest.mock("../src/api/profile", () => ({
  useSaveProfile: () => ({ mutate: jest.fn(), isPending: false }),
  useSetAvatar: () => ({ mutate: mockSetAvatar, isPending: false }),
  useRemoveAvatar: () => ({ mutate: mockRemoveAvatar, isPending: false }),
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockAvatarUrl = null;
});

describe("initials", () => {
  it.each([
    ["Asha Rao", "AR"],
    ["  asha   kumari rao ", "AR"],
    ["asha", "A"],
    ["   ", ""],
  ])("%j -> %j", (name, expected) => {
    expect(initials(name)).toBe(expected);
  });
});

describe("Avatar", () => {
  it("shows initials when there is no photo", async () => {
    await render(<Avatar name="Asha Rao" />);
    expect(screen.getByLabelText("Asha Rao, no profile photo")).toBeOnTheScreen();
    expect(screen.getByText("AR")).toBeOnTheScreen();
  });

  it("loads a relative dev-storage link from the API host, and falls back on error", async () => {
    await render(<Avatar name="Asha Rao" url="/v1/dev-storage/avatars/a?exp=1&sig=s" />);
    expect(screen.getByLabelText("Asha Rao's profile photo")).toBeOnTheScreen();
    const image = screen.getByTestId("avatar-photo");
    expect(image.props.source).toEqual({
      uri: "http://192.168.1.5:8080/v1/dev-storage/avatars/a?exp=1&sig=s",
    });
    await fireEvent(image, "error");
    expect(screen.getByText("AR")).toBeOnTheScreen();
  });
});

describe("Edit profile photo", () => {
  it("uploads a picked photo cropped square and offers no Remove without a photo", async () => {
    mockPickPhoto.mockResolvedValue("file:///photo.jpg");
    await render(<EditProfileScreen />);
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Choose photo" }));
    await waitFor(() => expect(mockSetAvatar).toHaveBeenCalled());
    expect(mockPickPhoto).toHaveBeenCalledWith("library", false, true);
    expect(mockSetAvatar.mock.calls[0][0]).toBe("file:///photo.jpg");
  });

  it("does nothing when the person cancels the picker", async () => {
    mockPickPhoto.mockResolvedValue(null);
    await render(<EditProfileScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Take photo" }));
    await waitFor(() => expect(mockPickPhoto).toHaveBeenCalledWith("camera", true, true));
    expect(mockSetAvatar).not.toHaveBeenCalled();
  });

  it("removes an existing photo and shows the error if that fails", async () => {
    mockAvatarUrl = "https://storage.googleapis.com/avatars/x";
    mockRemoveAvatar.mockImplementation((_: unknown, opts: { onError: (e: unknown) => void }) =>
      opts.onError(new Error("offline")),
    );
    await render(<EditProfileScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Remove" }));
    expect(mockRemoveAvatar).toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/Something went wrong/);
  });
});
