import React from "react";
import { StyleSheet } from "react-native";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import ProfileScreen from "../app/(tabs)/profile";
import SettingsScreen from "../app/settings";
import FeedScreen from "../app/(tabs)/feed";
import { ApiError, KNOWN_ERROR_CODES, friendlyMessage } from "../src/api/errors";
import { LanguageProvider, LANGUAGES, translateIn, type StringKey } from "../src/i18n";
import { en } from "../src/i18n/en";
import { hi } from "../src/i18n/hi";
import { kn } from "../src/i18n/kn";
import { te } from "../src/i18n/te";
import { Text } from "../src/ui";

const mockSetItem = jest.fn((_k: string, _v: string) => Promise.resolve());
let mockSaved: string | null = null;
jest.mock("expo-secure-store", () => ({
  getItemAsync: () => Promise.resolve(mockSaved),
  setItemAsync: (k: string, v: string) => mockSetItem(k, v),
}));
const mockNavigation = { setOptions: jest.fn() };
jest.mock("expo-router", () => ({ useFocusEffect: jest.fn(),
  useNavigation: () => mockNavigation,
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  useLocalSearchParams: () => ({}),
}));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("../src/auth/SessionContext", () => ({ useSession: () => ({ status: "signedIn", signOut: jest.fn() }) }));
jest.mock("../src/state/RoleContext", () => ({ useRoleMode: () => ({ mode: "freelancer", setMode: jest.fn() }) }));
jest.mock("../src/lib/location", () => ({
  useLocationAllowed: () => true,
  useCurrentLocation: () => ({ state: { status: "ready", coords: { lat: 12.97, lng: 77.6 } }, retry: jest.fn() }),
}));
jest.mock("../src/api/presence", () => ({ useMyPresence: () => ({ visible: true, save: jest.fn() }) }));
jest.mock("../src/api/queries", () => ({
  useNotificationPrefs: () => ({ data: undefined }),
  usePlan: () => ({ isPending: false, data: undefined }),
  useContact: () => ({ data: undefined }),
  FEED_RADII_KM: [2, 5, 10, 25],
  DEFAULT_FEED_RADIUS_KM: 10,
  useMe: () => ({
    isPending: false,
    data: {
      display_name: "Asha K",
      avatar_url: null,
      phone_last4: "4321",
      home_city_code: "BLR",
      kyc_status: "verified",
      rating_avg: null,
      rating_count: 0,
      jobs_done: 3,
      bio: null,
      roles: ["freelancer"],
      skills: [],
    },
  }),
  useMeta: () => ({ data: { categories: [], cities: [] } }),
  useInbox: () => ({ data: { items: [] } }),
  useFeed: () => ({
    isPending: false,
    isFetching: false,
    isRefetching: false,
    isRefetchError: false,
    isFetchingNextPage: false,
    isFetchNextPageError: false,
    hasNextPage: false,
    error: null,
    data: { pages: [{ items: [], next_cursor: null, radius_km: 10 }] },
    fetchNextPage: jest.fn(),
    refetch: jest.fn(),
  }),
}));

const DICTS = { en, kn, hi, te };
const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();

beforeEach(() => {
  mockSaved = null;
  mockSetItem.mockClear();
});

describe("translations", () => {
  it("every language has every key, none empty, with the same {placeholders}", () => {
    const keys = Object.keys(en) as StringKey[];
    for (const [code, dict] of Object.entries(DICTS)) {
      expect(Object.keys(dict).sort()).toEqual([...keys].sort());
      for (const k of keys) {
        expect(`${code}:${k}:${dict[k].trim().length > 0}`).toBe(`${code}:${k}:true`);
        expect(`${code}:${k}:${vars(dict[k]).join()}`).toBe(`${code}:${k}:${vars(en[k]).join()}`);
      }
    }
  });

  it("Kannada, Hindi and Telugu are really in their scripts (not English left behind)", () => {
    expect(kn["tabs.jobs"]).toMatch(/[ಀ-೿]/);
    expect(hi["tabs.jobs"]).toMatch(/[ऀ-ॿ]/);
    expect(te["tabs.jobs"]).toMatch(/[ఀ-౿]/);
    const untranslated = (Object.keys(en) as StringKey[]).filter((k) => kn[k] === en[k] || hi[k] === en[k] || te[k] === en[k]);
    expect(untranslated).toEqual([]);
  });

  it("fills placeholders and keeps a missing one visible instead of crashing", () => {
    expect(translateIn("kn", "feed.within", { km: 5 })).toBe("5 ಕಿ.ಮೀ ಒಳಗೆ");
    expect(translateIn("hi", "feed.within", { km: 5 })).toBe("5 किमी के अंदर");
    expect(translateIn("te", "feed.within", { km: 5 })).toBe("5 కి.మీ లోపల");
    expect(translateIn("en", "feed.within")).toBe("Within {km} km");
    expect(translateIn("xx" as never, "tabs.jobs")).toBe("Jobs"); // unknown language -> English
  });

  it("every server error code with its own message has an English sentence", () => {
    const keys = Object.keys(en);
    for (const code of KNOWN_ERROR_CODES) expect(keys).toContain(`err.${code}`); // dotted keys: not a path
  });

  it("lists each language by its own name", () => {
    expect(LANGUAGES.map((l) => l.native)).toEqual(["English", "ಕನ್ನಡ", "हिन्दी", "తెలుగు"]);
  });
});

describe("language setting", () => {
  it("starts in English, and tapping ಕನ್ನಡ switches the screen and remembers it", async () => {
    await render(
      <LanguageProvider>
        <SettingsScreen />
        <ProfileScreen />
      </LanguageProvider>,
    );
    expect(screen.getByText("Sign out")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("ಕನ್ನಡ, Kannada"));
    expect(screen.getByText("ಸೈನ್ ಔಟ್")).toBeTruthy();
    expect(screen.getByText("ಮೊಬೈಲ್ ಕೊನೆಯ ಅಂಕಿಗಳು 4321 · BLR")).toBeTruthy();
    expect(mockSetItem).toHaveBeenCalledWith("gigssy.language", "kn");
    // error messages outside React follow the setting too
    expect(friendlyMessage(new ApiError(0, "NETWORK_ERROR"))).toMatch(/^ಇಂಟರ್ನೆಟ್ ಸಂಪರ್ಕವಿಲ್ಲ/);
    await fireEvent.press(screen.getByLabelText("English"));
    expect(friendlyMessage(new ApiError(0, "NETWORK_ERROR"))).toMatch(/^No internet connection/);
  });

  it("tapping తెలుగు switches to Telugu", async () => {
    await render(
      <LanguageProvider>
        <SettingsScreen />
        <ProfileScreen />
      </LanguageProvider>,
    );
    await fireEvent.press(screen.getByLabelText("తెలుగు, Telugu"));
    expect(screen.getByText("సైన్ అవుట్")).toBeTruthy();
    expect(mockSetItem).toHaveBeenCalledWith("gigssy.language", "te");
  });

  it("opens in the language saved on the phone", async () => {
    mockSaved = "hi";
    await render(
      <LanguageProvider>
        <SettingsScreen />
        <ProfileScreen />
      </LanguageProvider>,
    );
    await waitFor(() => expect(screen.getByText("साइन आउट")).toBeTruthy());
  });

  it("ignores a saved value it doesn't know and stays in English", async () => {
    mockSaved = "fr";
    await render(
      <LanguageProvider>
        <SettingsScreen />
        <ProfileScreen />
      </LanguageProvider>,
    );
    await act(async () => undefined);
    expect(screen.getByText("Sign out")).toBeTruthy();
  });

  it("the feed's empty state reads in Hindi", async () => {
    await render(
      <LanguageProvider initial="hi">
        <FeedScreen />
      </LanguageProvider>,
    );
    expect(screen.getByText("आपके आस-पास अभी कोई काम नहीं")).toBeTruthy();
    expect(screen.getByText("10 किमी के अंदर")).toBeTruthy(); // distance now in the location button
  });

  it("gives Kannada taller lines so vowel signs aren't clipped", async () => {
    const lineHeight = async (initial: "en" | "kn") => {
      const r = await render(
        <LanguageProvider initial={initial}>
          <Text>x</Text>
        </LanguageProvider>,
      );
      const h = StyleSheet.flatten(screen.getByText("x").props.style).lineHeight as number;
      r.unmount();
      return h;
    };
    const english = await lineHeight("en");
    expect(await lineHeight("kn")).toBe(Math.round(english * 1.3));
  });
});
