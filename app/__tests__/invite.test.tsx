import React from "react";
import { Share } from "react-native";
import { fireEvent, render, screen } from "@testing-library/react-native";
import InviteScreen from "../app/invite";
import { ApiError } from "../src/api/errors";
import { codeProblem, displayCode, shareMessage, tidyCode } from "../src/lib/referral";

const mockPost = jest.fn();
const mockSetQueryData = jest.fn();
let mockReferral: Record<string, unknown>;

jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("../src/api/instance", () => ({ api: { post: (...a: unknown[]) => mockPost(...a) } }));
jest.mock("../src/api/queries", () => ({
  queryKeys: { referral: ["me", "referral"] },
  useReferral: () => mockReferral,
}));
jest.mock("@tanstack/react-query", () => {
  const actual = jest.requireActual("@tanstack/react-query");
  return { ...actual, useQueryClient: () => ({ setQueryData: mockSetQueryData }) };
});

function wrap(ui: React.ReactElement) {
  const { QueryClient, QueryClientProvider } = jest.requireActual("@tanstack/react-query");
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  return <QueryClientProvider client={client}>{ui}</QueryClientProvider>;
}

const data = (over: Record<string, unknown> = {}) => ({
  code: "ABCD2345",
  invited: 3,
  qualified: 1,
  reward_days: 30,
  plan_days_earned: 30,
  referred_by_code: null,
  can_enter_code: true,
  enter_code_until: "2026-12-17T04:30:00Z",
  ...over,
});

beforeEach(() => {
  mockPost.mockReset();
  mockSetQueryData.mockReset();
  mockReferral = { isPending: false, isError: false, data: data() };
});

describe("referral helpers", () => {
  it("tidies what people type and shows the code in two groups", () => {
    expect(tidyCode(" abcd-23 45 ")).toBe("ABCD2345");
    expect(displayCode("ABCD2345")).toBe("ABCD 2345");
    expect(codeProblem("abcd 2345")).toBeNull();
    expect(codeProblem("ABC")).toBe("A code has 8 letters and numbers.");
    expect(shareMessage("ABCD2345", 30)).toMatch(/ABCD 2345.*when your ID is approved, we both get 30 free days/);
  });
});

describe("Invite screen", () => {
  it("shows my code, the days earned and counts, and shares the code", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction" } as never);
    await render(wrap(<InviteScreen />));
    expect(screen.getByText("ABCD 2345")).toBeTruthy();
    expect(screen.getByLabelText("3 joined")).toBeTruthy();
    expect(screen.getByLabelText("1 ID approved")).toBeTruthy();
    expect(screen.getByLabelText("30 free plan days")).toBeTruthy();
    expect(screen.getByText(/Already added to your plan\. It counts for up to 12 friends a year\./)).toBeTruthy();
    await fireEvent.press(screen.getByText("Share my code"));
    expect(share).toHaveBeenCalledWith({ message: expect.stringContaining("ABCD 2345") });
  });

  it("says what the first reward will be when there is none yet", async () => {
    mockReferral = { isPending: false, isError: false, data: data({ qualified: 0, plan_days_earned: 0 }) };
    await render(wrap(<InviteScreen />));
    expect(screen.getByText(/^None yet\. You get 30 days each time a friend's ID is approved\./)).toBeTruthy();
  });

  it("checks the code length before sending, then sends the tidied code", async () => {
    mockPost.mockResolvedValue(data({ can_enter_code: false, referred_by_code: "WXYZ6789" }));
    await render(wrap(<InviteScreen />));
    await fireEvent.press(screen.getByText("Use this code"));
    expect(screen.getByText("A code has 8 letters and numbers.")).toBeTruthy();
    expect(mockPost).not.toHaveBeenCalled();

    await fireEvent.changeText(screen.getByLabelText("Friend's code"), "wxyz-6789");
    await fireEvent.press(screen.getByText("Use this code"));
    expect(mockPost).toHaveBeenCalledWith("/v1/me/referral", { body: { code: "WXYZ6789" } });
  });

  it("explains a refused code in plain words", async () => {
    mockPost.mockRejectedValue(new ApiError(409, "REFERRAL_OWN_CODE", "own"));
    await render(wrap(<InviteScreen />));
    await fireEvent.changeText(screen.getByLabelText("Friend's code"), "ABCD2345");
    await fireEvent.press(screen.getByText("Use this code"));
    expect(await screen.findByText("That's your own code. Share it with friends instead.")).toBeTruthy();
  });

  it("hides the code box once it can't be used and says which code was used", async () => {
    mockReferral = {
      isPending: false,
      isError: false,
      data: data({ can_enter_code: false, referred_by_code: "WXYZ6789", plan_days_earned: 0 }),
    };
    await render(wrap(<InviteScreen />));
    expect(screen.queryByText("Got a friend's code?")).toBeNull();
    expect(screen.getByText(/You joined with code WXYZ 6789/)).toBeTruthy();
    expect(screen.getByText(/None yet/)).toBeTruthy();
  });
});
