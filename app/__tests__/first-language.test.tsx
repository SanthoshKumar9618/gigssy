import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import Index from "../app/index";
import LanguageScreen from "../app/language";
import { LanguageProvider } from "../src/i18n";

const mockReplace = jest.fn();
const mockSetItem = jest.fn((_k: string, _v: string) => Promise.resolve());
let mockRead: () => Promise<string | null>;
let mockStatus = "signedOut";

jest.mock("expo-secure-store", () => ({
  getItemAsync: () => mockRead(),
  setItemAsync: (k: string, v: string) => mockSetItem(k, v),
}));
jest.mock("expo-router", () => {
  const { Text } = jest.requireActual("react-native");
  return {
    Redirect: ({ href }: { href: string }) => <Text>{`to ${href}`}</Text>,
    useRouter: () => ({ replace: mockReplace }),
  };
});
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("../src/auth/SessionContext", () => ({ useSession: () => ({ status: mockStatus }) }));

const show = (ui: React.ReactElement) => render(<LanguageProvider>{ui}</LanguageProvider>);

beforeEach(() => {
  jest.clearAllMocks();
  mockStatus = "signedOut";
  mockRead = () => Promise.resolve(null);
});

describe("where the app opens", () => {
  it("a new phone chooses a language first", async () => {
    await show(<Index />);
    expect(await screen.findByText("to /language")).toBeTruthy();
  });

  it("goes to sign in once a language is saved, or when the phone can't be read", async () => {
    mockRead = () => Promise.resolve("te");
    const first = await show(<Index />);
    expect(await screen.findByText("to /(auth)/login")).toBeTruthy();
    await first.unmount();
    mockRead = () => Promise.reject(new Error("locked"));
    await show(<Index />);
    expect(await screen.findByText("to /(auth)/login")).toBeTruthy();
  });

  it("never stops someone who is signed in", async () => {
    mockStatus = "signedIn";
    await show(<Index />);
    expect(await screen.findByText("to /(tabs)/feed")).toBeTruthy();
  });
});

describe("Choose language", () => {
  it("changes the page at once and continues to sign in", async () => {
    await show(<LanguageScreen />);
    await fireEvent.press(screen.getByRole("radio", { name: "हिन्दी, Hindi" }));
    expect(screen.getByText("अपनी भाषा चुनें")).toBeTruthy();
    expect(mockSetItem).toHaveBeenLastCalledWith("gigssy.language", "hi");
    await fireEvent.press(screen.getByRole("button"));
    expect(mockReplace).toHaveBeenCalledWith("/(auth)/login");
  });

  it("saves English when it was never tapped", async () => {
    await show(<LanguageScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    expect(mockSetItem).toHaveBeenCalledWith("gigssy.language", "en");
  });
});
