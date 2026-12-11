import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import PoliceCheckScreen from "../app/police-check";
import { ApiError } from "../src/api/errors";
import { daysUntil, effectivePoliceStatus, istToday, policeView } from "../src/lib/policeCheck";

const mockPost = jest.fn();
const mockPick = jest.fn();
const mockUpload = jest.fn();
const mockInvalidate = jest.fn();
let mockCheck: Record<string, unknown>;

jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("@tanstack/react-query", () => {
  const actual = jest.requireActual("@tanstack/react-query");
  return { ...actual, useQueryClient: () => ({ invalidateQueries: mockInvalidate }) };
});
jest.mock("../src/api/instance", () => ({ api: { post: (...a: unknown[]) => mockPost(...a) } }));
jest.mock("../src/media/upload", () => ({
  pickPhoto: (...a: unknown[]) => mockPick(...a),
  uploadPhoto: (...a: unknown[]) => mockUpload(...a),
}));
jest.mock("../src/api/queries", () => ({
  queryKeys: { policeCheck: ["me", "police-check"], me: ["me"] },
  usePoliceCheck: () => ({ isPending: false, isError: false, data: mockCheck }),
}));

function withClient(ui: React.ReactElement) {
  const { QueryClient, QueryClientProvider } = jest.requireActual("@tanstack/react-query");
  // gcTime Infinity: no clean-up timer left running, so Jest can exit.
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: Infinity } } });
  return <QueryClientProvider client={client}>{ui}</QueryClientProvider>;
}

beforeEach(() => {
  [mockPost, mockPick, mockUpload, mockInvalidate].forEach((m) => m.mockReset());
  mockCheck = { check_id: null, status: "none" };
});

describe("police verification rules", () => {
  it("counts calendar days and uses India's date", () => {
    expect(daysUntil("2027-01-05", "2026-12-06")).toBe(30);
    expect(istToday(new Date("2026-12-06T19:00:00Z"))).toBe("2026-12-07"); // 00:30 IST next day
  });

  it("lets you upload only when nothing is in review, and warns 30 days before expiry", () => {
    expect(policeView({ check_id: null, status: "none" }, "2026-12-06").canUpload).toBe(true);
    expect(policeView({ check_id: "p", status: "in_review" }, "2026-12-06").canUpload).toBe(false);
    const fine = policeView({ check_id: "p", status: "cleared", valid_until: "2027-06-30" }, "2026-12-06");
    expect(fine.canUpload).toBe(false);
    expect(fine.title).toMatch(/Verified until 30 Jun 2027/);
    const soon = policeView({ check_id: "p", status: "cleared", valid_until: "2027-01-01" }, "2026-12-06");
    expect(soon.canUpload).toBe(true);
    expect(soon.message).toMatch(/expires in 26 days/);
    expect(policeView({ check_id: "p", status: "rejected" }, "2026-12-06").canUpload).toBe(true);
  });

  it("treats an open request as in review even before the badge changes", () => {
    expect(effectivePoliceStatus("none", { check_id: "p", status: "requested" })).toBe("in_review");
    expect(effectivePoliceStatus("expired", { check_id: "p", status: "expired" })).toBe("expired");
    expect(effectivePoliceStatus("cleared", undefined)).toBe("cleared");
  });
});

describe("Police verification screen", () => {
  it("uploads the certificate photo, then asks for review", async () => {
    mockPick.mockResolvedValue("file:///cert.jpg");
    mockUpload.mockResolvedValue("media-9");
    mockPost.mockResolvedValue({ check_id: "p1", status: "requested" });
    await render(withClient(<PoliceCheckScreen />));
    expect(screen.getByText("Get police verified")).toBeTruthy();
    expect(screen.getByText("Send for review")).toBeTruthy();
    // U6: the advice as three tips.
    expect(screen.getByText("Lay it flat in good light")).toBeTruthy();
    expect(screen.getByText("Only Gigssy's safety team can see it")).toBeTruthy();
    await fireEvent.press(screen.getByText("Take photo"));
    await waitFor(() => expect(screen.getByLabelText("Your certificate photo")).toBeTruthy());
    await fireEvent.press(screen.getByText("Send for review"));
    await waitFor(() =>
      expect(mockPost).toHaveBeenCalledWith("/v1/police-checks", { body: { certificate_media_id: "media-9" } }),
    );
    expect(mockUpload).toHaveBeenCalledWith("file:///cert.jpg", "police_certificate", 2000);
    expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ["me"] });
  });

  it("explains a request that is already open", async () => {
    mockPick.mockResolvedValue("file:///cert.jpg");
    mockUpload.mockResolvedValue("media-9");
    mockPost.mockRejectedValue(new ApiError(409, "CONFLICT", "police check already open"));
    await render(withClient(<PoliceCheckScreen />));
    await fireEvent.press(screen.getByText("From gallery"));
    await waitFor(() => expect(screen.getByLabelText("Your certificate photo")).toBeTruthy());
    await fireEvent.press(screen.getByText("Send for review"));
    await waitFor(() => expect(screen.getByText(/already have a certificate in review/)).toBeTruthy());
  });

  it("shows in-review with no upload", async () => {
    mockCheck = { check_id: "p1", status: "in_review" };
    await render(withClient(<PoliceCheckScreen />));
    expect(screen.getByText("We're checking your certificate")).toBeTruthy();
    expect(screen.queryByText("Send for review")).toBeNull();
  });
});
