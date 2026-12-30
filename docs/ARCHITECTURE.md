# Gigssy: architecture

Full specs are the PDFs in `docs/architecture/` (01-10). This page is the short version of
what the **code** does today. Diagrams and the reasons behind each choice are in
`DEVELOPER_GUIDE.md` (section 1, then one section per build step).

## Shape

```mermaid
flowchart LR
    A["Mobile app (Expo)"] -->|HTTPS /v1, WebSocket /v1/ws| B["FastAPI API"]
    W["Admin console (React)"] -->|HTTPS /admin/v1| B
    B -->|psycopg 3, one transaction per use case| D[("Postgres + PostGIS")]
    B -->|events into ops.outbox, same transaction| D
    D -->|relay| K["Worker: python -m gigssy.workers"]
    K --> N["FCM push / MSG91 SMS / refunds"]
    R["Cashfree"] -->|signed webhook| B
```

- **Modular monolith:** one deployable, 11 modules in `backend/gigssy/modules/`:
  `identity`, `trust`, `jobs`, `payments`, `chat`, `reviews`, `safety`, `notifications`,
  `media`, `admin`, `maps`.
- **Layers in each module:** `domain/` (pure rules, no FastAPI or SQL), `application/`
  (use cases and ports, i.e. Protocols), `infra/` (Postgres repositories, vendor adapters,
  `wiring.py`), `api/` (FastAPI routers). `import-linter` contracts in `pyproject.toml`
  enforce this: domains stay pure, and modules only import each other's public `__init__`.
- **Composition root:** `gigssy/composition.py` builds every module once; `main.py` is the
  app factory.
- **Shared kernel:** `gigssy/shared/` (errors -> RFC 9457 problem+json, auth, audit log,
  outbox, crypto, resilience/circuit breaker, DB engine).

## Data

- One Postgres database, **one schema per module** (`identity`, `jobs`, `payments`, ...,
  plus `ops` for outbox, audit log, dead letters, idempotency keys). Modules don't join
  across schemas; the only exceptions are read-only ops reports (admin KPIs, dead letters).
- Schema changes **only through Alembic** (`backend/migrations/versions/`, currently
  `0001`-`0012`). Local Docker, Supabase and CI all get the same migrations.
- PII: phone and email are stored as an HMAC (for lookups) and an AES-GCM copy, never in
  plain text. Passwords are Argon2id hashes.

## Cross-module communication

- **Transactional outbox:** a use case writes its rows and its domain events
  (`ops.outbox`) in one transaction; the worker relays them to handlers in other modules.
  Handlers are idempotent; failures go to `ops.dead_letters` (admin can replay).
- **Sagas** for multi-step flows: refunds on cancellation (BR-12), DPDP erasure (7 module
  steps, each with a completion flag).
- **Chat:** REST + one WebSocket per device; live delivery across API instances via
  Postgres `LISTEN/NOTIFY`.

## Auth

- Phone OTP (rate-limited) **or** phone/email + password. Access JWT (15 min) in memory;
  refresh token rotates on every use, and reuse revokes the whole session family.
  The mobile app keeps the refresh token in SecureStore.
- Roles: normal user, `reviewer`, `admin`. Staff routes check the role on every request.
  The first admin is created with `python -m gigssy.create_account` (never via the API).

## Frontends

- `contracts/openapi.json` is exported from FastAPI; `npm run gen:api` generates typed
  clients for `app/` and `admin/`. CI fails if any of them is stale.
- App: Expo Router, React Query, a UI kit in `app/src/ui/`, design tokens in
  `app/src/theme/tokens.ts`. Three build profiles (development / preview / production) in
  `app/app.config.ts` + `app/eas.json`.
- Console: React Router; staff login with password or OTP.

## Environments

| Env | Database | Notes |
|---|---|---|
| Local | Docker Postgres on port 5434 | All automated tests run here |
| Manual testing | Supabase | Never run pytest against it |
| CI | Fresh PostGIS container per run | `.github/workflows/` |
| Staging / prod | Google Cloud Run; Postgres URL comes from Secret Manager (`database-url`), the database host is not chosen yet | `infra/terraform/`, not validated or applied yet |

## Key decisions (dated)

- 30 Nov 2026: build all backend phases first, then the frontends.
- 30 Nov 2026: keep tables in module schemas, not `public` (Supabase Table Editor shows them via the schema picker).
- 1 Dec 2026: admins set unlock and boost prices; seeded prices are only starting values.
- 3 Dec 2026: password login added **next to** OTP (OTP kept); reset by SMS code to the account's phone; email reset waits for an email provider.
- 3 Dec 2026: no dummy data in the app or console; the app is native only (no react-native-web).
- 4 Dec 2026: "needs onboarding" is derived (`profile_complete` = real name + city), not a stored flag; the placeholder name can't be saved. Profile edits use `PATCH /v1/me` (only sent fields change).
- 4 Dec 2026: one clock per comparison: a value written with the app clock is compared with the app clock (found via the `test_dpdp` flake).
- 4 Dec 2026: local dev stores uploads on disk behind signed, expiring, *relative* links on the API (`/v1/dev-storage/...`), so a phone can upload; same flow as GCS (signed PUT, then `complete`). Tests keep the in-memory store. Clients add their API base to relative links.
- 4 Dec 2026: pushes say only what is safe on a locked screen (KYC: the outcome, never the reason).
- 4 Dec 2026: legal checks live on the server: KYC needs an active `kyc_processing` consent (Trust asks through a port, Identity answers; the port is required, never defaulted to "allowed").
- 4 Dec 2026: the profile photo is set through its own endpoint (`PUT/DELETE /v1/me/avatar`) that asks Media (port `AvatarFiles`) whether the upload is the caller's, an `avatar` and `ready` (EXIF stripped); a replaced photo is discarded after the commit. Read links are signed, valid 1 hour.
- 4 Dec 2026: the database is picked with `DB_TARGET=local|supabase` (two URLs, both only in the git-ignored `.env`); a Supabase pooler URL must carry the tenant id (`postgres.<project-ref>`) and use session mode (5432) or startup stops; pytest refuses any non-local database. A refused password login has one public answer; the reason is printed only in the local-dev terminal.
- 4 Dec 2026: password rules (owner): 8-64 chars, no spaces, A-Z + a-z + 0-9 + special, not common, not the phone or email name, case-sensitive. Checked when a password is set (server is authoritative; the app repeats it for a fast message); login accepts up to 128 so older passwords still work.
- 4 Dec 2026: phone and email rules (owner): phone = 10 digits starting 6-9, `+91` optional, normalised to E.164 at the API edge; email required at sign-up, strict format, unique, compared lower-cased (whole address).
- 6 Dec 2026: the app is "offline" when our server gives no answer (real requests + a `/healthz` check), not when the phone says so; screens keep loaded data through temporary failures, but a 403/404 replaces it (`failedToLoad`).
- 6 Dec 2026: a staff suspension replaces the automatic BR-20 hide (same transaction), so its end date counts; dismissing a report never reinstates by itself, an admin does that on the user page.
- 9 Dec 2026: a disputed no-show is voided, never deleted (row keeps who/when/why); the job keeps its `no_show` record, only the BR-15 penalty goes.
- 9 Dec 2026: `/readyz` is not ready while the DB schema is behind the code's newest migration (ahead is allowed, for rolling deploys); pytest stops early for the same reason.
- 9 Dec 2026: the app asks the server what can be boosted (`GET /v1/jobs/{id}/boost-options`) instead of copying BR-18 rules; a pending unpaid order is resumed, never duplicated.
- 9 Dec 2026: admin JSON endpoints get a `response_model` when a console page uses them, so the shape is in the contract (first: `GET /admin/v1/prices`).
- 9 Dec 2026: weekly pilot metrics and cohorts are computed live in SQL (`admin/infra/metrics.py`), IST weeks, admin-only, counts only; no stored snapshot table until the data outgrows a live query.
- 10 Dec 2026: app languages are typed dictionaries in `app/src/i18n` (no library); English by default, chosen on the Profile tab and saved on the phone; server content is never translated.
- 10 Dec 2026: Telugu added as a fourth language. Wording helpers in `app/src/lib` return keys or call `translate()` at call time (never at import time); recorded consent versions keep pointing to the English legal text.
- 10 Dec 2026: weekly metrics SQL does one grouped pass per table and joins the totals to the week list (not one join per metric per week), to stay under the 3 s `statement_timeout`.
- 10 Dec 2026: referral rewards are free-unlock credits. A credit unlock is a `payments.orders` row with `gateway='credit'`, `paid` at once, no payment or ledger rows, and the same `ContactUnlocked` event; BR-12 cancel gives the credit back. The reward is granted on the referee's first `GigCompleted`, idempotent via `UNIQUE(user_id, referee_id)`. Revenue metrics exclude `credit`.
- 10 Dec 2026: demo data lives only in a separate local database `gigssy_demo`, filled through the real API by `gigssy.seed_demo` (refuses any other database); the app and console never contain hard-coded data.
- 17 Dec 2026: for public scale stay a modular monolith on Postgres: no sharding, NoSQL, Kafka or microservices. Order: safe settings, connection budget, logs, worker, indexes and clean-up, then Railway, Redis (rate limits, cache), load test, failover. The database must be in the same region as the API.
- 17 Dec 2026: a server refuses to start on missing or weak settings (S1). `APP_ENV` defaults to `local` only off Railway; production accepts only Razorpay live keys; messages name the variable, never its value.
- 17 Dec 2026: limits per API process (S2): 10 threads, 12 sync connections (always more than the threads, because some requests hold two), 2 password hashes at a time. Connections are counted twice for deploys and must stay under 80% of the database limit. Versions come from `uv.lock`.
- 18 Dec 2026: logs are JSON lines on servers, with a request id per request; personal data is removed before writing, also from error reports (Sentry, off until `SENTRY_DSN`). The worker writes a heartbeat every 30 s to `ops.worker_heartbeats`; the admin dashboard shows it.
- 18 Dec 2026: KYC adds a hosted path next to photo KYC (K1): the provider (mock now, Cashfree in K4) does the DigiLocker document, selfie liveness and face match; Gigssy stores only status, provider reference and per-check results (`trust.verification_checks`), never the images. Only the signed webhook changes the status. Auto-approve only when all three pass (face >= 80), auto-refuse clear failures, everything else to the reviewer queue.
- 18 Dec 2026: the outbox relay claims each event in a short transaction and runs handlers with no transaction open; events of one aggregate run in order, different ones in parallel (4 threads). Short failures retry with growing waits, bugs go to dead letters per handler; finished handlers are recorded in `ops.processed_events` (S4).
- 22 Dec 2026: address search and lookup go through our API (`maps` module, provider port, GraphHopper first), so the key never reaches a phone. No provider set = `503 MAPS_UNAVAILABLE`, never invented addresses. At most 3 vendor calls at once per API process.
- 22 Dec 2026: **a route takes a `job_id`, never a free destination.** The server looks up the place and asks the address rule first, so our provider key can't be used as a free routing service and a locked place can't leak through a route.
- 22 Dec 2026: **an address before the unlock is decided only by `SeeAddress`** (`jobs/application/address_access.py`, off until `ADDRESS_VISIBLE_FROM`). `address_revealed` means "paid" and must never be set for it. The M6b route must ask the same class.
- 22 Dec 2026: **anything a stranger can measure about a gig uses its approximate point** (`jobs/domain/models.py` `approximate()`): distance, radius, order, cursor, map. A new list or filter by place must do the same; `test_job_map.py` tries the attack.
- 22 Dec 2026: map provider pace and daily credits are counted in Redis by one script (`maps/infra/allowance.py`), cheap calls stop first. Redis down = calls pass.
- 22 Dec 2026: **exception to "modules don't read each other's tables"**: worker counts per map square are one read-only query over `notify`, `identity` and `chat` (`maps/infra/postgres.py`). All conditions must hold for the same person; passing id lists between modules on every map move would be slow. Read only, one query, counts only.
- 24 Dec 2026: **payments go through Cashfree** (owner), one-off payments only; Razorpay's adapter stays, off. Only the gateway in use needs keys. Our order id is the gateway order id. A refund the gateway only accepted stays `approved` until it says it is done. Auto-pay is behind `AUTOPAY_ENABLED` (off). Guide 151.
- 24 Dec 2026: **worker plans replace the fee per contact** (replaces the 10 Dec free-unlock credits). Payments answers `may_apply`; Jobs asks it last, after the gig's own checks. GST is inside the price (`gst_inside`). Days are added end to end in `payments.plan_grants`. Old unlock orders, payments, refunds, ledger and credit rows are never deleted, and a late payment on an old order is still handled. Guide 155.
- 24 Dec 2026: a full refund of a plan takes its unused days back when the refund is `processed` (`take_back_plan_days`); an order is judged by all its payments (`settle_order`). Guide 156.
- 28 Dec 2026: **DigiLocker KYC needs a face.** The app takes the selfie; the Cashfree adapter fetches the Aadhaar document, then runs liveness and face match. Results are `staff_only`: a machine may refuse, only a person may approve, and `approval_blockers()` in the domain stops an approval without document, liveness, face match and 18+. We keep the name, a yes/no for 18+, last 4 and a keyed `identity_hash` (one ID, one account: partial unique index); the address and date of birth are dropped, the photos go 30 days after the decision.
- 29 Dec 2026: **police checks are off** (owner: no police policy yet). One backend setting, `POLICE_CHECKS_ENABLED` (default false): no gate on applying, new requests answer 409 `POLICE_CHECKS_OFF`, `/v1/meta` marks no category. Tables, old rows and code stay; the app and console screens were deleted (in git at `719852e`). Guide 160.
- 29 Dec 2026: **admins read phone and email in full** (reviewers: last digits, no email). Decrypted in the API only, each read writes `pii.contact` to the audit log. Email search is by keyed hash, so only a whole address matches.
- 29 Dec 2026: **Excel reports** (`admin/infra/excel_data.py`: one read-only query per sheet across modules, the same exception as the KPI page). Admins only, 50,000 rows per sheet, 20 s, `export.excel` is written in the same transaction as the read. Never in a file: chats, ID photos or digits, exact addresses.
- 29 Dec 2026: **a lost optimistic lock is a short failure.** Raise `StaleWrite` (a `Conflict`, still 409 over HTTP) when a versioned row was saved by someone else; the relay retries it. A plain `Conflict` stays permanent. Guide 161.
