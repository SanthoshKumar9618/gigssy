import * as ImagePicker from "expo-image-picker";
import { Alert, Linking } from "react-native";
import { pickPhoto } from "../src/media/upload";

jest.mock("../src/api/instance", () => ({ api: {} }));
jest.mock("expo-image-manipulator", () => ({ SaveFormat: { JPEG: "jpeg" } }));
jest.mock("expo-image-picker", () => ({
  CameraType: { front: "front", back: "back" },
  requestCameraPermissionsAsync: jest.fn(),
  requestMediaLibraryPermissionsAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
}));

const picker = jest.mocked(ImagePicker);
const picked = { canceled: false, assets: [{ uri: "file:///a.jpg" }] } as never;
let alert: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
});

describe("pickPhoto", () => {
  it("gallery: opens the phone's picker without asking for storage (blocked in our build, so always refused)", async () => {
    picker.launchImageLibraryAsync.mockResolvedValue(picked);
    await expect(pickPhoto("library")).resolves.toBe("file:///a.jpg");
    expect(picker.requestMediaLibraryPermissionsAsync).not.toHaveBeenCalled();
  });

  it("camera refused for good: explains and opens the phone's settings", async () => {
    const settings = jest.spyOn(Linking, "openSettings").mockResolvedValue(undefined);
    picker.requestCameraPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: false } as never);
    await expect(pickPhoto("camera")).resolves.toBeNull();
    expect(alert.mock.calls[0][0]).toBe("Camera is off for Gigssy");
    alert.mock.calls[0][2].find((b: { text: string }) => b.text === "Open settings").onPress();
    expect(settings).toHaveBeenCalled();
  });

  it("camera refused just now: no lecture, the next tap asks again", async () => {
    picker.requestCameraPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true } as never);
    await expect(pickPhoto("camera")).resolves.toBeNull();
    expect(alert).not.toHaveBeenCalled();
    expect(picker.launchCameraAsync).not.toHaveBeenCalled();
  });

  it("a phone without a camera app gets a message, not a dead button", async () => {
    picker.requestCameraPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true } as never);
    picker.launchCameraAsync.mockRejectedValue(new Error("no activity"));
    await expect(pickPhoto("camera")).resolves.toBeNull();
    expect(alert).toHaveBeenCalledTimes(1);
  });
});
