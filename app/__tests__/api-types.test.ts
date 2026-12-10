/**
 * Compile-time tests: `npm run typecheck` fails if the typed client stops rejecting wrong
 * calls. (@ts-expect-error itself errors when the line below it is NOT an error.)
 */
import { createApiClient } from "../src/api/client";
import { memoryTokenStore } from "../src/auth/tokenStore";

const api = createApiClient({ baseUrl: "http://x", store: memoryTokenStore() });

export async function typeChecks(): Promise<void> {
  const me = await api.get("/v1/me");
  const name: string = me.display_name;
  void name;

  const job = await api.get("/v1/jobs/{job_id}", { path: { job_id: "j1" } });
  void job;

  const otp = await api.post("/v1/auth/otp/request", {
    anonymous: true,
    body: { phone_e164: "+919876543210" },
  });
  const last4: string = otp.phone_last4;
  void last4;

  // @ts-expect-error a path that doesn't exist
  await api.get("/v1/nope");
  // @ts-expect-error GET-only path used with POST
  await api.post("/v1/me");
  // @ts-expect-error missing required path param
  await api.get("/v1/jobs/{job_id}", {});
  // @ts-expect-error wrong body field name
  await api.post("/v1/auth/otp/request", { body: { phone: "+91" } });
  // @ts-expect-error a field the response doesn't have
  void me.password;
}

it("type checks live in this file (run by tsc)", () => {
  expect(typeof typeChecks).toBe("function");
});
