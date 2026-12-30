import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as WebBrowser from "expo-web-browser";
import KycScreen from "../app/(auth)/kyc";
import { ApiError } from "../src/api/errors";
import { api } from "../src/api/instance";
import { pickPhoto, uploadPhoto } from "../src/media/upload";

/** K2: "Verify with DigiLocker" and the result screens, all driven by GET /v1/kyc/status. */

let mockStatus: Record<string, unknown> = { status: "none" };
const mockRefetch = jest.fn(() => Promise.resolve());
const mockReplace = jest.fn();

jest.mock("expo-router", () => ({
  useRouter: () => ({ replace: mockReplace, canGoBack: () => true }),
  useLocalSearchParams: () => ({}),
}));
jest.mock("expo-linking", () => ({ createURL: (path: string) => `gigssy://${path}` }));
jest.mock("expo-web-browser", () => ({ openAuthSessionAsync: jest.fn() }));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("../src/api/queries", () => ({
  queryKeys: { kyc: ["kyc"], me: ["me"] },
  useKycStatus: () => ({
    isPending: false,
    isError: false,
    isFetching: false,
    data: mockStatus,
    refetch: mockRefetch,
  }),
}));
jest.mock("../src/api/instance", () => ({ api: { post: jest.fn() } }));
jest.mock("../src/media/upload", () => ({
  pickPhoto: jest.fn(),
  uploadPhoto: jest.fn(),
  UploadFailed: class extends Error {},
}));

const post = api.post as jest.Mock;
const openAuth = WebBrowser.openAuthSessionAsync as jest.Mock;

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  return render(
    <QueryClientProvider client={client}>
      <KycScreen />
    </QueryClientProvider>
  );
}

/** Start fails at /v1/kyc/hosted/start with this error (the consent call works). */
function startFailsWith(err: ApiError) {
  post.mockImplementation((path: string) =>
    path === "/v1/kyc/hosted/start" ? Promise.reject(err) : Promise.resolve({})
  );
}

async function takeSelfie() {
  await fireEvent.press(screen.getByRole("button", { name: "Take photo: Selfie" }));
  await screen.findByText("Retake");
}

async function agreeAndStart(name = "Verify with DigiLocker") {
  await fireEvent.press(screen.getByRole("checkbox"));
  await takeSelfie();
  await fireEvent.press(screen.getByRole("button", { name }));
}

beforeEach(() => {
  jest.clearAllMocks();
  (pickPhoto as jest.Mock).mockResolvedValue("file://selfie.jpg");
  (uploadPhoto as jest.Mock).mockResolvedValue("selfie-1");
  mockStatus = { status: "none" };
});

describe("the choice (status none)", () => {
  it("recommends DigiLocker and keeps it off until the consent is ticked and a selfie is taken", async () => {
    await renderScreen();
    expect(screen.getByText("Recommended")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Verify with DigiLocker" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Use ID photos instead" })).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("checkbox"));
    expect(screen.getByRole("button", { name: "Verify with DigiLocker" })).toBeDisabled();
    expect(screen.getByText("Add a selfie.")).toBeOnTheScreen();
    await takeSelfie();
    expect(pickPhoto).toHaveBeenCalledWith("camera", true); // front camera, never the gallery
    expect(screen.queryByText("From gallery")).toBeNull();
    expect(screen.getByRole("button", { name: "Verify with DigiLocker" })).toBeEnabled();
  });

  it("records the consent, starts, and opens verify_url returning to gigssy://kyc/done", async () => {
    post.mockImplementation((path: string) =>
      Promise.resolve(
        path === "/v1/kyc/hosted/start"
          ? { submission_id: "s1", status: "pending", provider: "mock", verify_url: "http://api/kyc/mock-provider/r1" }
          : {}
      )
    );
    openAuth.mockResolvedValue({ type: "success", url: "gigssy://kyc/done" });
    await renderScreen();
    await agreeAndStart();
    expect(post.mock.calls.map((c) => c[0])).toEqual(["/v1/me/consents", "/v1/kyc/hosted/start"]);
    expect(post.mock.calls[0][1]).toEqual({ body: { purpose: "kyc_processing", version: "2026-12c" } });
    expect(uploadPhoto).toHaveBeenCalledWith("file://selfie.jpg", "kyc_selfie");
    expect(post.mock.calls[1][1]).toEqual({ body: { selfie_media_id: "selfie-1" } });
    expect(openAuth).toHaveBeenCalledWith("http://api/kyc/mock-provider/r1", "gigssy://kyc/done");
  });

  it("goes to the photo form on 'Use ID photos instead' and back", async () => {
    await renderScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Use ID photos instead" }));
    expect(screen.getByRole("button", { name: "Submit for verification" })).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Verify with DigiLocker instead" }));
    expect(screen.getByRole("button", { name: "Verify with DigiLocker" })).toBeOnTheScreen();
  });
});

describe("a check that ended with nothing checked (29 Dec 2026)", () => {
  it.each([
    ["cancelled", /said no on DigiLocker's page/],
    ["expired", /ran out of time/],
    ["abandoned", /not finished within a day/],
  ])("%s: says so and offers both ways again", async (ended_reason, words) => {
    mockStatus = { status: "none", ended_reason };
    await renderScreen();
    expect(screen.getByText(words)).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Verify with DigiLocker" })).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Use ID photos instead" })).toBeOnTheScreen();
  });

  it("keeps the last refusal too, also after photos", async () => {
    mockStatus = { status: "rejected", method: "manual", reject_reason: "blurry", ended_reason: "expired" };
    await renderScreen();
    expect(screen.getByText(/blurry or too dark/)).toBeOnTheScreen();
    expect(screen.getByText(/ran out of time/)).toBeOnTheScreen();
  });

  it("says nothing for a reason this version doesn't know", async () => {
    mockStatus = { status: "none", ended_reason: "something_new" };
    await renderScreen();
    expect(screen.queryByText("Not finished")).toBeNull();
  });
});

describe("start errors", () => {
  it("VERIFICATION_UNAVAILABLE (503) offers photo KYC", async () => {
    startFailsWith(new ApiError(503, "VERIFICATION_UNAVAILABLE"));
    await renderScreen();
    await agreeAndStart();
    expect(await screen.findByText(/isn't available right now/)).toBeOnTheScreen();
    expect(openAuth).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "Use ID photos instead" }));
    expect(screen.getByRole("button", { name: "Submit for verification" })).toBeOnTheScreen();
  });

  it("KYC_ALREADY_VERIFIED says so", async () => {
    startFailsWith(new ApiError(409, "KYC_ALREADY_VERIFIED"));
    await renderScreen();
    await agreeAndStart();
    expect(await screen.findByText("You're already verified.")).toBeOnTheScreen();
  });

  it("KYC_CONSENT_REQUIRED asks for the tick", async () => {
    startFailsWith(new ApiError(422, "KYC_CONSENT_REQUIRED"));
    await renderScreen();
    await agreeAndStart();
    expect(await screen.findByText(/Tick the box to agree to the ID check/)).toBeOnTheScreen();
  });

  it("409 while a review is open says the team has it", async () => {
    startFailsWith(new ApiError(409, "CONFLICT", "kyc already in review"));
    await renderScreen();
    await agreeAndStart();
    expect(await screen.findByText(/already with our team/)).toBeOnTheScreen();
  });
});

describe("result screens", () => {
  it("pending: 'Finishing verification…', asks again with backoff, and Check again", async () => {
    jest.useFakeTimers();
    try {
      mockStatus = { status: "pending", method: "hosted" };
      await renderScreen();
      expect(screen.getByText("Finishing verification…")).toBeOnTheScreen();
      expect(mockRefetch).not.toHaveBeenCalled();
      await act(async () => {
        jest.advanceTimersByTime(2_000);
      });
      expect(mockRefetch).toHaveBeenCalledTimes(1);
      await act(async () => {
        jest.advanceTimersByTime(2_000); // the second wait is 3 s: not yet
      });
      expect(mockRefetch).toHaveBeenCalledTimes(1);
      await act(async () => {
        jest.advanceTimersByTime(1_000);
      });
      expect(mockRefetch).toHaveBeenCalledTimes(2);
      await fireEvent.press(screen.getByRole("button", { name: "Check again" }));
      expect(mockRefetch).toHaveBeenCalledTimes(3);
      expect(screen.getByRole("button", { name: "Open the verification page again" })).toBeOnTheScreen();
    } finally {
      jest.useRealTimers();
    }
  });

  it("pending after an app restart: opening again asks for a new selfie; photos stay possible", async () => {
    mockStatus = { status: "pending", method: "hosted" };
    await renderScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Open the verification page again" }));
    expect(post).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Take photo: Selfie" })).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button", { name: "Use ID photos instead" }));
    expect(screen.getByRole("button", { name: "Submit for verification" })).toBeOnTheScreen();
  });

  it("approved by the hosted check: verified with DigiLocker", async () => {
    mockStatus = { status: "approved", method: "hosted", decided_by: "auto", decided_at: null };
    await renderScreen();
    expect(screen.getByText("Verified")).toBeOnTheScreen();
    expect(screen.getByText("Verified with DigiLocker.")).toBeOnTheScreen(); // no selfie claim
  });

  it("in_review after the hosted check: needs a look from the team", async () => {
    mockStatus = { status: "in_review", method: "hosted", submitted_at: null };
    await renderScreen();
    expect(screen.getByText("In review")).toBeOnTheScreen();
    expect(screen.getByText(/needs a quick look from our team/)).toBeOnTheScreen();
  });

  it.each([
    ["liveness_failed", /selfie check didn't pass/],
    ["document_not_verified", /document from DigiLocker couldn't be verified/],
    ["mismatch_face", /selfie didn't clearly match/],
    ["under_age", /under 18/],
  ])("rejected (%s): Retry required, the reason, and Try again starts again", async (code, text) => {
    mockStatus = { status: "rejected", method: "hosted", reject_reason: code, decided_at: null };
    startFailsWith(new ApiError(503, "VERIFICATION_UNAVAILABLE"));
    await renderScreen();
    expect(screen.getByText("Retry required")).toBeOnTheScreen();
    expect(screen.getByText(text)).toBeOnTheScreen();
    await agreeAndStart("Try again");
    expect(post).toHaveBeenCalledWith("/v1/kyc/hosted/start", { body: { selfie_media_id: "selfie-1" } });
  });

  it("a photo rejection still opens the photo form", async () => {
    mockStatus = { status: "rejected", method: "manual", reject_reason: "blurry", decided_at: null };
    await renderScreen();
    expect(screen.getByText("Not accepted")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Submit again" })).toBeOnTheScreen();
  });
});
