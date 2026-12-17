import * as ImageManipulator from "expo-image-manipulator";
import { uploadPhoto, UploadFailed } from "../src/media/upload";

const mockPost = jest.fn();
jest.mock("../src/api/instance", () => ({ api: { post: (...a: unknown[]) => mockPost(...a) } }));
jest.mock("../src/config/env", () => ({ apiUrl: (u: string) => `http://192.168.1.5:8080${u}` }));
jest.mock("expo-image-picker", () => ({}));
jest.mock("expo-image-manipulator", () => ({
  manipulateAsync: jest.fn(),
  SaveFormat: { JPEG: "jpeg" },
}));

const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x80];
const resized = (bytes: number[]) =>
  jest.mocked(ImageManipulator.manipulateAsync).mockResolvedValueOnce({
    uri: "file:///cache/%2540anonymous%252Fgigssy/a.jpg",
    width: 512,
    height: 512,
    base64: btoa(String.fromCharCode(...bytes)),
  });
const mockFetch = jest.fn();
const realFetch = globalThis.fetch;

beforeEach(() => {
  jest.clearAllMocks();
  globalThis.fetch = mockFetch as unknown as typeof fetch;
  mockPost.mockResolvedValue({ media_id: "m1", upload_url: "/v1/dev-storage/x" });
  mockFetch.mockResolvedValue({ ok: true, status: 204 });
});
afterAll(() => {
  globalThis.fetch = realFetch;
});

describe("uploadPhoto", () => {
  it("sends the JPEG's own bytes and declares exactly that size", async () => {
    resized(JPEG);
    await expect(uploadPhoto("file:///me.jpg", "avatar", 512)).resolves.toBe("m1");
    expect(mockPost).toHaveBeenNthCalledWith(1, "/v1/media/upload-url", {
      body: { purpose: "avatar", content_type: "image/jpeg", size_bytes: JPEG.length },
    });
    // Only the PUT: the local file is never read with fetch (see photoBytes).
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe("http://192.168.1.5:8080/v1/dev-storage/x");
    expect(Array.from(init.body as Uint8Array)).toEqual(JPEG);
    expect(mockPost).toHaveBeenLastCalledWith("/v1/media/{media_id}/complete", { path: { media_id: "m1" } });
  });

  it("uploads nothing when the resizer gave no JPEG", async () => {
    resized([...Buffer.from("File not found")]);
    await expect(uploadPhoto("file:///me.jpg", "avatar")).rejects.toBeInstanceOf(UploadFailed);
    expect(mockPost).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
