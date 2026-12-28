import React from "react";
import { Alert } from "react-native";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import PanoViewerScreen from "../app/pano/[jobId]";
import { ApiError } from "../src/api/errors";
import { LocationBlock } from "../src/components/LocationBlock";
import { PanoManager } from "../src/components/PanoManager";

const mockPut = jest.fn();
const mockDelete = jest.fn();
const mockPick = jest.fn();
const mockUpload = jest.fn();
const mockInvalidate = jest.fn();
let mockPano: Record<string, unknown>;

jest.mock("expo-router", () => ({ useLocalSearchParams: () => ({ jobId: "job-1" }) }));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("@tanstack/react-query", () => {
  const actual = jest.requireActual("@tanstack/react-query");
  return { ...actual, useQueryClient: () => ({ invalidateQueries: mockInvalidate }) };
});
jest.mock("../src/api/instance", () => ({
  api: { put: (...a: unknown[]) => mockPut(...a), delete: (...a: unknown[]) => mockDelete(...a) },
}));
jest.mock("../src/media/upload", () => ({
  pickPhoto: (...a: unknown[]) => mockPick(...a),
  uploadPhoto: (...a: unknown[]) => mockUpload(...a),
}));
jest.mock("../src/api/queries", () => ({
  queryKeys: { job: (id: string) => ["job", id], pano: (id: string) => ["job", id, "pano"] },
  usePano: () => mockPano,
}));

function withClient(ui: React.ReactElement) {
  const { QueryClient, QueryClientProvider } = jest.requireActual("@tanstack/react-query");
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  return <QueryClientProvider client={client}>{ui}</QueryClientProvider>;
}

beforeEach(() => {
  [mockPut, mockDelete, mockPick, mockUpload, mockInvalidate].forEach((m) => m.mockReset());
});

describe("LocationBlock", () => {
  it("offers the 360° view only after unlock and only when a photo exists", async () => {
    const open = jest.fn();
    const { rerender } = await render(
      <LocationBlock unlocked={false} areaLabel="Indiranagar" hasPano onOpenPano={open} />,
    );
    expect(screen.queryByText("360° entrance view")).toBeNull();
    expect(screen.getByText(/360° entrance photo appear after you unlock/)).toBeTruthy();

    await rerender(<LocationBlock unlocked areaLabel="Indiranagar" exactAddress="12, 100 Feet Road" hasPano onOpenPano={open} />);
    await fireEvent.press(screen.getByText("360° entrance view"));
    expect(open).toHaveBeenCalled();

    await rerender(<LocationBlock unlocked areaLabel="Indiranagar" exactAddress="12, 100 Feet Road" hasPano={false} onOpenPano={open} />);
    expect(screen.queryByText("360° entrance view")).toBeNull();
  });
});

describe("PanoManager", () => {
  it("picks, uploads as job_360 and attaches the photo to the gig", async () => {
    mockPick.mockResolvedValue("file://pano.jpg");
    mockUpload.mockResolvedValue("media-1");
    mockPut.mockResolvedValue(undefined);
    await render(withClient(<PanoManager jobId="job-1" hasPano={false} onView={jest.fn()} />));
    await fireEvent.press(screen.getByText("Add 360° photo"));
    await waitFor(() =>
      expect(mockPut).toHaveBeenCalledWith("/v1/jobs/{job_id}/pano", { path: { job_id: "job-1" }, body: { media_id: "media-1" } }),
    );
    expect(mockUpload).toHaveBeenCalledWith("file://pano.jpg", "job_360", 4096);
    expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ["job", "job-1"] });
  });

  it("does nothing when the person backs out of the picker", async () => {
    mockPick.mockResolvedValue(null);
    await render(withClient(<PanoManager jobId="job-1" hasPano={false} onView={jest.fn()} />));
    await fireEvent.press(screen.getByText("Add 360° photo"));
    await waitFor(() => expect(mockPick).toHaveBeenCalled());
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockPut).not.toHaveBeenCalled();
  });

  it("asks before removing an existing photo", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation((_t, _m, b) => b?.find((x) => x.text === "Remove")?.onPress?.());
    mockDelete.mockResolvedValue(undefined);
    await render(withClient(<PanoManager jobId="job-1" hasPano onView={jest.fn()} />));
    expect(screen.getByText("Replace photo")).toBeTruthy();
    await fireEvent.press(screen.getByText("Remove"));
    await waitFor(() => expect(mockDelete).toHaveBeenCalledWith("/v1/jobs/{job_id}/pano", { path: { job_id: "job-1" } }));
    alert.mockRestore();
  });

  it("shows the real upload error", async () => {
    mockPick.mockResolvedValue("file://pano.jpg");
    mockUpload.mockRejectedValue(new ApiError(413, "FILE_TOO_LARGE", "File too large"));
    await render(withClient(<PanoManager jobId="job-1" hasPano={false} onView={jest.fn()} />));
    await fireEvent.press(screen.getByText("Add 360° photo"));
    expect(await screen.findByText(/too large/i)).toBeTruthy();
  });
});

describe("Pano viewer", () => {
  it("explains a locked photo instead of a raw error", async () => {
    mockPano = { isPending: false, isError: true, isFetching: false, error: new ApiError(403, "PANO_LOCKED"), refetch: jest.fn() };
    await render(<PanoViewerScreen />);
    expect(screen.getByText("This photo opens after you unlock the client's contact.")).toBeTruthy();
  });

  it("shows the signed photo with a hint to drag", async () => {
    mockPano = { isPending: false, isError: false, data: { url: "https://storage/pano.jpg", expires_in_seconds: 300 } };
    await render(<PanoViewerScreen />);
    expect(screen.getByText("Drag sideways to look around the entrance.")).toBeTruthy();
    expect(screen.getByLabelText("360 degree entrance photo")).toBeTruthy();
  });

  it("keeps the photo on screen when one background refresh fails", async () => {
    mockPano = { isPending: false, isError: true, error: new ApiError(0, "NETWORK_ERROR"), data: { url: "https://storage/pano.jpg" } };
    await render(<PanoViewerScreen />);
    expect(screen.getByLabelText("360 degree entrance photo")).toBeTruthy();
  });

  it("after an expired link, one 'Try again' waits for the new link and shows the photo", async () => {
    let arrived: () => void = () => undefined;
    const refetch = jest.fn(() => new Promise<void>((r) => (arrived = r)));
    mockPano = { isPending: false, isError: false, isFetching: false, data: { url: "https://storage/old.jpg" }, refetch };
    await render(<PanoViewerScreen />);
    await fireEvent(screen.getByLabelText("360 degree entrance photo"), "error");
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(screen.queryByLabelText("360 degree entrance photo")).toBeNull(); // not the old link again
    mockPano = { ...mockPano, data: { url: "https://storage/new.jpg" } };
    arrived();
    await waitFor(() => expect(screen.getByLabelText("360 degree entrance photo").props.source.uri).toMatch(/new\.jpg/));
  });
});
