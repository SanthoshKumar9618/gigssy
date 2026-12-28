// Gigssy on Railway (S6): API + worker from one image, Railway Postgres 16 + PostGIS.
// Applied by hand from the repo root:  railway config plan  ->  railway config apply
// Runbook: infra/railway/STAGING_RUNBOOK.md. Railway does not read this file at deploy time.
//
// Secrets are NEVER written here. `preserve()` = "keep the value already typed in Railway";
// the API and worker refuse to start while one is missing or weak (gigssy/config.py, S1).
//
// Checked against docs.railway.com/infrastructure-as-code/reference on 18 Dec 2026. Lines marked
// CHECK are not settled by those docs: read `railway config plan` before the first apply.

import { defineRailway, github, postgres, preserve, project, redis, service } from "railway/iac";

const REPO = "SanthoshKumar9618/gigssy";
const BRANCH = "master"; // staging deploys what is merged to master, never a work branch
const SINGAPORE = "asia-southeast1-eqsg3a"; // no India region; database in the same region (CHECK: key form)

export default defineRailway((ctx) => {
  const production = ctx.environment === "production";

  // Railway's own Postgres image: has PostGIS and can become a failover cluster later (S11).
  // Its version, size and backups are set in the dashboard, not here (not IaC options).
  const db = postgres("postgres");
  // Rate-limit counters shared by all API copies (S7). Nothing in it needs keeping or backups.
  const cache = redis("redis");

  // The same for API and worker. Values that are not secret live here, in git, reviewed.
  const common = {
    APP_ENV: production ? "production" : "staging",
    // Private network, no public port. A Railway `postgresql://` URL is accepted (S1).
    DATABASE_URL: db.env.DATABASE_URL,
    OTP_CHANNEL: "email", // until the SMS DLT registration is approved
    EMAIL_PROVIDER: "msg91",
    SMS_PROVIDER: "msg91",
    PUSH_PROVIDER: "fcm",
    STORAGE_BACKEND: "gcs",
    PAYMENT_GATEWAY: "cashfree",
    CASHFREE_PG_ENV: production ? "production" : "sandbox",
    KYC_PROVIDER: "none", // photo KYC only until Cashfree is set up (K4)
    LOG_FORMAT: "json",
    // Secrets: typed once in the Railway dashboard (service -> Variables), kept by apply.
    JWT_SECRET: preserve(),
    PHONE_PEPPER: preserve(),
    PII_KEY: preserve(),
    CASHFREE_PG_CLIENT_ID: preserve(),
    CASHFREE_PG_CLIENT_SECRET: preserve(),
    MSG91_AUTH_KEY: preserve(),
    MSG91_TEMPLATE_ID: preserve(),
    MSG91_EMAIL_DOMAIN: preserve(),
    MSG91_EMAIL_FROM: preserve(),
    MSG91_EMAIL_FROM_NAME: preserve(),
    MSG91_EMAIL_TEMPLATE_ID: preserve(),
    GCS_BUCKET_PREFIX: preserve(),
    GOOGLE_CREDENTIALS_JSON: preserve(), // service-account key; leave GCS_SIGNER_EMAIL unset
    FCM_PROJECT_ID: preserve(),
    SENTRY_DSN: preserve(), // optional: empty = error tracking off
  };

  const source = github(REPO, { branch: BRANCH, rootDirectory: "backend" });
  const build = {
    builder: "DOCKERFILE",
    dockerfilePath: "Dockerfile", // CHECK: relative to rootDirectory (backend/Dockerfile)
    watchPatterns: ["backend/**"], // app/ or web/ changes don't rebuild the server
  };

  const api = service("api", {
    source,
    build,
    start: "gunicorn gigssy.main:app", // settings in backend/gunicorn.conf.py
    // Runs once per deploy, in the new image, before any new copy starts. If it fails the
    // deploy stops and the old copies keep serving. Only the API runs it (two at once collide).
    preDeploy: "alembic upgrade head",
    // Ready = database answers AND its schema is not behind this code. Railway keeps calling it
    // after the deploy too, and restarts a copy that keeps failing.
    healthcheck: "/readyz",
    healthcheckTimeout: 120,
    replicas: { [SINGAPORE]: 1 }, // one copy: connection budget 74 of 100 (S2, S4)
    domains: [production ? "api.gigssy.com" : "api.staging.gigssy.com"],
    env: {
      ...common,
      WEB_CONCURRENCY: "2",
      REDIS_URL: cache.env.REDIS_URL, // private network; production refuses to start without it
      CORS_ORIGINS: production ? "https://admin.gigssy.com" : "https://admin.staging.gigssy.com",
      PUBLIC_WEB_URL: "https://gigssy.com",
    },
  });

  const worker = service("worker", {
    source,
    build,
    // Waits for the API's migration before it handles events (gigssy/workers/schema_gate.py).
    start: "python -m gigssy.workers",
    replicas: { [SINGAPORE]: 1 },
    env: { ...common },
  });

  return project("gigssy", { resources: [db, cache, api, worker] });
});
