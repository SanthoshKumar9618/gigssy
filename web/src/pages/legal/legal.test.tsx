// @vitest-environment jsdom
/**
 * Public legal pages (Google Play): the no-app deletion flow with the real API client (only
 * fetch is faked, so the exact requests are checked), and the terms / privacy pages.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DeleteAccountPage } from "./DeleteAccountPage";
import { normalisePhone, normaliseTarget } from "./logic";
import { PrivacyPage } from "./PrivacyPage";
import { TermsPage } from "./TermsPage";

let calls: Array<{ url: string; body: unknown; auth: string | null }> = [];
let deletionReply: { status: number; body: unknown } = {
  status: 202,
  body: { status: "deletion_pending", erase_after: "2026-12-18T10:00:00Z", undo_window_days: 7 },
};

beforeEach(() => {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const body = init.body ? JSON.parse(String(init.body)) : null;
      calls.push({ url, body, auth: new Headers(init.headers).get("Authorization") });
      if (url.endsWith("/v1/auth/otp/request")) {
        return new Response(JSON.stringify({ status: "sent", phone_last4: "3210" }), { status: 200 });
      }
      if (url.endsWith("/v1/auth/email/code")) {
        return new Response(JSON.stringify({ status: "sent", email_masked: "a***@example.com" }), {
          status: 202,
        });
      }
      return new Response(JSON.stringify(deletionReply.body), { status: deletionReply.status });
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const page = () =>
  render(
    <MemoryRouter>
      <DeleteAccountPage />
    </MemoryRouter>
  );

describe("normalisePhone", () => {
  it("accepts 10 digits with or without +91 and spaces", () => {
    expect(normalisePhone("98765 43210")).toBe("+919876543210");
    expect(normalisePhone("+91 9876543210")).toBe("+919876543210");
    expect(normalisePhone("12345")).toBeNull();
    expect(normalisePhone("5876543210")).toBeNull();
  });
});

describe("normaliseTarget", () => {
  it("takes an email (lower-cased) or a mobile number", () => {
    expect(normaliseTarget(" Asha@Example.com ")).toBe("asha@example.com");
    expect(normaliseTarget("98765 43210")).toBe("+919876543210");
    expect(normaliseTarget("asha@")).toBeNull();
    expect(normaliseTarget("12345")).toBeNull();
  });
});

const LABEL = "Email of the account (or its mobile number)";

describe("DeleteAccountPage", () => {
  it("emails a code, then asks for deletion without a sign-in", async () => {
    page();
    fireEvent.change(screen.getByLabelText(LABEL), { target: { value: "Asha@Example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send me a code" }));
    const codeBox = await screen.findByLabelText(/6-digit code sent to a\*\*\*@example\.com/);
    expect(calls[0].url).toMatch(/\/v1\/auth\/email\/code$/);
    expect(calls[0].body).toEqual({ email: "asha@example.com" });

    const del = screen.getByRole("button", { name: "Delete my account" });
    expect(del).toHaveProperty("disabled", true); // until the person ticks "I understand"
    fireEvent.change(codeBox, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(del);

    expect(await screen.findByText("Your deletion request is in.")).toBeTruthy();
    const last = calls[calls.length - 1];
    expect(last.url).toMatch(/\/v1\/account\/deletion-request$/);
    expect(last.body).toEqual({ email: "asha@example.com", code: "123456" });
    expect(last.auth).toBeNull();
  });

  it("still works with a mobile number once SMS codes are on", async () => {
    page();
    fireEvent.change(screen.getByLabelText(LABEL), { target: { value: "98765 43210" } });
    fireEvent.click(screen.getByRole("button", { name: "Send me a code" }));
    const codeBox = await screen.findByLabelText(/6-digit code sent to ••••3210/);
    expect(calls[0].body).toEqual({ phone_e164: "+919876543210" });
    fireEvent.change(codeBox, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Delete my account" }));
    await screen.findByText("Your deletion request is in.");
    expect(calls[calls.length - 1].body).toEqual({ phone_e164: "+919876543210", code: "123456" });
  });

  it("says so when no account uses the email", async () => {
    deletionReply = {
      status: 404,
      body: { type: "about:blank", title: "Not found", status: 404, code: "NOT_FOUND", detail: "account not found" },
    };
    page();
    fireEvent.change(screen.getByLabelText(LABEL), { target: { value: "asha@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send me a code" }));
    fireEvent.change(await screen.findByLabelText(/6-digit code/), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Delete my account" }));
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "No Gigssy account uses this email or number."
    );
  });

  it("refuses a bad email or number before calling the API", async () => {
    page();
    fireEvent.change(screen.getByLabelText(LABEL), { target: { value: "12345" } });
    fireEvent.click(screen.getByRole("button", { name: "Send me a code" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/email address/));
    expect(calls).toHaveLength(0);
  });
});


describe("Terms and Privacy pages", () => {
  it("show the version, the 18+ rule, the banned content, and what deletion keeps", () => {
    render(
      <MemoryRouter>
        <TermsPage />
        <PrivacyPage />
      </MemoryRouter>
    );
    expect(screen.getAllByText(/Version 2026-12/)).toHaveLength(2);
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/You must be 18 or older/);
    expect(text).toMatch(/sexual content or services/);
    expect(text).toMatch(/We do not sell your data/);
    expect(text).toMatch(/records of gigs and applications/);
    expect(screen.getAllByRole("link", { name: "Delete your account" }).length).toBeGreaterThan(0);
  });
});
