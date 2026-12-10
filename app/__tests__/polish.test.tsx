import React from "react";
import { AccessibilityInfo, StyleSheet } from "react-native";
import { act, render, screen } from "@testing-library/react-native";
import { QueryClient, type UseQueryResult } from "@tanstack/react-query";
import { createApiClient } from "../src/api/client";
import { Connectivity, probeServer, RECHECK_MS } from "../src/api/connectivity";
import { ApiError } from "../src/api/errors";
import { connectivity, connectOnline } from "../src/api/online";
import { failedToLoad } from "../src/api/queryState";
import { memoryTokenStore } from "../src/auth/tokenStore";
import { RefreshNote } from "../src/components/RefreshNote";
import { colors, touch, type ColorName } from "../src/theme/tokens";
import { Chip, PasswordField, Screen, Text, TextLink } from "../src/ui";

jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});

const flush = () => jest.advanceTimersByTimeAsync(0);

describe("connection state", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("doesn't go offline for one lost request when the server still answers", async () => {
    const probe = jest.fn().mockResolvedValue(true);
    const c = new Connectivity(probe);
    c.report(false);
    await flush();
    expect(probe).toHaveBeenCalledTimes(1);
    expect(c.isOnline()).toBe(true);
  });

  it("goes offline when the check fails too, then recovers by itself", async () => {
    const probe = jest.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValue(true);
    const c = new Connectivity(probe);
    const changed = jest.fn();
    c.subscribe(changed);
    c.report(false);
    c.report(false); // several screens fail together: still one check
    await flush();
    expect(probe).toHaveBeenCalledTimes(1);
    expect(c.isOnline()).toBe(false);
    await jest.advanceTimersByTimeAsync(RECHECK_MS * 2);
    expect(c.isOnline()).toBe(true);
    expect(changed).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(RECHECK_MS * 5);
    expect(probe).toHaveBeenCalledTimes(3); // no more checks once it's back
  });

  it("lets a request that got through win over a slow check", async () => {
    let finish: (ok: boolean) => void = () => undefined;
    const c = new Connectivity(() => new Promise((r) => (finish = r)));
    c.report(false);
    c.report(true);
    finish(false);
    await flush();
    expect(c.isOnline()).toBe(true);
  });

  it("stops checking in the background and checks at once on return", async () => {
    const probe = jest.fn().mockResolvedValue(false);
    const c = new Connectivity(probe);
    c.report(false);
    await flush();
    c.setActive(false);
    await jest.advanceTimersByTimeAsync(RECHECK_MS * 3);
    expect(probe).toHaveBeenCalledTimes(1);
    probe.mockResolvedValue(true);
    c.setActive(true);
    await flush();
    expect(c.isOnline()).toBe(true);
  });

  it("counts any HTTP answer as reachable, and no answer as not", async () => {
    expect(await probeServer("http://api", (async () => ({ status: 503 })) as unknown as typeof fetch)).toBe(true);
    const down = (async () => Promise.reject(new TypeError("down"))) as unknown as typeof fetch;
    expect(await probeServer("http://api", down)).toBe(false);
  });

  it("is told by the API client after each request, but not for a cancelled one", async () => {
    const onReachable = jest.fn();
    const client = (fetchImpl: unknown) =>
      createApiClient({ baseUrl: "http://api", store: memoryTokenStore(null), fetchImpl: fetchImpl as typeof fetch, onReachable });
    await expect(
      client(async () => ({ status: 500, ok: false, text: async () => "" })).get("/v1/meta", { anonymous: true }),
    ).rejects.toMatchObject({ status: 500 });
    expect(onReachable).toHaveBeenLastCalledWith(true);
    const down = client(() => Promise.reject(new TypeError("down")));
    await expect(down.get("/v1/meta", { anonymous: true })).rejects.toMatchObject({ code: "NETWORK_ERROR" });
    expect(onReachable).toHaveBeenLastCalledWith(false);
    const ctrl = new AbortController();
    ctrl.abort();
    onReachable.mockClear();
    await expect(down.get("/v1/meta", { anonymous: true, signal: ctrl.signal })).rejects.toMatchObject({ code: "CANCELLED" });
    expect(onReachable).not.toHaveBeenCalled();
  });
});

describe("offline banner", () => {
  it("shows on a screen while offline, then refetches and announces when back", async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = jest.fn().mockRejectedValue(new TypeError("down")) as unknown as typeof fetch;
    const say = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity }, mutations: { gcTime: Infinity } } });
    const invalidate = jest.spyOn(client, "invalidateQueries").mockResolvedValue(undefined);
    const stop = connectOnline(client);
    try {
      await render(
        <Screen>
          <Text>Gigs</Text>
          <RefreshNote query={{ isError: true, error: new ApiError(500, "SERVER_ERROR") }} />
        </Screen>,
      );
      expect(screen.queryByText("No connection to Gigssy")).toBeNull();
      expect(screen.getByRole("alert")).toHaveTextContent(/Couldn't refresh/);

      await act(async () => connectivity.report(false));
      expect(await screen.findByText("No connection to Gigssy")).toBeOnTheScreen();
      expect(screen.getByText("Gigs")).toBeOnTheScreen(); // the content stays
      expect(screen.queryByRole("alert")).toBeNull(); // the banner already says it
      expect(say).toHaveBeenLastCalledWith("No connection to Gigssy");

      await act(async () => connectivity.report(true));
      expect(screen.queryByText("No connection to Gigssy")).toBeNull();
      expect(invalidate).toHaveBeenCalledWith({ refetchType: "active" });
      expect(say).toHaveBeenLastCalledWith("Connected again");
    } finally {
      stop();
      connectivity.report(true);
      globalThis.fetch = realFetch;
    }
  });
});

describe("failedToLoad", () => {
  const q = (over: object) => ({ isError: true, data: undefined, error: null, ...over }) as unknown as UseQueryResult<string, Error>;

  it("keeps loaded data through a temporary failure, but not after a real refusal", () => {
    expect(failedToLoad(q({ isError: false, data: "x" }))).toBe(false);
    expect(failedToLoad(q({ error: new ApiError(0, "NETWORK_ERROR") }))).toBe(true); // nothing to show
    expect(failedToLoad(q({ data: "x", error: new ApiError(0, "NETWORK_ERROR") }))).toBe(false);
    expect(failedToLoad(q({ data: "x", error: new ApiError(503, "SERVER_ERROR") }))).toBe(false);
    expect(failedToLoad(q({ data: "x", error: new ApiError(404, "NOT_FOUND") }))).toBe(true);
    expect(failedToLoad(q({ data: "x", error: new ApiError(403, "BLOCKED") }))).toBe(true);
  });
});

describe("accessibility", () => {
  function contrast(a: ColorName, b: ColorName): number {
    const lum = (name: ColorName) => {
      const [r, g, bl] = [1, 3, 5].map((i) => {
        const v = parseInt(colors[name].slice(i, i + 2), 16) / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
    };
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  }

  const TEXT: [ColorName, ColorName][] = [
    ["ink", "paper"],
    ["ink", "border"],
    ["ink", "tealSoft"],
    ["inkMuted", "paper"],
    ["inkMuted", "border"],
    ["inkMuted", "tealSoft"],
    ["inkFaint", "paper"],
    ["inkFaint", "surface"],
    ["onDark", "teal"],
    ["onDark", "coralInk"],
    ["paper", "ink"],
    ["tealInk", "paper"],
    ["tealInk", "tealSoft"],
    ["amberInk", "amberSoft"],
    ["amberInk", "surface"],
    ["coralInk", "paper"],
    ["coralInk", "coralSoft"],
    ["coralInk", "tealSoft"],
  ];
  it.each(TEXT)("%s text on %s is at least 4.5:1", (text, background) => {
    expect(contrast(text, background)).toBeGreaterThanOrEqual(4.5);
  });

  it.each<[ColorName, ColorName]>([
    ["coral", "paper"],
    ["teal", "paper"],
    ["inkFaint", "surface"],
  ])("%s icons and outlines on %s are at least 3:1", (c, background) => {
    expect(contrast(c, background)).toBeGreaterThanOrEqual(3);
  });

  it("gives small controls a real 48 dp target", async () => {
    await render(
      <>
        <Chip label="5 km" onPress={jest.fn()} />
        <TextLink title="Report or block" onPress={jest.fn()} />
        <PasswordField label="Password" value="" />
      </>,
    );
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(3);
    for (const b of buttons) {
      const s = StyleSheet.flatten(b.props.style);
      expect(Number(s.minHeight ?? s.height)).toBeGreaterThanOrEqual(touch.minHeight);
    }
  });

  it("marks titles as headings, announces alerts, and follows large text up to 200%", async () => {
    await render(
      <>
        <Text variant="title">Gig details</Text>
        <Text role="alert">Pay is missing</Text>
      </>,
    );
    expect(screen.getByRole("header")).toHaveTextContent("Gig details");
    const alert = screen.getByRole("alert");
    expect(alert.props.accessibilityLiveRegion).toBe("polite");
    expect(alert.props.maxFontSizeMultiplier).toBe(2);
  });
});
