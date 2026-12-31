// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { ShareButton } from "./ShareButton";
import { pageName, shareLink } from "./share";

afterEach(cleanup);

function open(at = "/admin/users?q=9876543210&status=active") {
  render(
    <MemoryRouter initialEntries={[at]}>
      <ShareButton title="Users" text="One line" />
    </MemoryRouter>
  );
  fireEvent.click(screen.getByRole("button", { name: "Share" }));
}

it("offers WhatsApp and email with the text and the link, without what was searched for", () => {
  open();
  const text = decodeURIComponent(screen.getByRole("link", { name: "WhatsApp" }).getAttribute("href")!);
  expect(text).toBe("https://wa.me/?text=One line\nhttp://localhost:3000/admin/users?status=active");
  expect(screen.getByRole("link", { name: "Email" }).getAttribute("href")).toMatch(/^mailto:\?subject=Gigssy%3A%20Users&body=One%20line/);
  expect(document.body.innerHTML).not.toContain("9876543210");
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("link", { name: "WhatsApp" })).toBeNull();
});

it("copies, and says so when the browser refuses", async () => {
  const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("no"));
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  open("/admin/jobs/j1");
  expect(screen.queryByRole("button", { name: "More apps…" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Copy" }));
  expect(await screen.findByText("Copied.")).toBeTruthy();
  expect(writeText).toHaveBeenCalledWith("One line\nhttp://localhost:3000/admin/jobs/j1");
  fireEvent.click(screen.getByRole("button", { name: "Copy" }));
  expect(await screen.findByText("This browser doesn't allow copying.")).toBeTruthy();
  vi.unstubAllGlobals();
});

it("knows the name and the address of a page", () => {
  expect([pageName("/admin"), pageName("/admin/users/u1"), pageName("/admin/contact-changes")]).toEqual(["Overview", "Users", "Phone and email"]);
  expect(shareLink("https://x", "/admin/users", "?q=asha")).toBe("https://x/admin/users");
});
