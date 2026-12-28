import { act, renderHook } from "@testing-library/react-native";
import { usePullRefresh } from "../src/lib/usePullRefresh";

describe("usePullRefresh", () => {
  it("spins for a pull, not for a background refresh", async () => {
    let finish: () => void = () => undefined;
    const refresh = jest.fn(() => new Promise<void>((r) => (finish = r)));
    const { result, rerender } = await renderHook(({ busy }: { busy: boolean }) => usePullRefresh(refresh, busy), {
      initialProps: { busy: true }, // the 15-second poll
    });
    expect(result.current.refreshing).toBe(false);
    await act(async () => result.current.onRefresh());
    expect(result.current.refreshing).toBe(true);
    await act(async () => finish());
    await rerender({ busy: true }); // the next poll
    expect(result.current.refreshing).toBe(false);
  });

  it("stops after a failed refresh, and doesn't spin while the phone is offline (paused)", async () => {
    const { result } = await renderHook(() => usePullRefresh(() => new Promise(() => undefined), false));
    await act(async () => result.current.onRefresh());
    expect(result.current.refreshing).toBe(false);
    const failed = await renderHook(() => usePullRefresh(() => Promise.reject(new Error("x")), true));
    await act(async () => failed.result.current.onRefresh());
    expect(failed.result.current.refreshing).toBe(false);
  });
});
