import { expect, it, vi } from "vitest";
import { ApiError } from "./client";
import { makeQueryClient, shouldRetry } from "./queryClient";

const answer = (status: number) =>
  new ApiError({ type: "about:blank", title: "x", status, code: `HTTP_${status}`, detail: "x" });

it("asks again after a server error or no answer, at most three times", () => {
  expect(shouldRetry(0, answer(503))).toBe(true);
  expect(shouldRetry(2, new TypeError("Failed to fetch"))).toBe(true);
  expect(shouldRetry(3, answer(503))).toBe(false);
});

it("asks only once when the answer is a 4xx: a wrong link shows its message at once", async () => {
  const queryFn = vi.fn(async () => Promise.reject(answer(404)));
  await expect(
    makeQueryClient().ensureQueryData({ queryKey: ["user", "x"], queryFn }),
  ).rejects.toBeInstanceOf(ApiError);
  expect(queryFn).toHaveBeenCalledTimes(1);
});
