// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { CATEGORY_LINES } from "./categoryLines";
import { CATEGORY_NAMES, WORDS } from "./words";
import { HELP_WORDS } from "./wordsHelp";

const SCRIPTS = [/\p{Script=Devanagari}/u, /\p{Script=Kannada}/u, /\p{Script=Telugu}/u];
const marks = (text: string) => (text.match(/\{\w+\}|[[\]]/g) ?? []).sort().join();

beforeEach(() => {
  localStorage.clear();
  window.history.pushState({}, "", "/");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ categories: [{ code: "tuition", name: "Tuition" }] }), { status: 200 }))
  );
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("translations", () => {
  it("are in the right script, and keep every blank and link of the English sentence", () => {
    for (const [english, words] of Object.entries({ ...WORDS, ...HELP_WORDS })) {
      words.forEach((text, i) => {
        expect(text, english).toMatch(SCRIPTS[i]);
        SCRIPTS.filter((_, other) => other !== i).forEach((script) => expect(text, english).not.toMatch(script));
        expect(marks(text), english).toBe(marks(english));
      });
    }
  });

  it("give every known kind of work a name and a line in each language", () => {
    expect(Object.keys(CATEGORY_LINES).sort()).toEqual(Object.keys(CATEGORY_NAMES).sort());
    for (const [code, [, ...lines]] of Object.entries(CATEGORY_LINES)) {
      lines.forEach((line, i) => expect(line, code).toMatch(SCRIPTS[i]));
      CATEGORY_NAMES[code].forEach((name, i) => expect(name, code).toMatch(SCRIPTS[i]));
    }
  });
});

describe("choosing a language", () => {
  it("changes the page and is remembered for the next visit", async () => {
    render(<App />);
    expect(await screen.findByText("Everyone has a skill. Someone nearby needs it.")).toBeTruthy();
    expect(await screen.findByText(CATEGORY_LINES.tuition[0])).toBeTruthy();

    fireEvent.change(screen.getByRole("combobox", { name: "Language" }), { target: { value: "kn" } });
    expect(screen.getByText(WORDS["Everyone has a skill. Someone nearby needs it."][1])).toBeTruthy();
    expect(screen.getByText(CATEGORY_LINES.tuition[2])).toBeTruthy();
    expect(document.documentElement.lang).toBe("kn");

    cleanup();
    render(<App />);
    expect(screen.getByRole("heading", { level: 2, name: WORDS["What is Gigssy?"][1] })).toBeTruthy();
  });

  it("works from the big buttons, and from a shared link", () => {
    window.history.pushState({}, "", "/?lang=te");
    render(<App />);
    expect(screen.getByRole("heading", { level: 2, name: WORDS["What is Gigssy?"][2] })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "हिन्दी" }));
    expect(screen.getByRole("heading", { level: 2, name: WORDS["What is Gigssy?"][0] })).toBeTruthy();
    const share = screen.getByRole("link", { name: WORDS["Share on WhatsApp"][0] }).getAttribute("href")!;
    expect(decodeURIComponent(share)).toContain("https://gigssy.com/?lang=hi");
  });

  it("says that the legal pages are in English", () => {
    localStorage.setItem("gigssy.language", "hi");
    window.history.pushState({}, "", "/terms");
    render(<App />);
    expect(screen.getByText(WORDS["This page is in English."][0])).toBeTruthy();
    expect(document.querySelector("main")?.lang).toBe("en");
  });
});
