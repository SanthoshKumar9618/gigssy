import { api } from "../api/instance";
import { ApiError } from "../api/errors";
import type { Schemas } from "../api/types";
import { PHONE_WIDGET } from "../config/env";

/** What MSG91 answers: `message` is the request id (send), the access token (verify) or an error text. */
interface WidgetAnswer {
  type?: string;
  message?: string;
  "access-token"?: string;
}
interface Widget {
  initializeWidget(widgetId: string, tokenAuth: string): Promise<void>;
  sendOTP(body: { identifier: string }): Promise<WidgetAnswer | undefined>;
  retryOTP(body: { reqId: string }): Promise<WidgetAnswer | undefined>;
  verifyOTP(body: { reqId: string; otp: string }): Promise<WidgetAnswer | undefined>;
}

/** The code we are waiting for, and what it already gave us (each MSG91 answer comes only once). */
interface Pending {
  phone: string;
  reqId: string;
  sentAt: number;
  typed?: string;
  refused?: boolean;
  token?: string;
  serverCode?: string;
}
let pending: Pending | null = null;

const CODE_LIFE_MS = 300_000;

async function widget(): Promise<Widget> {
  if (!PHONE_WIDGET) throw new ApiError(503, "SMS_CODES_OFF");
  // Loaded on first use: the package looks for its native part in its first lines. It ships
  // unbuilt .ts sources, so it is typed here instead of pulling them into our tsc.
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- see above
  const sdk = (require("@msg91comm/sendotp-react-native") as { OTPWidget: Widget }).OTPWidget;
  await sdk.initializeWidget(PHONE_WIDGET.widgetId, PHONE_WIDGET.tokenAuth);
  return sdk;
}

/** The SDK throws for a dead connection and for an answer that isn't JSON. */
async function ask(call: Promise<WidgetAnswer | undefined>): Promise<WidgetAnswer> {
  try {
    return (await call) ?? {};
  } catch {
    throw new ApiError(0, "NETWORK_ERROR");
  }
}

/** The widget token's throttle limit: this internet address asked too often. More tries can't help. */
function stopIfBlocked(res: WidgetAnswer): void {
  if (res.type !== "success" && /ip\s*blocked/i.test(String(res.message ?? ""))) {
    throw new ApiError(429, "OTP_RATE_LIMITED");
  }
}

/** Dev only: MSG91's own reason, in the Expo terminal. Never the token, and no phone number. */
function sayWhy(step: "send" | "resend", res: WidgetAnswer): void {
  if (!__DEV__) return;
  const why = res["access-token"]
    ? "Invisible OTP approved the phone without an SMS; turn it off in the MSG91 panel"
    : res.type === "success"
      ? "no request id in the answer"
      : String(res.message ?? "no reason given").replace(/\d{6,}/g, "***");
  console.warn(`[gigssy] MSG91 ${step} refused: ${why}`);
}

/**
 * Phone codes through MSG91's widget. MSG91 texts the code and checks it; the token it then gives
 * is swapped at OUR server, which asks MSG91 whose number it proves. This app never decides that
 * a phone is verified: a changed app could claim anything.
 */
export const phoneWidget = {
  /** First tap sends; "Send a new code" for the same number is MSG91's retry of that request. */
  async send(phoneE164: string): Promise<Schemas["OtpRequestResponse"]> {
    const sdk = await widget();
    const answer = { status: "sent", phone_last4: phoneE164.slice(-4), expires_in_seconds: 300 };
    const p = pending;
    if (p && p.phone === phoneE164 && !p.token && Date.now() - p.sentAt < CODE_LIFE_MS) {
      // No channel: MSG91 wants none with the widget's default setup (the one without DLT).
      const again = await ask(sdk.retryOTP({ reqId: p.reqId }));
      if (again.type === "success") {
        // A retry answers with a new request id; the old one stops working.
        pending = { phone: phoneE164, reqId: again.message || p.reqId, sentAt: Date.now() };
        return answer;
      }
      sayWhy("resend", again);
      stopIfBlocked(again);
      // Refused (request used up or gone): start a fresh one below.
    }
    const res = await ask(sdk.sendOTP({ identifier: phoneE164.replace("+", "") }));
    // "access-token" here = Invisible OTP is on in the panel: no code would ever arrive.
    if (res.type !== "success" || !res.message || res["access-token"]) {
      sayWhy("send", res);
      stopIfBlocked(res);
      throw new ApiError(503, "SMS_UNAVAILABLE");
    }
    pending = { phone: phoneE164, reqId: res.message, sentAt: Date.now() };
    return answer;
  },

  /** The typed code -> our server's code for the same phone. Null: this phone's code didn't come from the widget. */
  async swap(phoneE164: string, typed: string): Promise<string | null> {
    const p = pending;
    if (!p || p.phone !== phoneE164) return null;
    if (p.typed !== typed) {
      p.token = p.serverCode = p.refused = undefined;
      p.typed = typed;
    }
    // MSG91 already said no to this one: don't spend another of its tries on the same code.
    if (p.refused) throw new ApiError(401, "INVALID_OTP");
    // Kept after each step, so "try again" after a lost connection goes on from there.
    if (!p.token) {
      const sdk = await widget();
      const res = await ask(sdk.verifyOTP({ reqId: p.reqId, otp: typed }));
      if (res.type !== "success" || !res.message) {
        p.refused = true;
        throw new ApiError(401, "INVALID_OTP");
      }
      p.token = res.message;
    }
    if (!p.serverCode) {
      const out = await api.post("/v1/auth/otp/widget", {
        anonymous: true,
        body: { phone_e164: phoneE164, access_token: p.token },
      });
      p.serverCode = out.code;
    }
    return p.serverCode;
  },

  forget(): void {
    pending = null;
  },
};
