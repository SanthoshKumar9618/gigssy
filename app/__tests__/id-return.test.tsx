import React, { useState } from "react";
import { Text, TextInput } from "react-native";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { act, fireEvent, screen } from "@testing-library/react-native";
import { renderRouter } from "expo-router/testing-library";
import KycScreen from "../app/(auth)/kyc";
import WhyIdScreen from "../app/why-id";
import { forgetReturn, rememberReturn, savedReturn } from "../src/lib/idReturn";

// Phase 2 of the sign-up journey (29 Dec 2026): why we check IDs, and the way back to the gig.
// The real Expo Router stack: "back to the gig" is about which pages are open underneath.
const mockStore: Record<string, string> = {};
let mockStatus: { status: string; ended_reason?: string } | undefined;
jest.mock("expo-secure-store", () => ({
  getItemAsync: (k: string) => Promise.resolve(mockStore[k] ?? null),
  setItemAsync: (k: string, v: string) => Promise.resolve(void (mockStore[k] = v)),
  deleteItemAsync: (k: string) => Promise.resolve(void delete mockStore[k]),
}));
jest.mock("@tanstack/react-query", () => {
  const client = { setQueryData: jest.fn(), invalidateQueries: jest.fn() };
  return { useQueryClient: () => client, useMutation: () => ({ mutate: jest.fn(), isPending: false }) };
});
jest.mock("../src/api/queries", () => ({
  queryKeys: { kyc: ["kyc"], me: ["me"] },
  useKycStatus: () => ({ isPending: false, isLoading: false, isError: !mockStatus, isFetching: false, data: mockStatus, refetch: jest.fn() }),
}));
jest.mock("../src/api/instance", () => ({ api: { post: jest.fn() } }));
jest.mock("expo-web-browser", () => ({ openAuthSessionAsync: jest.fn() }));
jest.mock("../src/media/upload", () => ({ pickPhoto: jest.fn(), uploadPhoto: jest.fn(), UploadFailed: class extends Error {} }));

function Gig() {
  return <Text>{`gig:${useLocalSearchParams<{ id: string }>().id}`}</Text>;
}
function NewGig() {
  const { draft, category } = useLocalSearchParams<{ draft?: string; category?: string }>();
  const [words, setWords] = useState("");
  return (
    <>
      <Text>{`new:${draft ?? category ?? "blank"}`}</Text>
      <TextInput accessibilityLabel="words" value={words} onChangeText={setWords} />
    </>
  );
}
const named = (name: string) =>
  function Page() {
    return <Text>{name}</Text>;
  };

const open = (initialUrl: string) =>
  renderRouter(
    {
      _layout: () => <Stack />, // as in the app: the pages underneath stay open
      "(tabs)/feed": named("home"),
      "(auth)/kyc": KycScreen,
      "why-id": WhyIdScreen,
      "allow-notifications": named("notifications"),
      "jobs/new": NewGig,
      "jobs/[id]": Gig,
      inbox: named("inbox"),
    },
    { initialUrl },
  );
const go = (path: string) => act(async () => router.push(path as never));
const press = (name: string) => fireEvent.press(screen.getByRole("button", { name }));

beforeEach(() => {
  mockStatus = { status: "none" };
  for (const k of Object.keys(mockStore)) delete mockStore[k];
});

describe("the saved gig", () => {
  it("is kept a week, and only for pages a check starts from", async () => {
    const day = 24 * 60 * 60 * 1000;
    for (const from of ["/jobs/new", "/jobs/new?draft=d-1", "/jobs/new?invite=a-1,b-2", "/jobs/new?invite=a-1%2Cb-2", "/jobs/new?again=g-1", "/jobs/new?category=house_cleaning"]) {
      await rememberReturn(from);
      expect(await savedReturn()).toBe(from);
    }
    await rememberReturn("/jobs/abc-1", 0);
    expect(await savedReturn(6 * day)).toBe("/jobs/abc-1");
    expect(await savedReturn(8 * day)).toBeNull();
    for (const bad of ["https://evil.example/jobs/1", "/settings", "/jobs/1/../../settings", "/jobs/new?category=a&next=/settings", "//evil.example"]) {
      await rememberReturn(bad);
      expect(await savedReturn()).toBeNull();
    }
    mockStore["gigssy.id_return"] = "not json";
    expect(await savedReturn()).toBeNull();
    await forgetReturn();
    expect(mockStore).toEqual({});
  });
});

describe("after the check", () => {
  it("goes back to the gig under the pages opened since, and offers it once", async () => {
    await open("/feed");
    await go("/jobs/g1");
    await rememberReturn("/jobs/g1");
    await go("/inbox"); // the approval came as an alert
    mockStatus = { status: "approved" };
    await go("/kyc");
    await press("Back to the gig");
    expect(screen.getByText("gig:g1")).toBeOnTheScreen();
    await act(async () => router.back());
    expect(screen.getByText("home")).toBeOnTheScreen(); // no second copy of the gig, no inbox
    expect(await savedReturn()).toBeNull();
  });

  it("finds the open gig form with its words still in it", async () => {
    await open("/feed");
    await go("/jobs/new");
    await fireEvent.changeText(screen.getByLabelText("words"), "Stage crew");
    await rememberReturn("/jobs/new");
    mockStatus = { status: "approved" };
    await go("/kyc");
    await press("Continue with your gig");
    expect(screen.getByLabelText("words")).toHaveDisplayValue("Stage crew");
  });

  it("comes back to the category a tile on My gigs picked", async () => {
    await open("/feed");
    await go("/jobs/new?category=home_cook");
    await rememberReturn("/jobs/new?category=home_cook");
    mockStatus = { status: "approved" };
    await go("/kyc");
    await press("Continue with your gig");
    expect(screen.getByText("new:home_cook")).toBeOnTheScreen();
  });

  it("opens the saved draft after the phone closed the app, with home behind it", async () => {
    await rememberReturn("/jobs/new?draft=d-1");
    mockStatus = { status: "approved" };
    await open("/kyc");
    await act(async () => undefined);
    await press("Continue with your gig");
    expect(screen.getByText("new:d-1")).toBeOnTheScreen();
    await act(async () => router.back());
    expect(screen.getByText("home")).toBeOnTheScreen();
  });

  it("keeps the gig while staff still check, and always has a way out", async () => {
    await rememberReturn("/jobs/g1");
    mockStatus = { status: "in_review" };
    await open("/kyc");
    expect(screen.queryByRole("button", { name: "Back to the gig" })).toBeNull();
    await press("Open Gigssy");
    expect(screen.getByText("home")).toBeOnTheScreen();
    expect(await savedReturn()).toBe("/jobs/g1");
  });
});

describe("why we check your ID", () => {
  it("in sign-up: goes on to the check, or on without it", async () => {
    await open("/why-id?first=1");
    expect(screen.getByText("Why we check your ID")).toBeOnTheScreen();
    expect(screen.getByText(/not a promise about how someone behaves/)).toBeOnTheScreen();
    await press("Verify my ID");
    expect(screen.getByRole("button", { name: "Do this later" })).toBeOnTheScreen(); // still sign-up
    expect(screen).toHavePathname("/kyc");
  });

  it("skipping in sign-up goes to the next step, from the reminder back home", async () => {
    await open("/why-id?first=1");
    await press("Do this later");
    expect(screen.getByText("notifications")).toBeOnTheScreen();
    await act(async () => router.replace("/feed"));
    await go("/why-id");
    await press("Do this later");
    expect(screen.getByText("home")).toBeOnTheScreen();
  });

  it("is skipped by somebody who already started", async () => {
    mockStatus = { status: "pending" };
    await open("/feed");
    await go("/why-id");
    expect(screen).toHavePathname("/kyc");
  });

  it("is skipped after a cancelled check, which has its own message", async () => {
    mockStatus = { status: "none", ended_reason: "cancelled" };
    await open("/feed");
    await go("/why-id");
    expect(screen.getByText(/said no on DigiLocker's page/)).toBeOnTheScreen();
  });

  it("still explains when the status can't be loaded", async () => {
    mockStatus = undefined;
    await open("/why-id");
    expect(screen.getByText("Why we check your ID")).toBeOnTheScreen();
  });
});
