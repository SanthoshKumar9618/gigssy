# Gigssy: development status

**Last updated:** 22 Dec 2026, 10:35 IST · branch `feature/marketplace`, last commit `e0541fc` (S6-S9 + reconciliation fix in `d51e912`), pushed; `master` and `main` match. S10 tools NOT committed. Supabase at `0023`

Keep this file current at the end of every significant task: replace stale lines instead of
only adding. Per-item phase status lives in `docs/BUILD_PHASES.md`; the full how and why
of each step is in `DEVELOPER_GUIDE.md`.

## Where we are

- **S10 load test: tools done 22 Dec 2026, NOT committed; the real run waits for staging (S6) (guide 110).**
  `gigssy/seed_load_users.py`: fake users `+91900003xxxx` + gigs, refuses `APP_ENV=production`. `gigssy/loadtest.py`:
  sign-in paced under the 60/min/IP limit, feed + job details + meta with think time, chat sockets with pings;
  report p50/p95/p99; PASS = feed p95 < 300 ms and no 5xx; refuses any host but staging or this PC.
  Local smoke run (20 users, 1 min, 10 sockets, local DB): sign-in p95 177 ms, feed p95 53 ms, job p95 32 ms,
  chat ping p95 36 ms, 0 errors. Found: on Windows `localhost` adds ~2 s per new socket (IPv6 first); use 127.0.0.1.
  Checks: `tests/test_loadtest.py` **14 passed**; backend **755 passed, 0 failed, 3 skipped** (one clean run); ruff +
  format + mypy + import rules clean. Local DB has 23 load users (`+919000039970`-`9999`) from these runs.
  Errors hit (mine): two full suites overlapped on the local DB and 1-3 tests failed (alone and in one clean run they
  pass); and a status edit silently did nothing because this file is CRLF.
  **GitHub CI failed 22 Dec on `d51e912` (`master`): tests passed, `pip-audit` failed.** New advisory
  GHSA-rr9w-vmjp-9cg9 (CVE-2026-137940) in Pillow 13.0.0: crash in `ImageMath` divide/modulo on a crafted TIFF. Gigssy
  never calls `ImageMath` and accepts only JPEG/PNG/WebP (`media/infra/adapters.py`); no fixed Pillow exists yet.
  Fixed 22 Dec with the owner's OK (NOT committed): `pip-audit --ignore-vuln GHSA-rr9w-vmjp-9cg9` in
  `.github/workflows/backend.yml`, with the reason in a comment. **Remove the skip and upgrade Pillow when a fix ships.**

- **S9 safe retries: code done 18 Dec 2026, NOT committed (guide 109), committed in `d51e912`. Next: S10 (load test on staging; needs S6 first).**
  D12: `POST /v1/jobs` takes `Idempotency-Key`; the key row in `ops.idempotency_keys` (in the schema since 0001, unused
  until now) commits with the gig (`shared/idempotency.py`, `PostJob`), so a retry returns the same gig and no second
  `JobPosted` alert; same key + other body = `422 IDEMPOTENCY_KEY_REUSED`. App (`app/jobs/new.tsx`): keeps the key after
  a lost answer, a new one only after a real rejection; message in 4 languages. D9: payment and KYC webhooks run on a
  worker thread. D13: Razorpay session with a default timeout (3 s / 10 s) and every SDK call through
  `CircuitBreaker("razorpay")` (`shared/resilience.py` `Guarded`). Contract: header + descriptions; types regenerated.
  Checks: `test_safe_retries.py` **9 passed** (incl. two copies racing on one key against the DB: one gig, one alert);
  backend **741 passed, 0 failed, 3 skipped** after the fix below (the 3 need Redis on 6380); ruff + format + mypy + import rules clean;
  app jest **583 passed**, tsc + lint clean; console vitest **184 passed**, tsc + lint clean.
  The 1 failure was NOT from S9 but a real bug, fixed 22 Dec: reconciliation read only the 100 oldest unpaid orders,
  so 100 still waiting (115 leftover test orders here) blocked every newer one. Now it pages through all of them
  (keyset `(created_at, id)`, up to 2,000 per run, `reconcile_stopped_early` warning past that), 2 new tests.
  Not checked: a real Razorpay call (SDK not installed here, no keys).

- **S8 `/v1/meta` cache + ETag: code done 18 Dec 2026, NOT committed (guide 108).**
  `shared/meta_cache.py`: cities, categories with prices and plan kept in Redis 60 s (`meta:catalog:<migration head>`),
  deleted by the 5 admin routes that change prices, categories or the plan (`payments/api/admin_router.py`).
  `ETag` + `Cache-Control: public, no-cache`, `304` when unchanged; the app keeps the last public answer in memory and
  sends `If-None-Match` (`app/src/api/client.ts`). Redis down or no `REDIS_URL` = database as before. Response shape
  unchanged (contract: description only; `schema.d.ts` regenerated in app and web). Nothing per person is cached.
  `tests/conftest.py` now sets `REDIS_URL=""` so the suite never uses Redis.
  Checks: backend **730 passed, 0 failed, 3 skipped** (the 3 need Gigssy's own Redis on 6380); ruff + format + mypy +
  import rules clean; app jest **582 passed**, tsc + lint clean; console vitest **184 passed**, tsc + lint clean.
  The two-copies test ran on the local DB (admin price change on copy one seen by copy two at once).

- **S7 rate limits in Redis: code done 18 Dec 2026, NOT committed (guide 107).** `shared/rate_limit.py`, per minute:
  feed 60, reads 120, writes 30, staff 300 per user; sign-in endpoints 60 and other anonymous 600 per IP; health checks,
  webhooks and CORS preflight never. `429 RATE_LIMITED` + `Retry-After`; app text in en/hi/kn/te (hi/kn/te drafts).
  Redis down = requests pass (30 s pause, `rate_limit_store_down`). Production refuses to start without `REDIS_URL`.
  New package `redis` 8.2.1 (`uv.lock`; pip-audit: no known vulnerabilities). Redis in `docker-compose.yml` on port
  **6380** and in `.railway/railway.ts`. Found: port 6379 on the owner's PC is another project's Redis (`ll-redis`); the
  first test run used it by mistake, so the tests now only use 6380. Error hit: 3 older tests built a "good production"
  setup without `REDIS_URL` and failed the new check; added it to them. Full suite then **714 passed, 0 failed**.
  **Owner, to see S7/S8 live locally:** `docker compose up -d redis`, add `REDIS_URL=redis://localhost:6380/0` to `backend/.env`, restart the API.

- **S6 Railway staging: files done 18 Dec 2026, NOT committed, nothing created on Railway yet (guide 106).**
  Owner chose Railway Postgres 16 in Singapore. `.railway/railway.ts` (Railway Infrastructure as Code; `railway.json`
  is deprecated): services `postgres`, `api` (pre-deploy `alembic upgrade head`, health check `/readyz`,
  `api.staging.gigssy.com`), `worker`; deploys `master`; secrets only as `preserve()`, typed in Railway.
  Runbook with every command: **`infra/railway/STAGING_RUNBOOK.md`** (outside `docs/` so it is in git).
  Code: the worker waits up to 10 min for the API's migration before handling events (`workers/schema_gate.py`,
  5 tests). Google key on Railway: `GOOGLE_CREDENTIALS_JSON`, already in the code since `25dab4a` (11 Dec).
  Found: `SMS_PROVIDER=console` on staging would print phone password-reset codes into the logs; the runbook says msg91.
  Error hit (mine): I wrote a new `shared/google_credentials.py` over the existing one without reading it first;
  `config.py`'s import then failed in the tests. Restored both files from git before any other change.
  Checks (local DB at `0023`): backend **690 passed, 0 failed, 0 skipped**; ruff + format + mypy + import rules
  clean. No API or contract change, no migration, no new package. Not checked: `railway config plan` (3 `CHECK` lines in the file).
  **Owner (deferred 18 Dec and again 22 Dec, "later"; S10 and S11 wait on this):** follow the runbook from step 1; S6 is done only after `/readyz` says ready, a phone works and a backup restore worked.

- **S5 database indexes + daily clean-up: done 18 Dec 2026, committed in `ee6d334` (guide 105). S6 in progress (above).** Migration **`0023_retention_indexes`**: indexes for codes by IP, unpaid orders, refunds by payment,
  sessions by expiry, read inbox by age, handled-event marks by age. Worker job "old rows removed (retention)", daily
  (`gigssy/workers/retention.py`): delivered outbox events 7 days, handled-event marks 30 days, idempotency keys 24 h,
  codes 7 days, sessions 7 days after expiry, read inbox 90 days; batches of 1,000 with `SKIP LOCKED`. Money, ledger,
  webhook, audit and dead-letter rows are never deleted. No API change, no new setting, no new package.
  Checks (local DB at `0023`, applied by the owner): `test_retention.py` **11 passed** (EXPLAIN uses each new index;
  400-day-old money rows stay); backend **685 passed, 0 failed, 0 skipped**; ruff + format + mypy + import rules clean.
  Error hit: the owner's first `alembic upgrade head` did not reach the local DB (still `0022`; pytest's schema guard
  said so); a fresh window with `DB_TARGET` / `DATABASE_URL` removed fixed it. Supabase at `0023` (owner).

- **S4 worker relay: code done 18 Dec 2026, committed in `ecc7e45` (guide 104). S5 done (above).**
  Events are claimed in a short transaction and handled with no transaction open, on 4 threads (`RELAY_THREADS`);
  one job's or order's events stay in order. Short failures retry after growing waits (8 tries, about 3 h), a bug parks
  only its handler, nothing is sent twice (`ops.processed_events`). Worker opens up to 7 connections: deploy = 74 of 100.
  Migration **`0022_outbox_claims_retries`** (after the hosted-KYC `0021`).
  Checks: backend ruff + format + mypy + import rules clean, contract unchanged; backend suite: **673 passed, 1 failed** (local DB at `0022`); the failure was my own exact decimal compare in `test_relay.py`, fixed with `pytest.approx`, and that file then **8 passed**. One run took 6 min instead of 4 because the PC had 0.8 GB RAM free.

- **Face-score limits from the API: code done 18 Dec 2026, committed in `ecc7e45` (guide 103).** `GET /admin/v1/kyc/{id}` sends
  `face_match_limits` (80 / 50 from the domain rule); the console no longer keeps its own copy. Contract re-exported.
  Checks: backend RESULT_LIMITS; console **184 passed**, tsc + lint clean; app tsc clean.

- **KYC consent text `2026-12b`: code done 18 Dec 2026, committed in `ecc7e45` (guide 102).** One notice for DigiLocker and ID
  photos (the old one spoke only of photos). App only + seed scripts; no backend or API change (any version is
  accepted, old consents stay valid history). hi/kn/te wording is a draft for the native-speaker review.
  Checks: app jest **581 passed** (58 suites), tsc + lint clean, Android export OK; backend ruff + format clean.

- **K4 Cashfree adapter, DigiLocker only: code done 18 Dec 2026, committed in `ecc7e45`, NOT tried against Cashfree (no keys;
  guide 101).** Cashfree's public docs show no single hosted page with liveness + face match, so the owner chose
  DigiLocker only for now: every Cashfree result goes to the reviewer queue, never auto-approved. `GET /v1/kyc/status`
  also asks Cashfree while a check is pending (no webhook needed). New settings `CASHFREE_KYC_CLIENT_ID`,
  `CASHFREE_KYC_CLIENT_SECRET`, `CASHFREE_KYC_ENV`, `CASHFREE_KYC_API_VERSION` (in `.env.example`). No migration.
  **Owner:** sandbox keys from Cashfree in `backend/.env` (never in chat), whitelist the IP, register the webhook
  `https://<api>/v1/kyc/webhooks/cashfree`; ask Cashfree about hosted liveness + face match against the DigiLocker
  photo, webhook event names, app-link `redirect_url`, `x-api-version`. Decide whether reviewers may approve a
  DigiLocker-only result (no face to compare).
  Checks: backend **666 passed, 0 failed** (local DB; 12 new tests in `test_cashfree_kyc.py`); ruff + format + mypy clean; contract re-exported, app + web tsc clean.

- **K3 console shows hosted check results: code done 18 Dec 2026, committed in `ecc7e45` (guide 100). K4 done (above).**
  `GET /admin/v1/kyc/{id}` adds `provider`, `submitted_at` and per check `score` + `result_code` (staff only; the
  app's status has no scores). Console: "DigiLocker" queue rows, a check-results table with scores and provider codes,
  why it needs a person, 2 approve ticks, hosted reject reasons. No migration. Contract re-exported, `schema.d.ts`
  regenerated in `app/` and `web/`. **Restart the API** to see it.
  Checks: backend **654 passed, 0 failed** (local DB), ruff + format + mypy clean; console **184 passed** (23 files), tsc + lint clean;
  app tsc clean. One full backend run failed `test_admin_jobs::test_list_filters_and_pages` (KeyError 'items') while
  the console tests ran at the same time; it passed alone and in the clean re-run.

- **K2 hosted KYC in the app: code done 18 Dec 2026, committed in `ecc7e45` (guide 99). Not checked on a phone.
  K3 done (above).**
  KYC screen: consent tick, then "Verify with DigiLocker" (recommended) or "Use ID photos instead" (old form).
  Opens `verify_url` with `expo-web-browser` `openAuthSessionAsync`, back to `<scheme>://kyc/done` (new route
  `app/app/kyc/done.tsx` only reloads the status). Every result comes from `GET /v1/kyc/status`: pending
  (asks again at 2, 3, 5 ... 30 s, then "Check again"), approved, in_review, rejected (reason + "Try again"),
  none (back to the choice). Start errors 503 / 409 / 422 have their own messages; 503 points to photos.
  New package `expo-web-browser` ~58.1.0 (installed with `npx expo install`; plugin added in `app.json`).
  No API change. **Owner, to check on a phone:** the API must be reachable from the phone (the mock page lives on
  it); set `KYC_RETURN_URL` to the app's link (`gigssy-dev://kyc/done` dev build, `exp://<PC-IP>:8081/--/kyc/done`
  Expo Go) or the browser stays open until closed (the app still shows the right result). Consent wording: done as `2026-12b` (above).
  Checks: app jest **580 passed** (58 suites, 20 new tests), tsc + lint clean, Android export OK.

- **K1 hosted KYC backend (DigiLocker + selfie liveness + face match), mock provider: code done 18 Dec 2026,
  committed in `ecc7e45` (guide 98). K2 done (above).**
  Plan K1-K4 (owner chose 18 Dec 2026): K1 backend + mock, K2 app, K3 console shows check results, K4 real Cashfree
  adapter (owner first: confirm with Cashfree that KYC Studio does all three in one hosted flow and matches the face
  against the DigiLocker photo; get sandbox keys). Photo KYC is unchanged and stays as the fallback.
  Migration `0021_hosted_kyc` (local DB done by the owner 18 Dec; **Supabase still at 0020 or older**). New API:
  `POST /v1/kyc/hosted/start`, `POST /v1/kyc/webhooks/{provider}`; `GET /v1/kyc/status` + admin queue/detail have
  `method`, `decided_by`, `checks`. New variables: `KYC_PROVIDER` (local default `mock`, server default `none` =
  start answers 503), `KYC_WEBHOOK_SECRET`, `KYC_RETURN_URL`. Rule: approved only when all three checks pass and
  face score >= 80; clear failures refused with a reason; the rest goes to the reviewer queue.
  Error hit: the first `0021` had several statements in one `op.execute` -> asyncpg "cannot insert multiple commands
  into a prepared statement"; nothing applied (transaction). Fixed with one `op.execute` per statement; checked
  upgrade -> downgrade -> upgrade in a rolled-back transaction before the owner re-ran it.
  Checks: backend **654 passed, 0 failed** (local DB at `0021`), ruff + format + mypy + import rules clean, contract
  re-exported; console **177 passed**, tsc clean; app tsc clean, jest **560 passed** (56 suites; an earlier run alongside other test runs had 1 failure, unnamed, likely a timing flake; the clean re-run passed). Not done: duplicate-identity check
  across accounts (needs a stable provider id, K4), K2-K4.

- **S3 logs: code done 18 Dec 2026, committed in `ecc7e45` (guide 97).**
  JSON log lines on servers with a request id; personal data removed; Sentry off until `SENTRY_DSN` is set; admins
  see whether the worker runs. New: migration `0020_worker_heartbeats`, package `sentry-sdk` (in `uv.lock`),
  variables `LOG_FORMAT`, `SENTRY_DSN`. No API contract change (the KPI response has 2 more numbers).
  Checks: console **177 passed**, tsc + lint clean; backend ruff + format + mypy + import rules clean, contract up to
  date, pip-audit clean; backend suite **624 passed, 0 skipped** (local DB at `0020`).

- **S2 container limits: code done 17 Dec 2026, committed in `ecc7e45` (guide 96).**
  One API process works on 10 requests at a time, opens at most 15 connections (12 + 2 + 1 chat) and checks 2
  passwords at once; the worker opens at most 3. Old + new copies during a deploy: 66 connections. Package versions
  are fixed in `backend/uv.lock` (image and CI use it). Container start-up is in `backend/gunicorn.conf.py`.
  New variables, all optional: `API_THREADS`, `DB_POOL_MAX`, `PASSWORD_HASH_PARALLEL`, `WEB_CONCURRENCY`,
  `DATABASE_DIRECT_URL`. No migration, no API change. After changing packages in `pyproject.toml`: `uv lock` in `backend/`.
  Checks, on the locked versions: backend **600 passed, 0 skipped**, ruff + format + mypy + import rules clean, contract up to
  date, pip-audit finds nothing. **Owner still to do: build and start the image (guide 96).**

- **S1 safe settings for Railway: code done 17 Dec 2026, committed in `ecc7e45` (guide 95).**
  Plan: `docs/SCALE_AND_RAILWAY_PLAN.md` (S1-S11, one per chat; audit in guide 94). On Railway the API and worker
  refuse to start without `APP_ENV=staging|production`. Outside local/test they refuse short or missing secrets,
  missing Razorpay keys and, in production, Razorpay test keys. A plain `postgresql://` URL works. The caller's
  address comes from `X-Real-IP` on Railway (`CLIENT_IP_HEADER`). No migration, no API change; local use is unchanged.
  Checks: backend **589 passed, 0 skipped** (local DB at `0019`, 41 new tests), ruff + format + mypy + import rules
  clean, contract up to date. Nothing deployed: **don't deploy before S1-S5.**
  Owner decides before S6: database on Railway Singapore (recommended) or India hosting.

- **Post a gig, step 2 without typing: done 17 Dec 2026, committed in `96daaac` (guide 93). Time and map selection
  checked by the owner on the phone: works.** App only, no API change. Start time: tap hour, minutes, AM / PM. Hours: − / + and 2, 4, 8, 12,
  with the end time. Place: `react-native-maps` (new package, 1.29.11) shows the pin; "Choose on map" moves
  it or searches an address. The address comes from the pin; only flat, floor or landmark is asked,
  optional. If the phone finds no address, it is asked for. **Bug fixed:** red errors stayed after the
  field was corrected. **Owner, before a store / dev build:** a Google "Maps SDK for Android" key in EAS
  as `GOOGLE_MAPS_API_KEY`. Expo Go needs none. Without it the build hides the map and offers GPS + search.
  Checks: app jest **560 passed** (56 suites), tsc + lint clean, Android export OK, `expo install --check` clean.

- **Four-tab bar, one search for gigs, one category box, back arrows: code done 17 Dec 2026, committed in `fac079f`
  (guide 92). Not checked on a phone. Restart the API** (`GET /v1/jobs` has a new `q`; no migration).
  Bar: Find work, Need help, Chat, Profile. **Bug fixed:** the dock looked for `options.hidden`, but Expo
  Router turns `href: null` into `tabBarItemStyle.display = "none"`, so all six tabs were drawn.
  Removed as duplicates (owner asked): the top Find work / Need help switch, Profile's "Active mode" card,
  the Post a gig tab. Applications is now a page (`/applications`) opened from Find work; "Post a new gig"
  is a button on Need help. Find work search covers title, details, area and category name on the server.
  Post a gig, profile step and edit profile use `CategorySelect` (type or open the list).
  Back: arrow and phone button on Chat / Profile return to your side; on Post a gig they go one step back.
  Checks: app jest **545 passed** (55 suites), tsc + lint clean, Android export OK; backend **548 passed**
  (local DB), ruff + mypy clean; web **173 passed**, tsc clean.

- **App moved to Visual system v3 (light, peach, pill buttons, logo on every page) + Expo warnings fixed:
  code done 17 Dec 2026, committed in `fac079f` (guide 91). Not checked on a phone.** App only, no API change.
  New `AppHeader` (back, title, Gigssy icon; adds the status-bar height) replaces the native headers;
  `HomeHeader` (full logo, alerts, role switch) on Jobs and My gigs; full logo on sign-in, terms and
  profile step. **Bug fixed:** "Before you start" was drawn under the clock (it had no header and no top
  inset). Buttons: pills, readable grey when off, centred on empty pages, `grow` shares a row. Empty gap
  above the bottom bar on ID check / code / post a gig removed (inset was added twice). White tab bar.
  Expo SDK patch updates (expo 58.1.4, react-native 0.88.2, expo-router 58.1.1 and others); `expo-status-bar` added
  to plugins; `expo-notifications` is loaded on first use, so Expo Go no longer prints its two warnings.
  Checks: app jest **538 passed** (53 suites), tsc + lint clean, Android export OK, `expo install --check` clean.
  **Not built from the v3 canvas:** Anek heading font, Nearby map button, gig search and filters, the
  performance screens, round category tiles, two-column ID photos.

- **Full backend suite on the local DB at `0019`: 547 passed, 0 failed, 0 skipped (17 Dec 2026, 4 min 12 s).**
  This covers the DB tests that older entries below call "not run" (plan, email codes, address, cities).
  The first run had 2 failures: (1) `test_schema_matches_doc_4` did not list the three `0016` plan
  tables: list updated; (2) real bug: after paying with free days left, `in_free_period` stayed true, so
  the app and console showed "Free". `paid_cover` now also counts a paid month booked to start later.

- **All-India launch, home city from the phone's location: code done 17 Dec 2026, committed in `fac079f`
  (guide 90).** Migration `0019_all_india_cities`: `lat`/`lng` on `kernel.cities` + 136 cities in all
  36 states and UTs, all live. `/v1/meta.cities` now reads the DB (was hard-coded to Bengaluru). A gig's
  `city_code` is the open city nearest its pin (every gig used to be saved as `BLR`). App: new
  `CityPicker` picks the nearest city from the location (worked out on the phone), or by search (old
  names work too); Profile shows the city name. Privacy, terms, store and console texts updated.
  Supabase and the local DB are both migrated to `0019` (checked 17 Dec 2026).
  Google Maps: city, feed and pins need no key (phone GPS). A key is only needed for a map drawn inside
  the app: not built, `react-native-maps` is not installed.
  Checks: ruff + format + mypy clean; backend no-DB tests **372 passed**, 175 skipped; app jest **533
  passed** (52 suites), tsc + lint clean, Android export OK; web vitest **173 passed**, tsc + lint clean.
  0019's SQL was run up and down on the local DB in a transaction and rolled back. **Not checked on a phone.**

- **Photo upload fixed + optional address: code done 17 Dec 2026, committed in `fac079f` (guide 87).**
  **Bug (owner's phone):** `POST /v1/media/{id}/complete` gave 422 for every photo. Found by reading
  the installed Expo code: its `fetch("file://...")` doesn't decode the Expo Go cache path and
  resolves with a 404 whose body is "File not found"; the app uploaded that text as the photo.
  `uploadPhoto` now takes the bytes from the resizer's base64 (covers avatar, KYC, police, 360°).
  Address: line, city, state, PIN, all optional, any place in India, in the profile step and Edit
  profile; AES-GCM in `identity.users.address_enc`, only its owner sees it, in the data export,
  cleared on erasure. **Migration `0018_profile_address`: run it BEFORE restarting the API**, or every
  account read fails.
  **Email code still not arriving because the saved `backend/.env` has `EMAIL_PROVIDER=console`**, and
  `MSG91_EMAIL_FROM` is not on `MSG91_EMAIL_DOMAIN`.
  Storage: no S3 code or settings exist; photos go to `backend/.local-storage` (local) or GCS.
  Checks: ruff + format + mypy clean; backend no-DB tests **362 passed**, 174 skipped; app jest
  **527 passed** (51 suites), tsc + lint clean, Android export OK; web tsc clean. DB tests not run
  (local DB at `0015`). Photo fix not yet confirmed on the phone.

- **Sign-up and forgot-password flow audited and completed: code done 17 Dec 2026, committed in `fac079f`
  (guide 86).** Flow: name, email, mobile, password, confirm password -> emailed code -> terms ->
  profile step (photo required, name, city, role, skills) -> ID check -> app. The ID check can be
  left with "Do this later" (the server still refuses posting / applying without a verified ID);
  staff review it later. **Bug fixed:** `/v1/auth/signup` saved the default city `BLR`, so
  `profile_complete` was true at once and new accounts never saw the profile step. `city_code` is
  now optional with no default (no migration). Accounts made before this are not asked again.
  Also: resend with a 30 s countdown on sign-up; forgot password asks the new password twice, has
  the countdown, "Change details" for a mistyped email, and resend errors next to the code; the
  wrong-code text no longer says "SMS" (4 languages). New `ProfilePhotoEditor` (shared with Edit
  profile). Contract re-exported, `schema.d.ts` regenerated.
  Checks: ruff + format + mypy clean; backend no-DB tests **356 passed**, 174 skipped; app jest
  **524 passed** (50 suites), tsc + lint clean, Android export OK; web vitest **152 passed**, tsc clean.
  **DB tests not run: local DB is at `0015`, the code needs `0018`.** Not checked on a phone.
  **Owner, for real Gmail codes:** `backend/.env` still has `EMAIL_PROVIDER=console` (the code prints
  in the API terminal). Set `msg91`, and check `MSG91_EMAIL_FROM`: it is on the parent domain, not on
  `MSG91_EMAIL_DOMAIN`. It should be an address on the verified domain. No real email sent yet.

- **Console shell: scrolling, page width, small sidebar, search bar: code done 17 Dec 2026, NOT
  committed (guide 89).** Web only, no API change. All 18 pages share one content width and none is
  wider than the window (measured at 1920, 1280, 1024 and 375 px with a fake API, **not real data**;
  the fake API has no worker-plan answer, so that page was seen only in its error state). Tables
  scroll inside their card with pinned headings; sidebar shrinks to icons (saved per computer);
  Ctrl K search opens pages and searches Users / Jobs. Checks: web vitest **173 passed**
  (23 files), tsc + lint clean, production build OK.

- **Side-by-side KYC and Reports review: code done 17 Dec 2026, committed in `fac079f` (guide 88).** Web
  only, no API change. Queue on the left, one person on the right. KYC keys: J next, K previous,
  O show images, A approve, R reject. J / K never open images (each opening logs `pii.view`).
  **New rule in the console:** Approve works only after all four checks are ticked (console only;
  the API does not enforce it). Reports: Skip, next report after a decision, reviewers read only.
  First page tests for both pages (15 new). Checks: web vitest **167 passed** (23 files), tsc + lint
  clean; looked at in the browser at 1440 px and 375 px with a temporary fake API, **not with real data**.

- **Staff console redesign (look of the "Staff console" design page): code done 15 Dec 2026, NOT
  committed (guide 85).** Web only, no API change. New `web/src/styles/staff.css`, scoped to
  `.staff-theme`, so the public site is unchanged. Light sidebar in 5 groups with live counts,
  Overview with a "Needs attention" list (late queues first) above all 19 KPI tiles, new sign-in
  page, and one heading / tab / table / button / badge style on every console page.
  Checks: web vitest **152 passed** (21 files), tsc + lint clean, production build OK; looked at in
  the browser at 1440 px and 375 px with a temporary fake API (Docker was off), **not with real data**.
  Not built from the design: the bell, charts on Weekly metrics,
  Jobs extra filters / CSV.

- **Email codes through MSG91 (SMS waits for DLT): code done 12 Dec 2026, since committed (guide 84).**
  `OTP_CHANNEL=email` (default): sign-up proves the EMAIL with a 6-digit code
  (`POST /v1/auth/email/code`), the typed mobile is stored encrypted + hashed but unchecked
  (`users.phone_verified = false`) and can't be used by a second account (409 `PHONE_TAKEN` /
  `ACCOUNT_EXISTS`); code sign-in `POST /v1/auth/email/verify`; "forgot password" emails the
  account's address (`channel: "email"` in the reply); the web deletion page takes email + code;
  `/auth/otp/request` answers 503 `SMS_CODES_OFF`; `/v1/meta.auth.code_channel` tells the app.
  A texted code never opens an account whose phone was only typed. Same limits as SMS (3 per
  target / 10 min, 10 per IP / hour, 5 tries, 5 min, only an HMAC of the code stored).
  Migration `0017_email_codes` (users.phone_verified, credentials.email_verified_at,
  otp_challenges.channel). Adapter `Msg91EmailCodeSender` (API checked on docs.msg91.com:
  `POST /api/v5/email/send`, template variable `otp`); `EMAIL_PROVIDER=console` prints
  `[DEV OTP] email a***@...`; production refuses console email when the channel is email.
  App: sign-up, sign-in code card, code screen and forgot password follow the channel (4
  languages). Console: staff code sign-in and `/delete-account` take an email.
  Checks: ruff + format + mypy clean; backend no-DB tests **355 passed** (29 new email-code +
  27 new JWT/role tests); web vitest **145 passed**, tsc + lint clean; app jest **511 passed**
  (48 suites), tsc + lint clean, Android export OK. **DB tests (incl. 3 new email API tests and
  `test_plan.py`) not run: the local Docker DB was not running.**
  **Owner (MSG91 -> Email):** verify a sending domain (DNS), make a template with `{{otp}}`,
  then set in `backend/.env`: `EMAIL_PROVIDER=msg91`, `MSG91_EMAIL_DOMAIN`, `MSG91_EMAIL_FROM`,
  `MSG91_EMAIL_TEMPLATE_ID` (the `MSG91_AUTH_KEY` is the same). Later, after DLT:
  `OTP_CHANNEL=sms` + decide who keeps a number typed by an email-signup account.

- **Worker plan (₹49 + 18% GST a month, admin-changeable; free month; referral month): code
  done 12 Dec 2026, since committed (guide 83).** Owner decisions: the plan replaces the unlock
  fee (browsing/applying free; plan active -> contact unlocks free; no plan -> 402
  `PLAN_REQUIRED`; boosts unchanged); both pay-once 30-day pass and auto-pay (Razorpay
  Subscriptions); nothing is asked during free days (paying opens in the last 5 days, auto-pay's
  first charge is booked for when the free days end); both friends get +30 days when the friend
  finishes a first gig; free month for new users (from sign-up) and existing users (from the
  migration). Migration `0016_worker_plan`: `payments.plan_settings` (one row, admin edits),
  `plan_access` (access_until + auto-pay state), `plan_grants` (every day added, with source),
  orders kind `subscription` + `tax_paise`/`period_days`, ledger `revenue_subscription`.
  API: `GET /v1/me/plan`, `POST /v1/plan/orders`, `GET /v1/plan/orders/{id}`, `POST/DELETE
  /v1/plan/autopay`; admin `GET/PATCH /admin/v1/plan`, `GET /admin/v1/users/{id}/plan`, `POST
  .../plan/grant` (audited). Worker: hourly "plan ending" reminder (inbox, 3 days before).
  Console: "Worker plan" page + plan box on user detail; metrics revenue "+ plan". App: My plan
  screen, unlock screen in plan mode, profile link, invite texts, 52 strings x 4 languages.
  Audit fixes in the same step: exact GST in the ledger (was an 18% guess from the total);
  order grant dispatches on kind and refuses unknown kinds; auto-pay `payment.captured` with an
  invoice is skipped (the subscription event handles it).
  Checks: ruff + format + mypy clean; backend no-DB tests **299 passed** (30 new plan unit
  tests); web vitest **140 passed**, tsc + lint clean; app jest **500 passed** (47 suites), tsc
  + lint clean, Android export OK. The first app run had 12 failures (i18n + unlock-screen
  mocks lacked `usePlan`), fixed. **Backend DB tests (incl. `tests/test_plan.py`) not run: the
  local DB is still at `0015`; owner runs `alembic upgrade head`, then pytest.**
  Not done / known gaps: refunding a plan payment in the console does not take the days back;
  old dead code (`payments/application/use_cases.py`, `ProSubscriberUnlockRule`,
  `PricingEngine`) kept until the owner approves deleting it; auto-pay needs Razorpay keys.
  Tests run the suite in `per_unlock` mode by default (`conftest._pay_per_unlock_by_default`).

- **Railway later (owner, 11 Dec 2026): not deploying now.** Kept one ready piece:
  `gigssy/shared/google_credentials.py` (Google key from `GOOGLE_CREDENTIALS_JSON`, raw or
  base64, written to a mode-600 file at start-up; does nothing when unset), called from
  `get_settings()`; `tests/test_google_credentials.py` 8 passed. NOT done until the owner
  decides: `railway.json` for API + worker, privacy text (Railway + Supabase Mumbai), runbook.

- **Google Play rules (terms, deletion without the app, sign out everywhere): code done 11 Dec
  2026, since committed (guide 82). Readiness list: `docs/PLAY_STORE_READINESS_2026-12-11.md`.**
  Backend: `LEGAL_VERSION = "2026-12"`; `POST /v1/me/legal` stores Terms + Privacy acceptance
  with its version; `/v1/me` has `terms_accepted`; posting and applying refuse with 403
  `TERMS_REQUIRED` until accepted; `/v1/meta.legal` gives the document links. `POST
  /v1/auth/logout-all`. Public `POST /v1/account/deletion-request` (phone + texted code, same
  7-day undo; 404 if no account, never creates one). Real client IP via `TRUSTED_PROXY_HOPS`
  (audit O1; Terraform default 1). Gigs and applications are never deleted (checked every SQL
  DELETE); erasure keeps them without the name and admins still see them (new asserts in
  `test_dpdp`). Web: public `/terms`, `/privacy`, `/delete-account` (texts are drafts:
  `LEGAL_TEXT_REVIEWED = false` shows "Draft" until a lawyer checks them). App: terms screen
  gate before the tabs, links + "Sign out on all phones" in Privacy, 4 languages; Android
  `blockedPermissions` adds storage and "draw over apps" (production manifest checked).
  Test helpers in 14 backend files now accept the terms (`tests/legal_helper.py`).
  Checks: ruff + format + mypy clean; backend no-DB tests **122 passed** (incl. 9 new unit
  tests + contract); web vitest **131 passed**, tsc + lint clean; app jest **488 passed** (46
  suites), tsc + lint clean, Android export OK. **Backend DB tests (incl. 6 new in
  `test_play_store_rules.py`) not run: local DB still at `0014`.** `.expo/types/router.d.ts`
  was patched for `/terms`; `npx expo start` regenerates it the same way.
  **Backend on the local DB (0015, migrated 11 Dec): 431 passed, 0 failed, 0 skipped (2 min 49 s).**
  The first full run found 11 failures, fixed: a turned-off category still took gigs for up to
  5 minutes (cache) -> `SqlCategoryRules.is_active` now reads the DB on every post; the review
  test-account seed tool now accepts the terms; tests updated for the new rules (privacy consent
  present, unknown category -> `CATEGORY_CLOSED`, revoked refresh -> 403 `SESSION_REVOKED`,
  deleted client has no public name in the admin gig list).
  **Owner:** lawyer review of the texts + a real Grievance Officer contact (privacy page says
  privacy@gigssy.com), payments policy decision (P1), MSG91, server, Razorpay, Play account.

- **Categories (21 pilot categories, admin-managed): code done 11 Dec 2026, since committed (guide 81).**
  Migration `0015_more_categories` (+14, no baby care; police check for lifeguard, security
  guard, house cleaning, home cook, handyman; prices ₹49/₹29 unlock, ₹49/₹29 boosts).
  `/v1/meta` now reads categories + unlock price from the DB. Admin API `GET/POST/PATCH
  /admin/v1/categories` (audited); posting in a turned-off category -> `CATEGORY_CLOSED`.
  Console page `/admin/categories`. App icons + colours for the new codes. Contract
  re-exported, `schema.d.ts` regenerated.
  Checks: ruff + format + mypy clean; web vitest **126 passed**, tsc + lint clean; app jest
  **480 passed** (45 suites), tsc + lint clean, Android export OK. Backend DB tests: see the Play rules entry (431 passed).
  **Not done (next step, owner's request):** gigs longer than a day (weekly / monthly pay, up to
  ~1 month) and an optional "applications close at" date and time on posting.

- **Backend audit Day 1 (money safety): code done 11 Dec 2026, since committed (guide 80).**
  Audit list and 7-day plan: `docs/BACKEND_AUDIT_2026-12-11.md`. Fixed P1 (Razorpay event id from
  the `X-Razorpay-Event-Id` header), P6 (`payment_capture: 1`), P2/P3 (every captured payment
  that can't buy anything is refunded in full by payment id and logged), P4 (completing a gig
  closes unpaid applications; unlocks refused with `JOB_CLOSED` on a closed gig). Contract
  re-exported (one optional header), `schema.d.ts` regenerated in app and web.
  Checks: ruff + format + mypy clean; pytest on the local Docker DB **403 passed, 0 skipped**
  (2 min 14 s; incl. 3 new tests in `test_unlocks.py` + `test_razorpay_adapter.py`); app + web tsc
  clean. (A first run right after `docker compose up` skipped 68 DB tests: the DB was still
  starting and each file's 3 s connection check gave up. Run again once the DB is ready.)
  **Next:** owner commits Day 1; then categories (owner's new request: ~20 categories, admin
  category management, longer gigs, optional "applications close at").

- **UI redesign U6 (ID check, police check, report, privacy): done and committed 11 Dec 2026
  (guide 79). This completes the redesign (U1-U6). Owner reported the phone pass done and merged
  it into `master` (`0b1da57`) on 11 Dec 2026.**
  App only, no API change. New `PhotoTile` (dashed camera box -> preview, "Added", Retake;
  gallery link except for the selfie) used by KYC and police. KYC: shield hero, icon per
  photo, privacy promise in a teal strip by the consent, status screens with a big icon,
  Submit in a bottom bar. Police: status icon, three photo tips, "usually within 2 working
  days". Report: tappable coral "Call 112" strip first, reasons as a radio list. Privacy:
  Download -> What you agreed to -> Delete (coral, danger button), icon headers.
  Checks: app jest **466 passed** (45 suites), tsc + lint clean, Android export OK.
  **Next:** implementation is complete; what is left needs the owner's accounts (see "Next step" at the end).

- **UI redesign U5 (applicants, rate, applications, chat, profile, inbox): done and committed 11 Dec
  2026 (guide 78); owner phone check pending.** App only, no API change.
  Applicant card: no pill while waiting, note in a grey bubble, Decline | Accept side by side.
  Rate: big centred avatar, "Rate <name>", 36 px star icons, label under. Applications:
  "Active · n / Past · n", title + pill row, accepted next step in an amber box. Chats: tight
  rows with short time (3:02 pm / Yesterday / 3 Dec), amber unread count, footer note;
  thread header card (avatar, role, "Gig" button), round amber send button, tailed bubbles.
  Profile: stats (gigs done, rating, ratings), icon rows with KYC / skills subtitles.
  Inbox: Today / Earlier groups, icon per alert kind, settings link at the bottom.
  Not built (no API data): pay on application rows, distance on applicants, the no-shows
  count, the gig title in chat rows; "Mark all read" (opening the inbox already marks read).
  Checks: app jest **461 passed** (44 suites), tsc + lint clean, Android export OK.

- **UI redesign U4 (sign-in, code, onboarding, post a gig): done and committed 11 Dec 2026
  (guide 77); owner phone check pending.** App only, no API change.
  Sign-in opens on "+91 mobile number" + Send OTP (sends the code, then opens the code step);
  "Use password or email instead" shows the old password form unchanged. Code step: six
  boxes on one hidden input (paste / SMS autofill work), auto-verify on the 6th digit, "Send a
  new code in 0:30" timer, Verify in a bottom bar; opened directly it still asks for the
  number. Onboarding: intent cards with a line each, language chips, Continue in a bottom
  bar. Post a gig: 3 steps (what · when and where · check and post) with a progress bar,
  a − / + people stepper, Back / Edit, Android back = previous step, per-step checks from the
  same `validatePostJob`. Not built: the design's "Step 2 of 3" on onboarding (no real step 3
  follows). Checks: app jest **455 passed** (44 suites), tsc + lint clean, Android export OK.

- **UI redesign U3 (job detail + unlock): done and committed 11 Dec 2026 (guide 76); owner
  phone check pending.** App only, no API change. Job page: pay as the biggest number,
  three fact tiles (when / where / spots), "How this gig works" with the real unlock price
  from /v1/meta (shown only before applying), and a bottom bar that never scrolls away:
  "I'm interested" + "exact address stays hidden" before applying, "Unlock contact" once
  accepted, nothing on your own gig or while pending. Unlock screen: "<client> accepted
  you" first, what you get with icons, the refund promise apart in teal, the one-time fee on
  its own row. Also: unlock screen no longer crashes if a gig has no start time. Checks: app
  jest **437 passed** (42 suites), tsc + lint clean, Android export OK. Notion row added at commit time.

- **UI redesign U2 (client "My gigs" home): done and committed 11 Dec 2026 (guide 75); owner
  phone check pending.** Backend: `GET /v1/me/jobs` gains `area_label`, `pending` (applications
  waiting for accept/decline) and `unlocked` (contacts unlocked); additive, defaults 0, so old
  apps are unaffected. Contract re-exported, `schema.d.ts` regenerated in app and web. App:
  "Needs your decision" card (open gig with most people waiting, amber "Review applicants"),
  gig cards with filled / to review / unlocked, "No applicants yet" + "Boost this gig" on an
  open gig nobody applied to, gig count per filter; the top "Post a new gig" button moved into
  the empty state (posting is the amber dock tab). Not drawn: applicant avatars (no names in
  this list). Checks: backend **397 passed** (3 min, run alone), ruff + format + mypy clean;
  app jest **434 passed** (42 suites), tsc + lint clean, Android export OK; web **117 passed**,
  tsc + lint clean.
- **Committed and pushed 11 Dec 2026: `ba2ca79`** (U1 + Visual system v2 V1-V4, guide 70-74).
  Claude ran the commit and push at the owner's request.

- **Visual system v2, step V4 (inputs, headers, rows): done 11 Dec 2026, since committed (guide
  74); owner phone check pending. Visual system v2 is now fully applied (V1-V4).** Text fields:
  52 px, radius 14, soft grey outline, 2 px teal while typing, coral on error. Stack headers:
  Space Grotesk titles. Bordered boxes became shadow cards: Profile link rows, Edit profile photo
  box, sign-in card, the other person's chat bubbles. **Fix of a V1 side effect:** unread inbox
  alerts were marked by a teal card border that V1 removed; now a soft teal fill + the "New"
  pill. New `inbox-screen.test.tsx` (2) + 2 input tests. Checks: app jest **428 passed** (42
  suites), tsc + lint clean, Android export OK.
  **Next:** owner phone check of U1 + V1-V4 together, commit, then U2 (client My gigs home).

- **Visual system v2, step V3 (coloured category icons): done 11 Dec 2026, since committed
  (guide 73); owner phone check pending.** `categoryColors` in `tokens.ts` (one soft tile + dark
  icon colour per `kernel.categories` code, unknown codes look like Other), new
  `src/components/CategoryIcon.tsx` (Mic, Truck, Book, PawPrint, Car, Monitor, LayoutGrid),
  `Chip` takes an optional `icon`. Used on the feed's category chips, the job ticket and the job
  detail badges. Checks: app jest **424 passed** (41 suites), tsc + lint clean, Android export OK.
  **Next:** V4 (screen headers, inputs, bordered rows in Profile / inbox), then U2 client home.

- **Visual system v2, step V2 (floating navy tab dock): done 11 Dec 2026, since committed
  (guide 72); owner phone check pending.** New `src/components/FloatingDock.tsx`, used as the
  `tabBar` in `app/(tabs)/_layout.tsx`: rounded navy bar inset from the edges, active tab amber
  with navy text, others light grey-blue, unread counts as amber badges; hidden tabs skipped,
  `tabPress` emitted first so "Post a gig" still opens the form. Tests `floating-dock.test.tsx`
  (6). Checks: app jest **413 passed** (41 suites), tsc + lint clean, Android export OK.
  **Next:** V3 coloured category icons, then V4 (headers, inputs, bordered rows).

- **Visual system v2, step V1 (colours + UI kit): done 11 Dec 2026, since committed (guide 71);
  owner phone check pending.** Source: board "Visual system v2" on the design canvas. Page
  background is now cool light grey `#F3F4F8` with white cards (radius 20, soft shadow, no
  border); `accent` buttons are amber with navy text (the one "move the gig forward" action),
  default buttons dark navy, danger = white with a coral outline; status pills are rounded with
  a dot. Only `tokens.ts`, `Card`, `Button`, `Badge`, `Chip` (+ two small tweaks) changed, so
  every screen picks it up without a layout change. New guard test `visual-system.test.tsx`
  (contrast of every text colour pair >= 4.5:1). Checks: app jest **407 passed** (40 suites),
  tsc + lint clean, Android export OK.
  **Next v2 steps, one per chat:** V2 floating navy tab dock (done, entry above),
  V3 coloured category icons (feed chips + ticket), V4 restyle screen headers / inputs /
  remaining bordered rows (Profile links, inbox rows). Then the screen redesign parts U2-U6.

- **UI redesign U1 (role-aware tabs, feed header, job ticket): code done 10 Dec 2026, NOT
  committed (guide 70); owner phone check pending.** Source: the design canvas "Gigssy UI/UX
  audit and redesign" (claude.ai artifact, page "Phone app"). Worker tabs: Jobs, Applications,
  Chat, Profile; client tabs: My gigs, Post a gig (opens `/jobs/new`), Chat, Profile. "Find work
  / Need help" switch at the top of both home tabs (`RoleSwitch`), alerts bell with unread dot
  (`AlertsButton`), distance moved into a location button + bottom sheet, "Starting soon near
  you · N open", ticket with big pay and a spots-left meter. Not drawn as in the design (no API
  for it): area name, search box. Checks: app jest **389 passed** (39 suites), tsc + lint clean,
  Android export OK. Backend and web unchanged.
  **Redesign plan, one part per chat:** U2 client home (needs-your-decision card, per-gig
  filled / to review / unlocked counts, Boost button), U3 job detail with sticky CTA + unlock
  sheet, U4 sign-in OTP-first + onboarding + post-gig steps, U5 applicants / rate /
  applications / chat / profile / inbox, U6 trust and safety screens (KYC, police check,
  report, privacy).
  **Owner phone check (U1):** as a worker, the bar shows 4 tabs; tap the distance button and
  pick 5 km; tap "Need help": the bar changes to My gigs / Post a gig / Chat / Profile and
  "Post a gig" opens the form with a back button; the bell opens the inbox.

- **F2.6 push to Android phones: code done 10 Dec 2026 (guide 69); real push waits for a
  Firebase project + an EAS build.** App: `expo-notifications` ~58.1.11, `src/lib/push.ts`
  (asks only on "Turn on phone notifications" in Notification settings, quiet re-register on
  each signed-in start, token rotation, tap opens the inbox, clear texts for blocked / Expo Go /
  no Firebase / iPhone later). Backend: `DELETE /v1/me/devices` (own token only, always 204),
  called before sign-out, so a shared phone stops getting the old account's alerts.
  `google-services.json` is optional in `app.config.ts` (local file or EAS file variable
  `GOOGLE_SERVICES_JSON`) and git-ignored. iPhone push needs a server APNs sender (not done).
- **Area label can't carry an address (guide 68.7, 10 Dec 2026):** the public `area_label` was
  free text checked only for length, so a poster could put the door number, street, PIN or a
  phone number there (BR-06 bypass). Server: `area_label_too_exact` + `AREA_TOO_EXACT` (422) on
  `POST /v1/jobs` (new gigs only; old rows untouched). App: same rules on the area field
  (`postJob.ts`), messages in en/kn/hi/te. Shared cases `contracts/area_label_cases.json`.
  Checks: backend **396 passed** (2 min, run alone), ruff + format + mypy clean, contract
  unchanged; app jest **380 passed** (39 suites), tsc + lint clean, Android export OK.
  No maps API key is needed today (owner asked; guide 68.5).
- **Admin console on React Router 7 (guide 68.6, 10 Dec 2026):** `react-router-dom` 6.30.6 ->
  `react-router` 7.18.7 (v7 ships everything from one package); 22 files switch the import, no
  other code change. npm audit no longer lists react-router (it had a high open-redirect/ReDoS
  advisory). Still listed: vite/vitest/esbuild/tinypool (dev and test tools only; their fix is
  vite 8 + vitest 5, a separate upgrade). Web vitest **117 passed**, tsc + lint clean, build OK;
  browser check of public pages, admin->login redirect and the catch-all (staff pages after
  sign-in covered by tests only).
- **Map links use https (guide 68.5, 10 Dec 2026):** iPhone "Open in Maps" used
  `http://maps.apple.com` in `LocationBlock.tsx` and `jobs/new.tsx`; both now call
  `src/lib/maps.ts` `mapsUrl`. Guard test `maps.test.ts` fails on any outside `http://` link.
  App jest **353 passed** (39 suites), tsc + lint clean, Android export OK.
- **Jest timer leak fixed (guide 68.4, 10 Dec 2026):** `invite`, `job-detail-screen`, `pano` tests
  hung after passing (real `QueryClient` without `gcTime: Infinity`); fixed + guard test
  `test-hygiene.test.ts`. App jest **350 passed**, no worker warning; tsc + lint clean.
- **Admin console encodes every id it puts in a URL (guide 68.3, 10 Dec 2026):** ten API calls
  and three in-console links used raw ids; web **117 passed**, tsc + lint clean.
- **Audit leftovers fixed 10 Dec 2026 (guide 68.1, 68.2):** admin user search and admin job
  search treat `%` and `_` literally (`shared/db.py` `like_contains` + `ESCAPE`); production
  refuses `CORS_ORIGINS=*` and any non-https origin (empty is allowed). **Test-run lesson:** two
  runs timed out at random (`statement timeout` on a plain INSERT/SELECT) while other heavy work
  ran on the PC; a count of 17 k rows took 3.9 s then 8 ms. Run the backend suite alone.
- **Checks after all of this (10 Dec 2026, 15:22):** backend **369 passed** (6 min, run alone),
  ruff + format + mypy + import-linter clean, contract up to date; app jest **349 passed** (37
  suites), tsc + lint clean, Android export OK; web **116 passed**, tsc + lint clean.
- **F5.6 Release: config + runbook done 10 Dec 2026 (guide 68); the release itself waits for the
  Expo, Google Play and Apple accounts.** `app/eas.json` submit profiles: `beta` (Play internal
  track + TestFlight) and `production` (Play production, staged rollout from 10%). OTA: one
  channel per build profile, `fingerprint` runtime, check on launch in the background
  (`app.config.ts`). **Bug found and fixed before it shipped:** a bare `eas update` takes the API
  URLs from `app/.env` (localhost) or the code default, not from `eas.json` (that `env` is for
  builds only) -> a release app would crash on launch or talk to the wrong API; and `APP_ENV`
  changes the fingerprint (production `def43253...` vs preview `b8783898...`), so a wrong one
  reaches nobody. New `app/scripts/ota-update.js` (`npm run update:preview|update:production`)
  pins the profile's env, refuses http/Supabase URLs and starts production OTAs at 10%. CI
  (`mobile.yml`) uses it; a tag `app-v*` now submits to testers (`beta`) only. Runbook with every
  command: `app/store/RELEASE_RUNBOOK.md`. Checks: app jest **331 passed** (36 suites, +15 in
  `release-config.test.ts`), tsc + lint clean, Android export OK. Backend and web unchanged.
- **F5.5 Referral codes: done 10 Dec 2026 (guide 67); awaiting owner checks 96-100.** Local test
  DB migrated to `0014` (Claude ran it at the owner's request). Audit after F5.5 (guide 67.2):
  console Orders "paid in this list" counted free credit unlocks as money -> fixed; the two schema
  guard tests now read the migrations folder / list tables by name, so a failure names what
  changed. Checks: backend **364 passed** (7 min), ruff + mypy clean; web 116 passed. Every user gets an 8-character code
  (Profile -> Invite friends: share it, see free unlocks, enter a friend's code once, within 7
  days of joining and before a first finished gig). When the new person finishes their first gig
  (either role), both get **one free contact unlock**. The Unlock screen shows "Use a free unlock
  (n)": a `gateway='credit'` order, `paid` at once, no payment/ledger rows, same `ContactUnlocked`
  event; a BR-12 cancel gives the credit back. Migration `0014_referral_credits` (tables
  `payments.referral_codes`, `referrals`, `unlock_credits`; gateway check allows `credit`),
  `GET/POST /v1/me/referral`, `POST /v1/unlocks/credit`, weekly revenue excludes credits. Checks:
  app jest 316 passed, tsc + lint clean, Android export OK; web 115 passed, tsc + lint clean;
  backend ruff + mypy clean, web lint clean; `0014` applied cleanly to an empty DB (the demo DB below).
  **Possible:** if an earlier `alembic upgrade head` ran with `DB_TARGET=supabase` in that
  window, Supabase may already be at `0014` (harmless; check with `alembic current`).
- **Demo database for client screenshots: 10 Dec 2026 (guide 67.1).** Separate local DB
  `gigssy_demo` (same Docker Postgres, port 5434), filled by `python -m gigssy.seed_demo`
  through the real API: 2 admins, 6 clients, 8 workers, 6 finished gigs over 6 weeks, 5 open
  gigs (applicants, an accepted worker with chat, one URGENT), a cancelled gig with its automatic
  refund, a safety report, a referral that earned 2 free unlocks. The tool refuses any database
  not named `gigssy_demo` on localhost; the shared demo password is in `backend/.env.demo`
  (git-ignored). Admin console screenshots: `Claude outputs/demo-screenshots/` (14 PNGs).
  `.claude/launch.json` has `gigssy-api-demo` (:8092) and `gigssy-web-demo` (:5177).
- **Audit of backend + app + console: 10 Dec 2026 (guide 66).** Fixed: (1) the F5.3 cohort query
  still hit the 3 s `statement_timeout` after the morning rewrite: Postgres JIT (planner expects
  ~1.4 M rows for 13 k real, so it compiles for ~4.5 s). `SET LOCAL jit = off` for the metrics
  reads only: client cohort 3.76 s -> 0.24 s; (2) `/docs`, `/redoc`, `/openapi.json` now only in
  local/test (`docs_urls()` in `main.py`; contract export unchanged); (3) `ruff format` on
  `composition.py`. New test `tests/test_docs_exposure.py`. Checks after the fixes: backend **360
  passed**, ruff + format + mypy + import-linter clean, contract re-exported unchanged. **Still open from the audit:** web
  `react-router-dom` 6.30.6 has a high npm advisory (open redirect / ReDoS; fixed by the v7 upgrade, 68.6), `CORS_ORIGINS=*` isn't refused by the
  production guard (fixed, guide 68.2), admin user search doesn't escape `%`/`_` (fixed, 68.1), a few console calls don't
  `encodeURIComponent` a route id (fixed, 68.3), one Jest test leaks a timer (fixed, 68.4), `http://maps.apple.com` links (fixed, 68.5).
  App npm audit: 24 moderate (test/build tools, `css-what` in react-native-svg); never run
  `npm audit fix --force` (it downgrades Expo to SDK 52). Checked OK: staff auth on every
  `/admin/v1` route, production config guard, JWT pinned + audience, OTP/login rate limits,
  parameterised SQL, no PII in logs, upload limits + path checks, webhook signature, SecureStore.
- **Admin console works on phones and narrow windows: 9 Dec 2026 (guide 66).** Under 900 px the
  sidebar becomes a top bar with a Menu button (closes after picking a page); wide tables scroll
  inside their card (`.card { overflow-x: auto }`, `.admin-main { min-width: 0 }`); public header
  wraps and fits 375 px. `Layout.tsx`, `global.css`, test `Layout.test.tsx`. Signed-in admin pages
  were **not** checked in a browser at phone width (needs a staff sign-in in the browser pane).
- **Backend B0-B4 done**; B5 code done (MSG91, GCS, FCM, Razorpay adapters, boosts,
  admin-managed prices, Terraform written). Real use waits for those outside accounts.
- **Frontend F0: phone sign-in works** (owner, 4 Dec 2026). Still open for sign-off:
  1. Everything up to F5.6, F2.6 push and audit 68.1-68.7 committed and pushed in `54324f4`
     (10 Dec 2026).
  2. No EAS build yet (needs `eas init` with your Expo account). Not required for F0 sign-off;
     Expo Go is enough until Razorpay/push need a dev build.
  F0 as doc 10 defines it ("Expo project with design tokens + generated API client, EAS
  profiles; admin shell with staff login") is all in the code. The admin pages for jobs,
  police checks, dead letters and prices are **F2-F5** in `docs/BUILD_PHASES.md`, not F0.
- **Frontend F1 Onboarding & KYC: DONE (owner signed off 4 Dec 2026, ~08:00, after the phone test).**
  Part 1 (guide 34): `PATCH /v1/me` + `profile_complete`; onboarding gated in the tabs;
  edit profile + skills; admin `/admin/users` search + detail.
  Part 2 (guide 35): KYC works from a phone in local dev (`DiskObjectStore`, signed
  `/v1/dev-storage/...` links, files in `backend/.local-storage/`); KYC consent + upload
  progress + reason texts + "Submit again" / "Check again"; `KycDecided` -> inbox + push.
  Part 2.1 (guide 35.1): the backend refuses KYC without an active `kyc_processing`
  consent (`422 KYC_CONSENT_REQUIRED`).
  Part 3 (guide 36): profile photo. `PUT/DELETE /v1/me/avatar`, `avatar_url` on `/v1/me`
  and public profiles; app Edit profile "Take/Choose photo" + "Remove", photo on Profile.
  Committed.
- **F2.1 Feed and F2.2 Job detail: code + tests done (4 Dec 2026, guides 37-38), both
  awaiting the owner's phone check.** F2.1: filters, cursor paging, honest states, poster
  photo (feed items carry `client_id`). F2.2: detail with poster photo and police badge,
  optional note, and a reason card with the fix for every refusal (new codes `OWN_JOB`,
  `ALREADY_APPLIED`, `JOB_NOT_OPEN`; contract unchanged). Owner asked for F2.2 in the same
  chat as F2.1 ("if F2.1 is done go to next").
- **F5.4 part 2 (every screen) + Telugu: done 10 Dec 2026 (guide 65).** Every remaining screen,
  component and wording helper now reads from `app/src/i18n` (auth, onboarding, gig detail/new/posted,
  applicants, applications, chats + thread, unlock, boost, KYC, police check, privacy, alert settings,
  inbox, blocked, rate, report, 360° photo, edit profile, header titles, password eye). Owner asked
  mid-step for **Telugu**: new `te.ts`, fourth choice తెలుగు on the Language card (1.3x line height).
  Helpers in `src/lib/*.ts` return keys or call `translate()` at call time, so a language switch
  shows on the next render. The KYC consent shown is translated; the recorded consent version still
  refers to the English `KYC_CONSENT_TEXT` (kept as the legal reference). Also fixed: the F5.3
  weekly/cohort metrics SQL hit the 3 s `statement_timeout` on a busy local DB (one LEFT JOIN per
  metric over every week); rewritten as one grouped pass per table (52 weeks: 0.23-0.71 s).
  Checks: app jest 308 passed (34 suites; i18n test now 11, incl. Telugu), tsc + lint clean,
  Android export OK; backend 358 passed, ruff + mypy clean. **The kn/hi/te text is a developer
  draft: native speakers must review it before release.** Sample names (e.g. the signup
  placeholder) stay as they are.
- **F5.4 Kannada + Hindi, part 1 (setup + main screens): done 10 Dec 2026 (guide 64).**
  `app/src/i18n/`: `en.ts` (source of truth), `kn.ts`, `hi.ts` (typed `Strings`: tsc fails on a
  missing key), `index.tsx` (`LanguageProvider`, `useT()`, `translate()` for code outside React,
  saved in SecureStore `gigssy.language`, default English). No new package. Profile tab (and the
  signed-out profile) has a **Language** card: English / ಕನ್ನಡ / हिन्दी, each in its own script,
  read out as "ಕನ್ನಡ, Kannada". Translated: tab bar, Profile, Feed, loading/error/offline views,
  and all 46 server error messages (`friendlyMessage`). `Text` gives Kannada 1.3x and Hindi 1.25x
  line height so vowel signs aren't clipped. KYC badge now says "ID check in review" etc. instead
  of the raw `in_review`. Gig titles, chats and names stay as people wrote them.
  Tests: `__tests__/i18n.test.tsx` (10: every key in every language, same `{placeholders}`, really
  in the script, switching + remembering, saved value on start, unknown value ignored, Hindi feed,
  taller Kannada lines). App 307 passed, tsc + lint clean, Android export OK.
  The rest was finished in part 2 (entry above).
- **F5.3 Daily ops view + cohort export: done 9 Dec 2026 (guide 63).**
  KPI page gets a **Money** group: refunds waiting (+ oldest), refunds failed, and "paid, not
  unlocked > 10 min" (stuck unlocks), each linking to its queue. New admin-only
  `GET /admin/v1/metrics/weekly?weeks=4..52` (`admin/infra/metrics.py`): per IST week (Mon-Sun)
  new workers/clients, gigs, applications, hires, unlocks, unlock-to-hire, median response
  (apply -> accept/decline), no-show rate (counted ÷ completed + no-show, by gig end), revenue;
  plus freelancer and client signup cohorts (weeks 1-4 active %, null until the week is over).
  Console `/admin/metrics` (Weekly metrics): tables, "N of 8 full weeks" badge (seed goal),
  definitions, and Weekly / Cohorts CSV downloads (oldest first, rupees, formula-safe, UTF-8
  BOM). Counts only, no personal data. Path is `/metrics`, not `/reports` (Safety owns that).
  Tests: backend `test_admin_metrics.py` (3: planted data, exact weekly deltas; cohort; 403/422 +
  money KPIs); web `metrics/logic.test.ts` (7) + `metrics/MetricsPage.test.tsx` (6) + a Money
  KPI UI test. Web 115 passed, tsc + lint clean.
  Debugged: the test's backdated job broke the DB rule "a gig ends after it starts"
  (moved both dates); `safety.strikes.id` has no DB default (the test gives one).
- **F5.2 Admin prices page: done 9 Dec 2026 (guide 62).** Console `/admin/prices`: tabs for
  contact unlock, URGENT boost and wider reach; every category (from `/v1/meta`) with its price
  now, since when, and any scheduled change ("Not priced" when none). Admins change one category
  or all, now or on a date (up to 90 days), with a reason for the audit log; the form shows the
  exact sentence of what will happen before saving and mirrors the server limits (₹1-₹1,000).
  A category with a scheduled change must have it cancelled first (with a reason). Support
  staff can read, not change. `GET /admin/v1/prices` now has a typed response in the contract.
  Tests: web `prices/logic.test.ts` (9) + `prices/PricesPage.test.tsx` (6 UI); web 101 passed,
  tsc + lint clean; backend price + contract + boost tests pass.
- **F5.1 Boost / URGENT in the app: code done 9 Dec 2026 (guide 61); paying waits for Razorpay.**
  New `GET /v1/jobs/{job_id}/boost-options` (job owner only, 404 for others): each tier's price,
  whether it can be bought now and why not (`active`, `pending`, `not_open`, `starts_too_late`,
  `too_short`, `no_price`), when a running boost ends, and an unpaid order to resume. App: the
  owner's gig page has a "Need people faster?" card with "Urgent until 18:30"-style badges; the new
  screen `boost/[jobId]` shows both tiers and buys with one idempotency key per tier (a retry is
  the same order), polls `GET /v1/boosts/{id}`, and shows on / pending / honest errors. Checkout
  still refuses until Razorpay + the EAS build exist, so nothing is ever charged by mistake.
  Tests: backend `test_boost_options_tell_the_client_what_can_be_bought_now`; app `boost.test.tsx`
  (12: helpers + screen). App 297 passed, tsc + lint clean, Android export OK.
- **F4.8 Store prep: the code part done 9 Dec 2026 (guide 60); the build part waits for your Expo account.**
  Permissions cut to what the app uses (no microphone, background location, Face ID or motion);
  each permission text names every real use; iOS privacy manifest (no tracking + required-reason
  APIs) and `ITSAppUsesNonExemptEncryption: false`. Icons/splash measured: OK for both stores.
  `app/store/STORE_LISTING.md`: store text, Play Data safety and Apple privacy answers taken from
  the code, content rating, screenshot sizes + shot list, and the blockers (B1-B6). New test
  `store-config.test.ts` (8 checks). App: 285 passed, tsc + lint clean, Android export OK.
  **Not done (needs you):** `eas init` + development build, the privacy policy URL, the account
  deletion web page (Play rule), screenshots from a preview build.
- **F4.7 Admin no-shows, deletions, KPIs: code + tests done 9 Dec 2026 (guide 59), awaiting the owner's check.**
  No-shows page: counted / voided lists, an admin voids a disputed no-show with a note (audited);
  it stops counting and ends the apply ban if fewer than 2 remain; the worker gets an inbox item.
  Deletions page: DPDP tracker with undo-window countdown, modules not done, Stuck tab and the
  Dead letters fix. KPI page: grouped (marketplace, trust, safety, privacy), each number opens
  its queue, amber/red edge when it misses its target, "none waiting" for an empty queue.
  Migration `0013_no_show_disputes`. Schema check: `/readyz` is 503 with the fix when the DB is
  behind the code, the API prints the schema state at startup, and pytest stops with
  "run alembic upgrade head" instead of 3 confusing failures (what happened on 9 Dec).
  Tests: backend unit + API integration on the local DB; web unit (logic) + UI tests that render
  each page with only the network faked (`@testing-library/react` + `jsdom`, dev only).
- **F4.6 Admin reports + police checks: code + tests done 6 Dec 2026 (guide 58), awaiting the owner's check.**
  New console page Police checks (audited 60 s certificate view, clear with a date, reject with a note).
  Reports: Open / Warned or suspended / Dismissed tabs, filter by user, "still hidden" notice; admins
  suspend and reinstate on the user page. The person now gets an inbox alert for a police decision.
  Bugs fixed: a timed suspension of an auto-hidden user never ended; a dismissed report left the user
  hidden with no way back in the console; the user page counted everybody's jobs; disabled console
  buttons looked clickable. No migration.
  Checks: backend 346 passed, ruff + mypy clean; web 66 passed; app 277 passed; tsc + lint clean; Android
  export OK. Tried in a browser on the local DB without the worker (clear, reject, dismiss, reinstate);
  a staff suspension, reviewer-only view and the alert on a phone were not tried by hand.
- **F4.5 Polish pass: code + tests done 6 Dec 2026 (guide 57), awaiting the owner's phone check.
  App only, no API change, no new package.** Offline banner above the content of every screen (`Connectivity`: judged
  from real requests + a `/healthz` check every 8 s while down; refetches when back). Loaded data and
  half-filled forms survive a failed refresh (`failedToLoad`; a 403/404 still replaces them). Unlock
  shows an error, not "Pay", when the gig didn't load. Accessibility: text contrast at least 4.5:1
  (teal and faint grey are darker), real 48 dp targets, text up to 200%, headings and alerts for
  screen readers, buttons no longer nested in the application cards. Tickets show the pay unit and
  the client's rating. Checks: app Jest 277 passed (31 suites), tsc, lint, Android export OK.
  Not checked: how it looks at large text and with TalkBack/VoiceOver on a real phone.
- **F4.4 Privacy: code + tests done 6 Dec 2026 (guide 56), awaiting the owner's phone check.
  App only, no API change.** Profile -> Privacy & your data (`/privacy`): consents on record
  (agreed/withdrawn, date, notice version) with Withdraw for the optional ones; "Download my data"
  (`GET /v1/me/data-export`) opens the phone's share sheet; "Delete my account" needs DELETE typed,
  then shows the erase date and "Undo: keep my account" (7 days, also after signing in again).
  Checks: app Jest 243 passed (30 suites), tsc, lint and Android export OK; `test_dpdp.py` 4 passed.
  Limits: the export is shared as JSON text, not a file (a file needs `expo-file-system` +
  `expo-sharing`, not installed), so a very large export may not fit Android's share sheet. After
  reopening the screen the exact erase date isn't shown (`/v1/me` only has the status).
- **F4.3 Police verification: code + tests done 6 Dec 2026 (guide 55), awaiting the owner's
  phone check. App only, no API change.** Profile -> Police verification (`/police-check`):
  status (not started / in review / verified until <date> / not accepted / expired), warning
  30 days before expiry with a renew upload, certificate photo (camera or gallery, 2000 px so the
  text stays readable) -> `uploadPhoto(..., "police_certificate")` -> `POST /v1/police-checks`;
  409 = already in review, explained. Apply gate on flagged categories: "Get police verified"
  opens the screen; "being checked" while a request is open (the profile badge only changes when
  a reviewer decides, so the job page also reads `/police-checks/me`); "expired" asks to renew.
  Not done: PDF upload (needs `expo-document-picker`, not installed; photos only for now).
- **F4.2 Report and block: code + tests done 6 Dec 2026 (guide 54), awaiting the owner's phone
  check.** Backend: Safety's `hidden_from(user)` (blocked either way) is passed by the
  composition root to Jobs (feed, applicant list) and Chat (chat list), so blocked people
  disappear from BOTH sides; Jobs/Chat never read `safety.blocks` themselves. Test
  `test_blocked_people_disappear_from_both_sides`. Contract re-exported (one docstring) +
  `gen:api` in app and web. App: "Report or block" on the gig's Posted-by card, each applicant
  card and the chat header -> `/report/[userId]` (reason chips, details, "Also block" on by
  default, separate Block with confirm, 112 line); new-gig and boost alerts also skip people
  blocked either way (`notifications.hidden_from`, test `test_no_gig_alert_across_a_block_either_way`);
  Profile -> Blocked people (`/blocked`,
  Unblock with confirm); every list refetched after a block. Error hit: the contract test
  failed after the docstring change; fixed by `python -m gigssy.openapi_export` + `gen:api`.
- **F4.1 Finish a gig + "Rate your gig": code + tests done 6 Dec 2026 (guide 53), awaiting the
  owner's phone check. App only, no API change.** Client: "Mark gig as done" asks first (open
  with a worker / filled / in progress); "Didn't show up" on an accepted worker from start
  + 30 min (BR-14) with a confirm that explains the penalty, and a hint until then. Both sides:
  "How did it go?" card on a completed gig while ratings are pending; new screen `/rate/[jobId]`
  (stars 1-5 + optional comment <= 500, one card per person, ALREADY_RATED / 72 h closed shown
  plainly); the inbox's `rate_gig` item opens it. Files: `src/lib/finishGig.ts`,
  `app/rate/[jobId].tsx`, `usePendingRatings` in queries, `ApplicantCard`, `jobs/[id].tsx`,
  `notifications.ts`, `_layout.tsx`; tests `finish-gig.test.tsx` (+ mock in job-detail test).
  Note: only workers who UNLOCKED become `completed` on the server; an accepted-but-unpaid
  worker can't be rated (server rule, unchanged).
- **F3.7 F3 exit test: Part A (chat) NOT run on phones yet. Part B (₹1 unlock + refund) is
  BLOCKED on Razorpay test keys.** Automated checks for Part A (6 Dec 2026, local DB):
  backend `test_chat.py` 7 passed (X1 live delivery + ack + read, X2 masking, X3 same
  `client_msg_id` = one message, bad token -> 4401); app `chat-socket.test.ts` +
  `chat.test.tsx` 17 passed (reconnect backoff, fresh token after 4401, heartbeat, ack/REST
  fallback, push dedupe, retry with same id). One run of 10 had 1 failing test that did not
  come back in 9 reruns (cause unknown; watch for it). Not covered by tests, phones only:
  real network drops, AppState background/foreground (X4), API restart over Wi-Fi (X5),
  React Native's own WebSocket. Checked (no values
  printed): local `PAYMENT_GATEWAY` resolves to `fake`, `RAZORPAY_KEY_SECRET` is not set, the
  `razorpay` SDK is not installed, and the app's `openCheckout` refuses on purpose until an EAS
  build with `react-native-razorpay` exists. Pre-flight: backend 341, app Jest 216, web 59 passed;
  ruff, mypy, tsc, lint clean.
- **F3.6 Admin refunds + dead letters: done 6 Dec 2026 (guide 51).** Orders page: admins get
  "Refund…" on a paid order (amount in rupees up to what is left, reason, audit note) =
  step 1; Refunds page: a different admin approves (step 2), new "Approved, sending" filter,
  Retry on failed refunds, reviewers see but can't act. New Dead letters page
  (`/admin/dead-letters`, open/all, admin Replay with confirm, 409 = failed again). Backend:
  `admin_read.orders` now also returns `payment_id` + `refundable_paise` (read-only, dict, no
  contract change; test in `test_refunds.py`).
- **F3.5 Admin orders & payments: done 6 Dec 2026 (guide 50), web only, no API change.**
  New pages Orders (`/admin/orders`, status chips + user id filter in the URL, paid total) and
  Webhook log (`/admin/webhooks`, problems only / all); "Unlocks (as a worker)" section on the
  user page. Logic in `web/src/pages/payments/logic.ts` (tested). The API returns plain dicts
  for these three endpoints, so the row types are written by hand in `web/src/api/types.ts`.
- **F3.4 Live chat (WebSocket): code + tests done (6 Dec 2026, guide 49), awaiting the
  owner's two-phone check.** App only. The old `src/hooks/useChatSocket.ts` (never used,
  never sent the auth frame, so the server would have closed it) is replaced by
  `src/realtime/chatSocket.ts` (token in the first frame, backoff 1-30 s with jitter, 4401 ->
  fresh token, ping 25 s / pong 10 s, ack-matched sends) and `ChatSocketProvider` (signed in +
  foreground only, closes in background, catch-up refetch on every "ready", pushed messages
  merged once by message_id). Thread sends over the socket, falls back to REST with the same
  `client_msg_id`; polling runs only while the socket is down. `api.socketToken()` added.
  Jest 216 passed, tsc + lint clean, Android export OK.
- **F3.3 Chat list + thread: code + tests done (6 Dec 2026, guide 48), awaiting the owner's
  phone check.** App only (REST polling stays; live socket is F3.4). `src/lib/chatOutbox.ts`:
  per-message `client_msg_id` kept through retry (before: a new id per attempt, so a retry
  could post twice), pending rows merged with server rows without doubles, mask detection,
  unread badge. Thread: Sending… / Sent / "Not sent. Tap to retry", masked-contact note with
  "Unlock contact" for the worker only, empty state. List: avatar, role, bold unread. Chat
  tab badge with total unread. Jest 206 passed, tsc + lint clean, Android export OK.
- **F3.2 Location block + 360°: code + tests done (6 Dec 2026, guide 47), awaiting the
  owner's phone check.** App only. `usePano` (signed link, refreshed every 4 min), new
  `pano/[jobId].tsx` viewer (drag sideways; `PANO_LOCKED` explained), `PanoManager` on the
  client's live gig (add/replace from the gallery as `job_360` at 4096 px, view, remove with
  confirm), `LocationBlock` takes `hasPano` + `onOpenPano` (button only after unlock and only
  if a photo exists), unlock contact card and the "gig posted" screen point to it.
  Jest **199 passed**; the flaky test was `feed-screen` going over Jest's 5 s default under
  parallel load: `testTimeout` 15000 in `app/package.json`. Note: typed routes regenerate
  only when `expo start` runs; a new screen fails `tsc` until then.
- **F3.1 Unlock screen: code + tests done (4 Dec 2026, guide 46), awaiting the owner's phone
  check; real payment 🔒 Razorpay keys + app build.** App only. Price from the category's
  `unlock_paise` before paying (order amount wins once created), "what you get" list,
  polling while the bank confirms, clear messages for checkout not switched on /
  `PAYMENT_UNAVAILABLE` / `NOT_ACCEPTED` / `PRICE_NOT_SET`, `ALREADY_UNLOCKED` treated as
  success, contact card after unlock (photo, name, badges, exact address, chat). No phone
  number: no API reveals it (PII), chat is the contact channel. Jest 172 passed (one
  unexplained single failure in one run, not reproduced in three reruns: watch for a flaky test).
- **F2 Marketplace: DONE (owner, 4 Dec 2026: "f2 completed").** F2.1-F2.9 signed off; F2.6 phone push still 🔒 Firebase.
- **F2.9 F2 exit test: prepared 4 Dec 2026, run by the owner (script under "Next steps").**
  Pre-checks done: backend **293 passed with Docker up** (first DB run since F2.2), ruff +
  mypy clean, app Jest 156, web Vitest 49. Fixed on the way: `test_create_account` reused a
  fixed email the local DB already held (now unique per run); two ruff E501 lines in
  `passwords.py` (shared with the "Supabase auth errors" session, which also edits
  `config.py`, `passwords.py`, `main.py`). **Bug found in F2.6:** the settings screen said
  "nearby" follows the phone; the server alerts only people with a saved alert spot. The
  screen now says "Not set yet: no new-gig alerts until you set a spot".
- **F2.8 Admin user detail: code done (4 Dec 2026, guide 44), awaiting the owner's browser
  check.** Web only. New "Posted jobs (as a client)" section (`/admin/v1/jobs?client_id=`,
  newest 50, total from status counts); applications now link to the job and use status
  colours. Vitest 49 passed, tsc + lint clean.
- **F2.7 Admin Jobs page: code + tests done (4 Dec 2026, guide 43), awaiting the owner's
  browser check.** Web only (API B2d existed). `/admin/jobs`: status chips with counts,
  title/area search (both in the URL), cursor "Load more". `/admin/jobs/:jobId`: gig facts,
  applicants, status history, staff actions, admin-only cancel with a 5-300 character reason
  (audited `job.cancel` by the server). Vitest 48 passed, tsc + lint clean.
- **F2.6 Notifications: inbox + settings done in code (4 Dec 2026, guide 42); phone push
  still blocked 🔒.** App only. `src/lib/notifications.ts` `inboxTarget` maps every inbox
  type to its screen (accepted -> unlock, KYC, profile for account warnings; nothing to open
  -> card not tappable). New `notification-settings.tsx` (job alerts on/off, radius, alert
  location fixed/follow, quiet hours) on `GET/PUT /v1/me/notification-prefs`; linked from the
  inbox and Profile. **Not done: push permission + `POST /v1/me/devices`**: needs
  `expo-notifications` (not installed) plus Firebase `google-services.json` and a dev build;
  the screen says so honestly. Jest 156 passed.
- **F2.5 Applications tracker (freelancer): code + tests done (4 Dec 2026, guide 41),
  awaiting the owner's phone check.** App only. `src/lib/myApplications.ts` maps status +
  job status to a label (applied, accepted, unlocked, declined, withdrawn, expired, gig
  cancelled, ...); Active/Past filter, withdraw with confirm, "Unlock contact" on accepted,
  card opens the gig. Jest 149 passed, tsc + lint clean.
- **F2.4 Client side of applications: code + tests done (4 Dec 2026, guide 40), awaiting
  the owner's phone check.** App only (API already had list/accept/decline/cancel). Applicant
  card with photo, rating, gigs done, badges, note; pending first; slots counter; Accept
  hidden when full/not open; decline asks first; `SLOTS_FULL` refreshes; cancel needs a
  reason (sent as `reason`). Jest 142 passed, tsc + lint clean, Android export OK.
- **F2.3 Post a job + My posts: done (4 Dec 2026, guide 39), owner phone check passed.** App only (no backend or contract change). Shared rules in
  `src/lib/postJob.ts` (same limits as `PostJobBody`), visible map pin with "Pin my exact
  spot" + "Check in Maps", optional pay note, success screen `jobs/posted.tsx`, My posts
  status labels + Active/Past/All filter. Jest 134 passed, tsc + lint clean.
- **Databases (9 Dec 2026):** local Docker at `0013_no_show_disputes` (head). Supabase: the
  owner reported `0013` on 9 Dec; check with `alembic current` in a Supabase window.
  Lesson: a window with `$env:DATABASE_URL` set sends Alembic to that database even when
  `DB_TARGET=local`; use a fresh window for local work.

## Commits

- `54324f4` (10 Dec 2026, pushed to `origin/feature/marketplace`): F4.7-F5.6, F2.6 push, audit
  fixes 68.1-68.7 (search escaping, CORS guard, encoded console ids, Jest timer leak, https map
  links, React Router 7, area-label guard), migrations `0013` + `0014`. Tests at commit time:
  backend **396**, app **380**, web **117** passed. `Claude outputs/` (personal PDFs,
  screenshots) is git-ignored. Claude ran this commit and push at the owner's request.
- `f880f8e` (9 Dec 2026): F3-F4.6.
- 10 Dec 2026: `feature/marketplace` merged into `master` (owner's choice: `master` is the one main
  line; `main` was fast-forwarded to the same commit so the two can't drift). Merged locally in a
  separate worktree and pushed (no `gh` CLI on this PC), so the working folder kept another
  session's uncommitted app tab redesign untouched; that work is NOT in the merge.
- CI fixed in the same commit: backend and web ran on pushes to `main`, mobile on `master`; all
  three now run on `master` (and on `contracts/**` changes). The deploy jobs are skipped, not
  failed, until the accounts exist: backend `build-and-deploy` needs repository variables
  `GCP_PROJECT`, `WIF_PROVIDER`, `DEPLOY_SA`; mobile `ship` needs secret `EXPO_TOKEN` + variable
  `EXPO_READY=true`. Backend CI upgrades pip first (pip-audit flags pip < 26.2; local venv pip
  24.2 too: `python -m pip install --upgrade pip`). Local CI dry run: backend 396 passed, 92%
  coverage (gate 80%), import-linter + strict mypy clean; app/web generated types match.

## Next steps (owner runs these by hand, in order)

0. Design check on the phone: stop Expo (Ctrl+C), then
   `cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\app; npx expo start -c`, and look at every page.
1. Start Docker Desktop, then `docker compose up -d db` (in `D:\Gigssy_Architecture_Bundle\gigssy_bundle`).
   With `backend/.env` pointing at the local DB (port 5434, never Supabase) and nothing in
   `$env:DATABASE_URL`, run `alembic upgrade head` (applies `0016_worker_plan`,
   `0017_email_codes` and `0018_profile_address`), then the backend tests (command in `CLAUDE.md`). Expect 0 failed, 0 skipped.
2. Commit the worker plan + email codes on `feature/marketplace`. Supabase: `alembic upgrade
   head` for `0017` and `0018` too (it already has `0016`).
3. MSG91 Email set-up (see the email codes entry), restart the API, then phone check: sign up
   with an email code, sign in with an email code, forgot password by email; My plan screen;
   console "Worker plan" page and staff sign-in by email code.

**Phone check (owner), after restarting the API (both steps changed the backend):**

F2.1 Feed tab:
1. Tickets show distance ("Indiranagar • 1.2 km") and the poster's photo (initials if none).
2. Category chip, then "Within 2 km" / "Within 25 km": the list changes; an empty result
   offers "Show all categories" or "Look within 25 km".
3. Pull down: it reloads. With more than 20 gigs in range, "Load more" adds 20; at the end
   "That's every open gig within N km".
4. Stop the API and pull down: tickets stay, red "Couldn't refresh" line.
5. Location off for Gigssy: "Location is off for Gigssy" with "Allow location" / "Open settings".

F2.2 Job detail (tap a ticket), best with two accounts (A posts, B applies):
6. B sees pay with unit ("per day"), time, area with a lock (no address), "1 of 2 slots left",
   the poster's photo, "ID verified", "Police check needed" on tuition-type gigs.
7. B types a note and taps "I'm interested": "Application sent"; A sees the note in Applicants.
8. B taps the same gig again: "Your application" with status + Withdraw (no second button).
9. A opens their own gig: Applicants list, no "I'm interested".
10. An unverified account (KYC not done) sees "Verify your ID to apply" -> KYC screen.
11. A full gig (accept the last slot first) shows "All slots are taken" -> "Find other gigs".
F2.3 Post a gig (Post tab -> "Post a new gig"):
12. Leave everything empty and tap "Publish gig": every field shows its own message.
13. Stand at the place, tap "Pin my exact spot", then "Check in Maps": Maps opens on that spot.
14. Fill in a gig for later today and publish: the "Your gig is live" screen shows; Back can't re-post.
15. "View gig" opens it; "Back to My posts" shows it under Active with an "Open" badge.
16. Cancel a gig (or wait for one to expire): it moves to Past with its status.
F2.4 Applicants (A posts a 1-slot gig, B and C apply; A opens the gig):
17. Each applicant shows photo (or initials), name, rating or "No ratings yet", gigs done, badges, note.
18. "0 of 1 filled · 1 left" line; accept B: counter says "all slots taken", C has no Accept.
19. Decline C: a confirm dialog first; C's badge becomes "Declined".
20. "Cancel this gig": pick a reason (button stays off until you do), cancel; B is notified.
F2.5 Applications tab (as B from the F2.4 test):
21. A pending application shows "Applied" + "Withdraw"; withdraw asks first, then shows under Past as "Withdrawn".
22. An accepted one shows "Accepted" + "Unlock contact" (opens the unlock screen; payment refuses until Razorpay keys exist).
23. A declined one, or one whose gig was cancelled, is under Past with that label. Tapping a card opens the gig.
F2.6 Notifications:
24. Inbox: tap a "new applicant" alert -> the gig; "accepted" alert -> the unlock screen; KYC alert -> KYC.
25. Profile -> Notification settings: change radius to 10 km, set quiet hours 22:00-07:00, Save -> "Saved."; reopen: values kept.
26. Fill only one quiet-hours box and Save: a clear message, nothing saved. Untick job alerts, save; post a gig from another account nearby: no "new gig" alert.
F2.7 Admin Jobs (web, signed in as an admin; `npm run dev` in `web/`):
27. Sidebar "Jobs": every gig with status, client, slots, applied; the status chips show counts and filter; search "Indiranagar" narrows it; the URL keeps both (Back from a job keeps them).
28. Open a job: facts, applicants (links to users), status history, staff actions.
29. Cancel with a 3-letter reason: refused with a message; with a real reason + confirm: status becomes cancelled and a `job.cancel` line appears under staff actions. A reviewer account sees "Only admins can cancel jobs".
F2.8 Admin user detail: open account A (posted gigs) and B (applied): A shows "Posted jobs" with status, slots, applied; B shows applications; every gig title opens the admin job page.
F3.1 Unlock (B accepted on A's gig): B opens Applications -> "Unlock contact":
30. Price "Pay ₹29 to unlock" (the category's price) and the what-you-get list show before paying.
31. Tap Pay: "Online payment isn't switched on yet ... Nothing was charged." (expected until Razorpay).
32. (Only with a dev unlock granted, e.g. later via F3.7) the screen opens on the contact card with address + "Chat with the client".
F3.2 360° (A = client, B = accepted freelancer):
33. A: take a photo in the camera's Panorama mode; open your live gig -> "Add 360° photo" -> pick it: card says "Replace photo", "View" opens the viewer; drag sideways.
34. B before unlock: Location says the 360° photo appears after unlock, no button. (After an unlock: "360° entrance view" opens it.)
35. A: "Remove" asks first; afterwards the card offers "Add 360° photo" again.
F3.3 Chat (A and B after an accept):
36. B sends "call me 98765 43210": both see "[phone hidden until unlock]" and the note; B has "Unlock contact", A doesn't.
37. Turn on airplane mode, send: "Sending…" then "Not sent. Tap to retry"; airplane off, tap: it sends once (A sees one copy).
38. A's Chat tab shows a red badge with the unread count; opening the chat clears it within ~15 s.
F3.4 Live chat (two phones in one chat, API running):
39. Messages appear on the other phone within a second (no "Offline" line under the name).
40. Airplane mode on one phone: the line says "Offline: checking ..."; send fails -> retry after airplane off; it reconnects by itself and shows missed messages, no duplicates.
41. Put the app in the background for a minute, message it from the other phone, come back: the message is there.
F3.5 Admin orders (console, API running):
42. Orders: chips filter by status; paste a user id + Apply filters; a bad id shows "Paste the full user id"; Clear resets.
43. A user who paid an unlock: their page shows "Unlocks (as a worker)" and the link opens Orders filtered to them.
44. Webhook log: "Problems only" is empty on a clean DB; "All events" lists webhooks once Razorpay test keys exist.
F4.8 Store prep (owner, needs an Expo account; see `app/store/STORE_LISTING.md` section 1):
80. In `D:\Gigssy_Architecture_Bundle\gigssy_bundle\app`: `npx eas-cli login`, then `npx eas-cli init`;
    paste the project id into `EAS_PROJECT_ID_FROM_INIT` in `app.config.ts` (tell Claude, it adds a test).
81. `npx eas-cli build --profile development --platform android`; install the APK: the icon on your home
    screen and the splash look right; the first feed visit asks only for location "while using".
82. Decide B2 (privacy policy URL), B3 (account deletion web page) and the 18+ rule.
F5.5 Referral codes (two phones, API + worker running; local DB at `0014`):
96. A: Profile -> Invite friends shows an 8-character code; Share opens the share sheet with it.
97. B (new account, joined today, no finished gig): Invite friends -> enter A's code in lower case
    with a space: accepted, the card turns into "You joined with code ...". Entering again is gone.
98. B finishes a first gig (as worker or client). A minute later both A and B show 1 free unlock.
99. A (as a worker, accepted on a gig): Unlock screen -> "Use a free unlock (1)": contact shows at
    once, no payment. Console Orders shows the order with gateway `credit`; no ledger lines.
100. The client cancels that gig: A's free unlock comes back (Invite friends shows 1 again).
F5.6 Release (follow `app/store/RELEASE_RUNBOOK.md`; nothing here works before `eas init`):
101. In `D:\Gigssy_Architecture_Bundle\gigssy_bundle\app`: `npm run update:production -- --message "test" --dry-run`
    prints channel production, 10%, `https://api.gigssy.com` (no Expo account needed for the dry run).
102. After S1-S2 of the runbook: push a small text change to `master`; the CI `ship` job publishes an
    OTA to `preview`; a preview build shows it after two cold starts.
103. After S3-S8: first release by runbook part 3 (tag -> internal/TestFlight -> 10% -> 100%).
F2.6 push + audit fixes:
104. Admin console -> Users: search `__` (two underscores): only names that really contain `__`,
    not everyone. Jobs page: search `%`: no results unless a title has a real `%`.
105. After the Firebase steps in guide 69: dev build, Profile -> Notification settings -> "Turn on
    phone notifications" -> allow; post a gig nearby from a second account: the phone shows a
    banner; tapping it opens the inbox. Sign out: the next alert doesn't reach this phone.
106. In Expo Go the same card says push doesn't work in Expo Go (expected).
F5.4 Language (on the phone):
90. Profile → Language → ಕನ್ನಡ: tab names, Profile and the Jobs feed switch at once; close and
    reopen the app: still Kannada. Same for हिन्दी, then back to English.
91. In Kannada and Hindi no letters are cut at the top or bottom (vowel signs), and long words
    wrap instead of running off the screen. Turn on airplane mode: the offline strip is translated.
92. Ask a Kannada speaker and a Hindi speaker to read `app/src/i18n/kn.ts` and `hi.ts` and mark
    anything unnatural (the text is a draft).
F5.4 part 2 (on the phone):
93. In ಕನ್ನಡ walk sign in, post a gig, apply, chat, unlock, KYC, privacy and report: no English left
    except names, gig text and the PAN/Aadhaar labels; header titles switch too.
94. Profile → Language → తెలుగు: tabs, Profile and feed switch; reopen the app: still Telugu; no
    clipped vowel signs. Ask a Telugu speaker to review `app/src/i18n/te.ts`.
95. Admin console → Weekly metrics with Weeks = 52 loads without a timeout error.
F5.3 Ops + metrics (console as an admin; API running):
87. KPIs & Ops shows a Money group; numbers match Refunds and Orders; a failed refund card is red.
88. Weekly metrics: weeks newest first, this week says "so far"; change Weeks to 26. Download
    Weekly CSV and Cohorts CSV and open them in Excel/Sheets: ₹ amounts and dates look right.
89. As a reviewer (not admin): Weekly metrics says only admins can see it.
F5.2 Prices (console as an admin; API running):
85. Prices → Contact unlock lists every category with today's price. Change one to ₹39 "Now" with
    a reason: the row shows ₹39; the app's unlock screen for that category shows ₹39.
86. Schedule a change for next week: the row shows it in amber and "Change…" is disabled; cancel
    it with a reason and the row goes back. As a support (non-admin) user there are no buttons.
F5.1 Boost (API + worker running, an open gig of yours starting within 24 h):
83. Your gig page shows "Need people faster?"; "Boost this gig" lists URGENT ₹49 and Wider reach ₹29
    (or the admin's prices). For a gig 3 days away, URGENT says it's only for gigs within 24 hours.
84. Tap a boost: the message says online payment isn't switched on and nothing was charged.
    (Paying for real waits for Razorpay keys + the EAS build, like F3.7 Part B.)
F4.7 Admin (console as an admin; API and worker running):
76. KPIs: each card opens its queue; with nobody waiting the "oldest" cards say "none waiting".
77. Mark a worker as no-show twice (F4.1 flow): No-shows lists them with "2 in 30 days · can't apply".
78. Void one with a note: the message says the ban ended; the worker's phone gets "A no-show was removed"
    and can apply again; the Voided tab shows your note.
79. Request deletion on a throwaway account: Deletions shows the undo-window countdown; undo it in the
    app and it moves to "Undone".
F4.6 Admin (console as an admin, with the API **and the worker** running):
71. Send a police certificate from the phone. Console > Police checks > Review: the photo shows and the link expires after 60 s.
72. Clear it with a future date: the phone gets an inbox alert, and tapping it opens the police-check screen.
73. Send one from another account and reject it with a note: that phone's alert says it was rejected, without showing the note.
74. Report a test user, then suspend them for 1 day from Reports: the report moves to "Warned or suspended".
75. On that user's page, reinstate them: after the worker runs and you refresh, the badge is active again.
F4.5 Polish (one phone, one open gig in the feed):
66. Open Jobs, then turn on airplane mode and pull down: the gigs stay, the amber "No connection to Gigssy" strip shows. Turn it off: the strip goes within about 10 seconds by itself.
67. Profile -> Edit profile, type a new name, airplane mode on, switch to another app and back: the typed name is still there.
68. Phone settings -> largest font: check Jobs, a gig page, Applications, Chat and Sign in for cut-off or overlapping text.
69. TalkBack on: on Applications, swipe reaches "Unlock contact" and "Withdraw" separately; a gig ticket reads the pay with "per hour" or "fixed".
70. Look at the new darker teal buttons, taller chips and star rating: say if you don't like the look.
F4.4 Privacy (one phone; use a throwaway test account for 64-65):
62. Profile -> Privacy & your data: the consents you gave are listed; Terms/Privacy have no Withdraw. Withdraw "ID verification" (if listed) -> it shows "Withdrawn".
63. "Download my data" -> the share sheet opens; save it and check it holds your own profile.
64. "Delete my account" stays disabled until you type DELETE; then the card shows the erase date, 7 days ahead.
65. Sign out, sign in again: the screen still says "Deletion requested". Undo -> the delete form is back and the account works.
F4.3 Police verification (one phone with verified KYC; admin console for the decision):
58. Open a tuition (flagged) gig: "This gig needs a police verification" -> "Get police verified" opens the screen ("Not started").
59. Take a photo of a certificate -> preview -> "Send for review" -> "We're checking your certificate"; the tuition gig now says "being checked".
60. Console (reviewer) clears it with a valid-until date: the screen shows "Verified until <date>" and the tuition gig shows "I'm interested".
61. Reject one instead: the screen shows "Not accepted" with "Upload again".
F4.2 Report and block (two phones, A = client with an open gig, B = worker who applied and chats with A):
54. B: gig page -> "Report or block" -> Send without a reason says "Choose what happened"; pick a reason, untick "Also block", Send -> "Thanks for reporting"; console Reports shows it.
55. B: "Report or block" -> Block -> confirm -> "is blocked". B's feed no longer shows A's gigs; B's chat list no longer shows A. A posts a new gig near B's alert spot: B gets no "New gig near you".
56. A (without doing anything): B is gone from the applicant list and from A's chat list.
57. B: Profile -> Blocked people lists A -> Unblock -> confirm: A's gigs and the chat come back on both phones.
F4.1 Finish a gig (two phones, a gig where B is accepted AND unlocked; for no-show use a gig
that started 30+ min ago; API + worker running):
49. A on the gig: before start + 30 min each accepted worker shows "you can mark a no-show from <time>".
50. After start + 30 min: "Didn't show up" -> confirm explains the penalty -> worker shows "No-show"; B gets a no-show inbox item.
51. A: "Mark gig as done" asks first; after confirming the gig shows completed and a "How did it go?" card.
52. Both inboxes get "How was <gig>?"; tapping opens Rate your gig. Send without stars -> "Tap the stars"; 4 stars + comment -> "Thanks for rating".
53. Open the rate screen again: "Nothing to rate". B's rating shows on A's profile (and the reverse).
F3.6 Refunds and dead letters (console, two admin accounts):
45. Admin 1: Orders -> a paid order -> Refund… -> "39.01" on a ₹39 order says "more than is left"; a 3-letter note is refused; a valid request says a second admin must approve.
46. Admin 1 on Refunds: the row says "Needs another admin". Admin 2: Approve -> status approved, then processed once the worker runs (needs Razorpay test keys; with the fake gateway it processes locally).
47. A reviewer account sees Refunds and Dead letters but no Approve / Retry / Replay / Refund buttons.
48. Dead letters: "Open" is empty on a clean DB ("Nothing is parked").
F2.3 checks passed (owner, 4 Dec 2026). Then say "F2.1 done", "F2.2 done", "F2.4 done", "F2.5 done", "F2.6 done", "F2.7 done" and "F2.8 done" (or which item failed).

**F3.7 F3 exit test (owner). Part A not run on phones yet; Part B waiting for keys.** Write down failures as "step, what you saw".
Part A, chat (now): two phones, A = client, B = worker, B accepted on one of A's gigs; API +
worker running (`python -m gigssy.workers`).
X1. A and B open the same chat. Each sends 3 messages: each appears on the other phone within
    ~1 s, once, in order; no "Offline" line.
X2. B sends a phone number: both see "[phone hidden until unlock]" and the explanation card;
    B sees "Unlock contact", A does not.
X3. B: airplane mode, send "test 1": "Not sent. Tap to retry". Airplane off: the line goes back
    from "Offline" to nothing by itself (no app restart); tap retry: A sees "test 1" exactly once.
X4. B: home button for 2 minutes; A sends 2 messages. B reopens: both are there, once each;
    the Chat tab badge shows the unread count and clears after opening the chat.
X5. Stop the API for 30 s while both chats are open, start it again: both phones reconnect by
    themselves within ~30 s; send one message each way: no duplicates.
X6. Kill and reopen the app on A: history loads, no duplicate bubbles.
Part B, money (BLOCKED until Razorpay test keys; then follow these in order):
Y0. Owner setup: Razorpay dashboard in Test mode -> API keys + webhook secret into
    `backend/.env` (`PAYMENT_GATEWAY=razorpay`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`,
    `RAZORPAY_WEBHOOK_SECRET`); `pip install -e ".[razorpay]"` in `backend/`; a public tunnel to
    `/v1/webhooks/razorpay` as the dashboard webhook URL; admin Prices: unlock = ₹1 for the test
    category; app: EAS dev build with `react-native-razorpay` and `openCheckout` wired (a code
    step for Claude when the keys exist).
Y1. B: Unlock contact -> pays ₹1 with a Razorpay test card/UPI. The screen polls and shows the
    contact card only after the webhook (not on the checkout's success callback).
Y2. Console: Orders shows the order `paid`; Webhook log "All events" shows `payment.captured`
    handled; B's user page lists the unlock.
Y3. Admin 1: Orders -> Refund… ₹1, reason goodwill, note. Admin 1 cannot approve it.
Y4. Admin 2: Refunds -> Approve. The worker sends it; status becomes `processed`; the order
    shows `refunded`; Razorpay dashboard shows the refund.
Y5. Console: Dead letters "Open" is empty; KPI ledger check shows 0 unbalanced.
When Part A passes say "F3.7 A passed"; F3 closes when Part B passes too.

**F2.9 F2 exit test (owner) - PASSED 4 Dec 2026.** (script kept below for reference) Two phones: A = client (area 1, e.g. Indiranagar),
B = freelancer (area 2, 3-8 km away, e.g. Koramangala). API + worker running
(`python -m gigssy.workers`), admin console open. Write down every failure as "step, what
you saw".
E1. B: KYC verified, a skill that matches the gig's category, Profile -> Notification
    settings -> standing in area 2, "Use where I am now", radius 10 km, Save.
E2. A (KYC verified): post a gig in that category for later today, pinned in area 1. The
    "Your gig is live" screen shows; My posts -> Active shows it as Open.
E3. Within ~1 minute (worker running), B's inbox has a "new gig nearby" alert. Tap -> the gig.
    No alert: check the worker terminal, B's alert spot and radius, B's skills.
E4. B: "I'm interested" with a note. B's Applications tab -> Active -> "Applied".
E5. A: inbox "new applicant" -> the gig; applicant card shows B's photo/name, badges, note.
E6. A: Accept B. Counter shows the slot filled; B's inbox "accepted" -> unlock screen
    (payment refuses until Razorpay keys exist: expected, F3).
E7. Admin console: Jobs -> the gig (applicants, history open -> filled); Users -> A shows
    it under Posted jobs, B shows the application.
E8. Edge: set B's radius to 2 km and post another gig from A: B gets no alert.
**Next step: every build step up to F5.6 is done in code, F2.6 push included.** What is left needs your accounts: F4.8 checks 80-82 (`eas init` + dev build), the Firebase setup for push (guide 69), then F4.9 closed beta and the first release by `app/store/RELEASE_RUNBOOK.md`. All audit leftovers from guide 66 are fixed (68.1-68.6); optional: web dev tools to vite 8 + vitest 5. Owner still to run: F3.7 Part A (chat), F4.1 checks 49-53,
F4.2 checks 54-57, F4.3 checks 58-61, F4.4 checks 62-65, F4.5 checks 66-70, F4.6 checks 71-75, F4.7 checks 76-79, F4.8 checks 80-82, F5.1 checks 83-84, F5.2 checks 85-86, F5.3 checks 87-89 and F5.4 checks 90-95 and F5.5 checks 96-100 and F5.6 checks 101-103 and checks 104-106; F3.7 Part B waits for Razorpay test keys. Native review of kn/hi/te before release. Start a new chat with:
`Read CLAUDE.md, docs/DEVELOPMENT_STATUS.md and docs/BUILD_PHASES.md. Do step F4.9 only (closed beta).` (after `eas init` and the store accounts). All guide 66 audit leftovers are fixed; optional code-only work: web dev tools to vite 8 + vitest 5.
At the end of each step, update this line to the next step. Note: old test accounts that submitted KYC before
consent was enforced have no consent row; the app records it on the next submit.
Earlier items still open: Supabase `0012` + first accounts (guide 32.4) if not done yet, the
firewall rule if the phone can't reach the API, `eas init` (needs an Expo account).

## Test accounts for the phone (4 Dec 2026)

In Supabase (owner's query, 4 Dec ~17:20 IST): **Asha (test)** and **Ravi (test)** exist (ID
verified, both roles), and **Santhosh** (admin + reviewer + both app roles, email on file).
Owner asked for one shared test password for all three: `python -m gigssy.set_password`
(it must meet the new rules, guide 47: `Moon1234` is refused, use e.g. `Moon@1234`)
(guide 41.1), run by the owner in the Supabase window. The numbers look like real mobiles:
never use OTP / "Forgot password" on them once MSG91 is live; delete them before launch, and
give the admin a strong password of its own before real staff use it.

## Found along the way (outside the current step)

- 18 Dec 2026: payment reconciliation takes the 100 oldest unpaid orders each run; 100+ orders that are still unpaid but under 24 h old block every newer one (found when `test_unlocks.py` reconciliation test failed with 115 leftover test orders). **Fixed 22 Dec 2026** (S9 entry).
- F2.2: there is no police-verification screen in the app yet (F4.3), so the police refusal
  can only point to other gigs. The apply-ban card can't say the end date: the API only
  returns a yes/no ban flag to Jobs.
- F2.2: `jobs/[id].tsx` has three older lines over 120 characters (pay line, "Mark gig as
  done", "Unlock contact"); left alone, they're outside this step.
- F2.1: the poster photo costs one `GET /v1/users/{id}/public` per distinct poster. Fine for
  the pilot; if it shows up in latency, add a batch endpoint (guide 37).

## Blocked on outside accounts

MSG91 + DLT template (real SMS) · Razorpay keys (unlock/boost payments; the app refuses
checkout until then) · Google Cloud project (GCS uploads, Cloud Run) · Firebase (push) ·
Expo/EAS project · email provider (email reset and verification).

## Startup commands (local)

```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle; docker compose up -d db
```
```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\backend; .venv\Scripts\activate; uvicorn gigssy.main:app --reload --host 0.0.0.0 --port 8080
```
```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\backend; .venv\Scripts\activate; python -m gigssy.workers
```
```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\web; npm run dev
```
```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\app; npx expo start
```
**Use Supabase instead of Docker** (API, worker, alembic, seed tools): in that window run
`$env:DB_TARGET = "supabase"` first; the startup line must say `(Supabase)`. A new window is
back on Docker. Never run pytest in a Supabase window (it refuses anyway).
Dev OTP codes are printed in the uvicorn window as `[DEV OTP]` until MSG91 is set up.
Test commands are in `CLAUDE.md`.

## Known issues and debugging notes

- **15 Dec 2026: red error in Expo Go on Android after sign-in** (`addPushTokenListener ... removed
  from Expo Go`). `push.ts` detected Expo Go with `Constants.executionEnvironment`, which let it
  through on SDK 58; it now uses `isRunningInExpoGo()` from `expo`, the check expo-notifications
  itself uses. Test `app/__tests__/push-expo-go.test.tsx` (fails with the old check). since committed;
  owner still to reload on the phone.
- **15 Dec 2026: `alembic` WinError 1225 and API 500 `connection timeout` on port 5434:** Docker
  Desktop was off while the window used the local DB. Start Docker, or for manual testing set
  `$env:DB_TARGET = "supabase"` in that window (no Docker needed).

- **4 Dec 2026, ~15:30: every phone/admin sign-in gave 401.** The API ran on the local DB
  (fresh window) while the accounts (`gigssy@gmail.com`, the seed accounts) were made in
  Supabase. The API and worker now print `[gigssy] database: <host> (LOCAL Docker|Supabase)`
  at startup (`shared/db.py` `database_label`, test `test_database_label.py`).

- **4 Dec 2026, ~21:00: password login 401 again** for Asha (test), Ravi (test) and the
  admin. Same cause (API on Docker, accounts in Supabase; Supabase `failed_attempts` stayed 0).
  Fix: `DB_TARGET=supabase` switch, and the API terminal now prints why a login was refused
  (`[DEV] 401 INVALID_CREDENTIALS: no account ... (database: localhost:5434 (LOCAL Docker))`).
  Guide 46.

- If DB tests show as skipped, Docker Desktop is off: start it, then `docker compose up -d db`.

- **3 Dec 2026, about 23:20 (time not observed): first `create_account` run went to localhost** (it printed
  `Database : localhost`), used the guide's placeholder name and email, refused two
  passwords as "too easy", and Ctrl+C showed a traceback. Nothing was written. Cause:
  `$env:SUPABASE_DATABASE_URL` is empty in a new window, so `DATABASE_URL` fell back to
  `.env`'s local URL. Docs and tool fixed (guide 32.4 and troubleshooting).

- **Phone can't reach the API:** the Wi-Fi profile is Public and there is no inbound rule
  for port 8080 (curl from the PC works). Fix in step 3 above.
- **Local DB is full of pytest data** (e.g. "Flaky Farhan"): expected, it is the test
  database. Supabase stays clean as long as pytest never points at it.
- **`test_dpdp.py` flake: fixed 4 Dec 2026.** Cause: `media.erase_user` wrote
  `delete_after` with Postgres `now()` and the purge compared it with the app clock; the
  Docker DB clock is about ±2 ms off Windows. Now one clock; 8/8 runs pass.
- **Stale Expo typed routes:** `tsc` rejects a new screen's href until `npx expo start`
  rewrites `app/.expo/types/router.d.ts` (git-ignored; CI doesn't have it).
- **Expo Go shows its own icon**; the real icon and splash appear only in an EAS build.
- **A stale PowerShell PATH can hide git**; open a new tab or reload `$env:Path`.
- While `OTP_CHANNEL=email` the mobile number is not verified. `LOGIN_LOCKED` reveals that an account exists. Both accepted for now (guide 32.6).
- Supabase database password was once exposed in chat: rotate it.

## Architecture decisions log

- 22 Dec 2026: Railway staging deploys **`master` only** (owner). Work stays on `feature/marketplace`; merging into `master` and pushing is the deploy. Only `backend/**` changes rebuild.
See "Key decisions" in `docs/ARCHITECTURE.md`. Add new ones there with the date.
