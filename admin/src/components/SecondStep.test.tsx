// @vitest-environment jsdom
/** A5: the console stays shut until the code; setting it up; recovery codes; a new phone. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, createApiClient } from "../api/client";
import { SecondStepPage } from "../pages/SecondStepPage";
import { codeLooksRight, SecondStepGate } from "./SecondStep";

const CODES = ["ABCDE-23456", "FGHJK-65432"];
const api = vi.hoisted(() => ({
  state: { required: true, set_up: true, passed: false, recovery_codes_left: 10 },
  sent: [] as unknown[],
  fail: null as unknown,
  needed: () => undefined as void,
}));
vi.mock("../api/client", async (original) => {
  const send = async (what: unknown[], answer: unknown) => {
    api.sent.push(what);
    if (api.fail) throw api.fail;
    return answer;
  };
  return {
    ...(await original<typeof import("../api/client")>()),
    onSecondStepNeeded: (listener: () => void) => {
      api.needed = listener;
      return () => undefined;
    },
    gigssyWebApi: {
      getSecondStep: async () => ({ ...api.state }),
      verifySecondStep: (code: string) => send(["verify", code], undefined).then(() => void (api.state.passed = true)),
      startSecondStep: (code?: string) => send(["start", code], { key: "ABCDEFGH23", link: "otpauth://totp/x?secret=ABCDEFGH23" }),
      confirmSecondStep: (code: string) =>
        send(["confirm", code], { recovery_codes: CODES }).then((r) => {
          Object.assign(api.state, { set_up: true, passed: true });
          return r;
        }),
      newRecoveryCodes: (code: string) => send(["codes", code], { recovery_codes: CODES }),
    },
  };
});

beforeEach(() => {
  api.state = { required: true, set_up: true, passed: false, recovery_codes_left: 10 };
  api.sent = [];
  api.fail = null;
});
afterEach(cleanup);

const logout = vi.fn(async () => undefined);
function wrap(ui: React.ReactElement) {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
}
const gate = () =>
  wrap(
    <SecondStepGate userId="me" card={({ children }) => <div>{children}</div>} onLogout={logout}>
      <p>The console</p>
    </SecondStepGate>
  );
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const problem = (status: number, code: string) => new ApiError({ type: "about:blank", title: "x", status, code, detail: "detail" });

describe("signing in", () => {
  it("shows nothing of the console before the code, and says what is wrong", async () => {
    gate();
    await screen.findByRole("heading", { name: "Enter your sign-in code" });
    expect(screen.queryByText("The console")).toBeNull();
    expect(button("Open the console").disabled).toBe(true);

    api.fail = problem(422, "SECOND_STEP_WRONG_CODE");
    type(/^Code from the app/, "111 111");
    fireEvent.click(button("Open the console"));
    expect((await screen.findByRole("alert")).textContent).toContain("wrong or was used already");
    expect((screen.getByLabelText(/^Code from the app/) as HTMLInputElement).value).toBe("");

    api.fail = problem(429, "SECOND_STEP_LOCKED");
    type(/^Code from the app/, "ABCDE-23456");
    fireEvent.click(button("Open the console"));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Wait 15 minutes"));

    api.fail = null;
    type(/^Code from the app/, "123456");
    fireEvent.click(button("Open the console"));
    await screen.findByText("The console");
    expect(api.sent.at(-1)).toEqual(["verify", "123456"]);
  });

  it("asks again when a page answers that the code is needed", async () => {
    api.state.passed = true;
    gate();
    await screen.findByText("The console");
    api.state.passed = false;
    act(() => api.needed());
    await screen.findByRole("heading", { name: "Enter your sign-in code" });
    expect(screen.queryByText("The console")).toBeNull();
  });

  it("the first time: scan, prove, and the codes stay until they are saved", async () => {
    api.state.set_up = false;
    gate();
    fireEvent.click(await screen.findByRole("button", { name: "Start" }));
    const qr = await screen.findByRole("img", { name: /QR code/ });
    expect(qr.querySelector("path")?.getAttribute("d")?.length).toBeGreaterThan(500);
    expect(screen.getByText("ABCD EFGH 23")).toBeTruthy();
    type("Code from the app", "654321");
    fireEvent.click(button("Turn it on"));
    await screen.findByText(CODES[1]);
    expect(api.sent).toEqual([["start", undefined], ["confirm", "654321"]]);
    expect(button("Continue").disabled).toBe(true);
    expect(screen.queryByText("The console")).toBeNull();
    fireEvent.click(screen.getByLabelText("I have saved these codes"));
    fireEvent.click(button("Continue"));
    await screen.findByText("The console");
  });

  it("takes six digits or a recovery code", () => {
    for (const ok of ["123456", "123 456", "abcde-23456", "ABCDE23456"]) expect(codeLooksRight(ok)).toBe(true);
    for (const no of ["", "12345", "1234567", "ABCDE"]) expect(codeLooksRight(no)).toBe(false);
  });
});

describe("My sign-in code", () => {
  beforeEach(() => Object.assign(api.state, { passed: true, recovery_codes_left: 2 }));

  it("makes new recovery codes with a code from the phone", async () => {
    wrap(<SecondStepPage />);
    await screen.findByText(/You have 2 unused recovery codes. Make new ones/);
    fireEvent.click(button("New recovery codes"));
    type(/^Code from the app/, "123456");
    fireEvent.click(button("Continue"));
    await screen.findByText(CODES[0]);
    fireEvent.click(screen.getByLabelText("I have saved these codes"));
    fireEvent.click(button("Continue"));
    expect((await screen.findByRole("status")).textContent).toContain("The old ones don't");
    expect(api.sent).toEqual([["codes", "123456"]]);
  });

  it("moves to another phone only with a code of the old one", async () => {
    wrap(<SecondStepPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Move to another phone" }));
    expect(screen.queryByRole("img")).toBeNull();
    type(/^Code from the app/, "123456");
    fireEvent.click(button("Continue"));
    await screen.findByRole("img", { name: /QR code/ });
    type("Code from the app", "777777");
    fireEvent.click(button("Turn it on"));
    await screen.findByText(CODES[0]);
    expect(api.sent).toEqual([["start", "123456"], ["confirm", "777777"]]);
  });
});

it("the API client reports the missing code to the layout", async () => {
  const needed = vi.fn();
  const answer = { type: "about:blank", title: "Forbidden", status: 403, code: "SECOND_STEP_NEEDED", detail: "code" };
  const client = createApiClient(async () => new Response(JSON.stringify(answer), { status: 403 }), undefined, "", undefined, needed);
  await expect(client.getAdminKpis()).rejects.toMatchObject({ code: "SECOND_STEP_NEEDED" });
  expect(needed).toHaveBeenCalledTimes(1);
});
