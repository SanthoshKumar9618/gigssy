// @vitest-environment jsdom
/**
 * Staff sign-in with a one-time code (12 Dec 2026): codes go by email until SMS (DLT) is
 * approved, so the code form takes an email; a mobile number still works once SMS is on.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { AdminLoginPage } from "./AdminLoginPage";

const auth = vi.hoisted(() => ({
  requestOtp: vi.fn(),
  login: vi.fn(),
  loginWithPassword: vi.fn(),
}));
vi.mock("../auth/AuthContext", () => ({
  isStaff: () => false,
  useAuth: () => ({ state: { status: "anonymous" }, ...auth }),
}));

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

async function openCodeForm() {
  render(
    <MemoryRouter>
      <AdminLoginPage />
    </MemoryRouter>
  );
  fireEvent.click(screen.getByRole("tab", { name: "One-time code" }));
}

describe("AdminLoginPage, one-time code", () => {
  it("emails a code and signs in with it", async () => {
    auth.requestOtp.mockResolvedValueOnce("s***@gigssy.com");
    auth.login.mockResolvedValueOnce({ roles: ["admin"] });
    await openCodeForm();
    fireEvent.change(screen.getByLabelText("Email (or mobile number)"), {
      target: { value: " Staff@Gigssy.com " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    const box = await screen.findByLabelText("6-digit code sent to s***@gigssy.com");
    expect(auth.requestOtp).toHaveBeenCalledWith("staff@gigssy.com");
    fireEvent.change(box, { target: { value: "482917" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await vi.waitFor(() => expect(auth.login).toHaveBeenCalledWith("staff@gigssy.com", "482917"));
  });

  it("refuses something that is neither an email nor a mobile number", async () => {
    await openCodeForm();
    fireEvent.change(screen.getByLabelText("Email (or mobile number)"), {
      target: { value: "staff@" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    expect(await screen.findByText(/Enter your email address/)).toBeTruthy();
    expect(auth.requestOtp).not.toHaveBeenCalled();
  });

  it("explains that SMS codes are off when a mobile number is used", async () => {
    auth.requestOtp.mockRejectedValueOnce(new ApiError({ type: "about:blank", title: "Unavailable", status: 503, code: "SMS_CODES_OFF", detail: "off" }));
    await openCodeForm();
    fireEvent.change(screen.getByLabelText("Email (or mobile number)"), {
      target: { value: "98765 43210" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    expect(await screen.findByText(/Codes by SMS are off for now/)).toBeTruthy();
    expect(auth.requestOtp).toHaveBeenCalledWith("+919876543210");
  });
});
