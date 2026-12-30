// @vitest-environment jsdom
/**
 * The public website, opened through the real App (routes, layout, API client). Only fetch is
 * faked, so what the pages show comes from a real-shaped GET /v1/meta answer.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { planLength, readMeta } from "./meta";
import { PAGES, SITE_URL } from "./pageInfo";
import robots from "../public/robots.txt?raw";
import sitemap from "../public/sitemap.xml?raw";
import styles from "./styles/public.css?raw";

const META = {
  categories: [
    { code: "gardening", name: "Gardening", requires_police_check: false },
    { code: "delivery", name: "Delivery", requires_police_check: false },
  ],
  plan: {
    options: [
      { code: "month", period_days: 30, price_paise: 7100, gst_paise: 1083 },
      { code: "year", period_days: 365, price_paise: 61250, gst_paise: 9343 },
    ],
    gst_bps: 1800,
    welcome_days: 12,
    referral_days: 30,
  },
  support: { email: null as string | null, phone: null as string | null, reply_hours: null as number | null },
};
const PLAY = "https://play.google.com/store/apps/details?id=example";

let answer: () => Response | Promise<Response>;
const ok = (body: unknown) => () => new Response(JSON.stringify(body), { status: 200 });
const down = () => new Response("{}", { status: 503 });

beforeEach(() => {
  answer = ok(META);
  vi.stubGlobal("fetch", vi.fn(async (url: string) => (url.endsWith("/v1/meta") ? answer() : down())));
  vi.stubEnv("VITE_PLAY_STORE_URL", "");
  Element.prototype.scrollIntoView = vi.fn(); // jsdom has no layout
  document.title = "Before";
  document.head.innerHTML = '<meta name="description" content="Before">';
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** The API client's shared query cache lives in App, so each test loads its own copy of it. */
async function open(path: string) {
  window.history.pushState({}, "", path);
  vi.resetModules();
  const { default: FreshApp } = (await import("./App")) as { default: typeof App };
  render(<FreshApp />);
}

const heading = (name: string | RegExp) => screen.findByRole("heading", { level: 1, name });

describe("home page", () => {
  it("shows every section, and a gig that says it is an example", async () => {
    await open("/");
    await heading(/Get help today\.\s*Find work today\./);
    for (const name of [
      "How it works",
      "What do you need done?",
      "Know who you are dealing with",
      "Simple plans for workers",
      "Questions",
      "Need a hand, or need work?",
    ]) {
      expect(screen.getByRole("heading", { level: 2, name })).toBeTruthy();
    }
    expect(within(screen.getByRole("figure")).getByText("Example")).toBeTruthy();
    expect(document.querySelectorAll("details")).toHaveLength(5);
    expect(document.body.textContent).not.toMatch(/KYC|DPDP|webhook|Bengaluru|police|background check/i);
  });

  it("has two tabs that work with a click and with the arrow keys", async () => {
    await open("/");
    const client = await screen.findByRole("tab", { name: "I need help" });
    const worker = screen.getByRole("tab", { name: "I want work" });
    expect(screen.getByRole("tabpanel", { name: "I need help" }).textContent).toMatch(/Post your gig/);

    fireEvent.click(worker);
    expect(worker.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tabpanel").textContent).toMatch(/Verify your ID/);

    fireEvent.keyDown(worker, { key: "ArrowRight" });
    expect(client.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(client);
  });

  it("shows the categories, prices and free days the API sends", async () => {
    await open("/");
    expect(await screen.findByText("Gardening")).toBeTruthy();
    expect(screen.getByText("₹71")).toBeTruthy();
    expect(screen.getByText("₹612.50")).toBeTruthy();
    expect(screen.getByText("Prices include GST.")).toBeTruthy();
    expect(screen.getAllByText(/New accounts start with 12 free days/).length).toBeGreaterThan(1);
  });

  it("keeps the page and offers another try when the API is down", async () => {
    answer = down;
    await open("/");
    const alerts = await screen.findAllByRole("alert");
    expect(alerts.map((a) => a.textContent).join()).toMatch(/can't load the list.*can't load the plans/s);
    expect(screen.getByRole("heading", { level: 2, name: "How it works" })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/free days/);

    answer = ok(META);
    fireEvent.click(screen.getAllByRole("button", { name: "Try again" })[0]);
    expect(await screen.findByText("Gardening")).toBeTruthy();
    expect(screen.getByText("₹71")).toBeTruthy();
  });

  it("says so when there are no categories or plans yet", async () => {
    answer = ok({ ...META, categories: [], plan: { ...META.plan, options: [], welcome_days: 0 } });
    await open("/");
    expect(await screen.findByText("Gig types will show here soon.")).toBeTruthy();
    expect(screen.getByText("Plans will show here soon.")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/0 free days|Prices include GST/);
  });
});

describe("Google Play button", () => {
  it("is a link when the address is set", async () => {
    vi.stubEnv("VITE_PLAY_STORE_URL", PLAY);
    await open("/");
    const links = await screen.findAllByRole("link", { name: /Get the app/ });
    expect(links).toHaveLength(3); // header, top of the page, end of the page
    for (const link of links) expect(link.getAttribute("href")).toBe(PLAY);
    expect(screen.queryByText(/Coming soon/)).toBeNull();
  });

  it.each(["", "javascript:alert(1)", "https://example.com/app"])("is plain text for %j", async (url) => {
    vi.stubEnv("VITE_PLAY_STORE_URL", url);
    await open("/");
    expect(await screen.findAllByText("Coming soon on Google Play")).toHaveLength(3);
    expect(screen.queryByRole("link", { name: /Get the app/ })).toBeNull();
  });
});

describe("support contact", () => {
  it("is shown when the API sends it", async () => {
    answer = ok({ ...META, support: { email: "help@example.com", phone: "+91 80 0000 0000", reply_hours: 24 } });
    await open("/help");
    expect((await screen.findByRole("link", { name: "help@example.com" })).getAttribute("href")).toBe(
      "mailto:help@example.com"
    );
    expect(screen.getByRole("link", { name: "+91 80 0000 0000" }).getAttribute("href")).toBe("tel:+918000000000");
    expect(screen.getByText("We aim to reply within 24 hours.")).toBeTruthy();
  });

  it("is left out when there is none", async () => {
    await open("/help");
    await heading("Help");
    await waitFor(() => expect(screen.queryByText(/Loading our contact details/)).toBeNull());
    expect(screen.queryByRole("heading", { name: "Contact us" })).toBeNull();
    expect(document.querySelector('a[href^="mailto:"], a[href^="tel:"]')).toBeNull();
  });
});

describe("pages, menu and links", () => {
  it.each([
    ["/pricing", "Plans and prices"],
    ["/safety", "Safety"],
    ["/help", "Help"],
    ["/refunds", "Refunds"],
    ["/terms", "Terms of use"],
    ["/privacy", "Privacy policy"],
    ["/delete-account", "Delete your Gigssy account"],
  ])("%s opens with its own title and description", async (path, h1) => {
    await open(path);
    await heading(h1);
    expect(document.title).toBe(PAGES[path].title);
    expect(document.querySelector<HTMLMetaElement>('meta[name="description"]')?.content).toBe(PAGES[path].description);
    expect(document.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe(SITE_URL + path);
  });

  it("marks the refund text as a draft, like the terms", async () => {
    await open("/refunds");
    expect((await screen.findByRole("note")).textContent).toMatch(/not been reviewed by a lawyer/);
  });

  it("has no link to the staff console on any public page", async () => {
    for (const path of Object.keys(PAGES)) {
      await open(path);
      await screen.findByRole("heading", { level: 1 });
      expect(document.querySelector('a[href^="/admin"]')).toBeNull();
      expect(document.body.textContent).not.toMatch(/staff console/i);
      cleanup();
    }
  });

  it("opens and closes the phone menu; Escape and a link close it too", async () => {
    await open("/pricing");
    const menu = screen.getByRole("navigation", { name: "Main" });
    fireEvent.click(await screen.findByRole("button", { name: "Menu" }));
    expect(menu.getAttribute("data-open")).toBe("true");

    fireEvent.keyDown(menu, { key: "Escape" });
    expect(menu.getAttribute("data-open")).toBe("false");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Menu" }));

    fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    fireEvent.click(within(menu).getByRole("link", { name: "Help" }));
    await heading("Help");
    expect(menu.getAttribute("data-open")).toBe("false");
  });

  it("goes to How it works from another page", async () => {
    await open("/pricing");
    const menu = await screen.findByRole("navigation", { name: "Main" });
    fireEvent.click(within(menu).getByRole("link", { name: "How it works" }));
    await heading(/Get help today/);
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.instances).toContain(
      document.getElementById("how-it-works")
    );
  });

  it("sends an unknown address to the home page", async () => {
    await open("/nothing-here");
    await heading(/Get help today/);
    expect(window.location.pathname).toBe("/");
  });
});

describe("files and data", () => {
  it("lists exactly the public pages in the sitemap and keeps robots out of /admin", () => {
    const urls = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
    expect(urls).toEqual(Object.keys(PAGES).map((path) => SITE_URL + path));
    expect(robots).toMatch(/^Disallow: \/admin$/m);
  });

  it("keeps every style rule inside .public-site", () => {
    const css = styles.replace(/\/\*[\s\S]*?\*\//g, "");
    const selectors = [...css.matchAll(/([^{}]+)\{/g)].map((m) => m[1].trim()).filter((s) => !s.startsWith("@"));
    expect(selectors.length).toBeGreaterThan(50);
    for (const selector of selectors) {
      for (const part of selector.split(/,(?![^(]*\))/)) expect(part.trim()).toMatch(/^\.public-site\b/);
    }
  });

  it("leaves out what the API did not send instead of inventing it", () => {
    for (const odd of [null, "x", {}, { plan: null, categories: "no", support: 3 }]) {
      expect(readMeta(odd)).toEqual({
        categories: [],
        plans: [],
        freeDays: null,
        gstIncluded: false,
        support: { email: null, phone: null, replyHours: null },
      });
    }
  });

  it("names plan lengths the way people say them", () => {
    expect([30, 182, 365, 90, 10, 45].map(planLength)).toEqual([
      "1 month",
      "6 months",
      "1 year",
      "3 months",
      "10 days",
      "45 days",
    ]);
  });
});
