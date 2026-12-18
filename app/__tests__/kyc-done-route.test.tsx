import React from "react";
import { render } from "@testing-library/react-native";
import KycDoneScreen from "../app/kyc/done";

/** K2: gigssy://kyc/done only reloads the status and goes back; it never decides anything. */

const mockBack = jest.fn();
const mockReplace = jest.fn();
let mockCanGoBack = true;
const mockInvalidate = jest.fn();

jest.mock("expo-router", () => ({
  useRouter: () => ({ back: mockBack, replace: mockReplace, canGoBack: () => mockCanGoBack }),
}));
jest.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: mockInvalidate }),
}));
jest.mock("../src/api/queries", () => ({ queryKeys: { kyc: ["kyc"] } }));

beforeEach(() => jest.clearAllMocks());

it("reloads the KYC status and goes back to the KYC screen", async () => {
  mockCanGoBack = true;
  await render(<KycDoneScreen />);
  expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ["kyc"] });
  expect(mockBack).toHaveBeenCalled();
  expect(mockReplace).not.toHaveBeenCalled();
});

it("opens the KYC screen when the app was started by the link", async () => {
  mockCanGoBack = false;
  await render(<KycDoneScreen />);
  expect(mockReplace).toHaveBeenCalledWith("/(auth)/kyc");
});
