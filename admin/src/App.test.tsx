// @vitest-environment jsdom
/** The console is its own project now: every address leads to it, and signing in comes first. */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import App from "./App";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each(["/", "/admin", "/admin/users", "/pricing"])("%s asks a signed-out visitor to sign in", async (path) => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 401 })));
  window.history.pushState({}, "", path);
  render(<App />);
  await waitFor(() => expect(window.location.pathname).toBe("/admin/login"));
  expect((await screen.findByRole("link", { name: /Public site/ })).getAttribute("href")).toMatch(/^https?:/);
});
