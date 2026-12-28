# Gigssy staging on Railway: runbook (S6)

Written 18 Dec 2026, from the Railway docs of that day. **You** do every step here: Claude
wrote the files but has no Railway account and must never see a secret value.

What you get: project `gigssy`, environment `staging`, region Singapore (`asia-southeast1-eqsg3a`),
three services, all from `.railway/railway.ts`:

| Service | What | Starts with |
|---|---|---|
| `postgres` | Railway Postgres 16 + PostGIS, private network only | Railway's image |
| `redis` | rate-limit counters shared by API copies (S7); nothing to back up | Railway's image |
| `api` | FastAPI, `https://api.staging.gigssy.com` | pre-deploy `alembic upgrade head`, then `gunicorn gigssy.main:app`; ready when `/readyz` says so |
| `worker` | outbox relay + daily jobs | `python -m gigssy.workers` (waits for the migration first) |

Staging deploys the `master` branch. Work stays on `feature/marketplace` until you merge it.

## 0. Before you start

| Needed | Why | Where it goes |
|---|---|---|
| Railway **paid plan** + a spending limit | backups, no sleeping services | Railway -> Workspace -> Usage |
| Cashfree **Payment Gateway** test keys (not the Secure ID ones) | payments; staging refuses the fake gateway | `CASHFREE_PG_*` variables |
| MSG91 email: auth key, verified domain, sender, template | sign-up codes | `MSG91_*` |
| Google Cloud: 3 private buckets (`<prefix>-kyc`, `-avatars`, `-uploads` as in `infra/terraform/storage.tf`), one service account with access, its **JSON key** | ID and profile photos | `GCS_BUCKET_PREFIX`, `GOOGLE_CREDENTIALS_JSON` |
| Firebase project id (push) | the same service account needs "Firebase Cloud Messaging API Admin" | `FCM_PROJECT_ID` |
| DNS for `gigssy.com` | `api.staging.gigssy.com` | a CNAME, step 6 |

Leave `GCS_SIGNER_EMAIL` **unset** on Railway: with a key file the links are signed with the key.

## 1. Tools (once, on your PC)

```powershell
npm install -g @railway/cli
```
Why: the `railway` command logs in, links the folder to the project and applies `.railway/railway.ts`.

```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle; npm install --save-dev railway
```
Why: the config file imports `railway/iac`; Railway's docs say to install it in the **repo root**.
It creates `package.json` + `package-lock.json` in the root: commit both (no app code uses them).

```powershell
railway login
```

## 2. Project and environment

1. Railway dashboard -> **New project** -> **Empty project**, name it `gigssy`.
2. Project settings -> Environments: rename `production` to `staging` (production comes in S11).
3. Link this folder:

```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle; railway link
```
Choose `gigssy`, environment `staging`.

## 3. Preview, then apply the config

```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle; railway config plan
```
Read it before applying. Check the 3 lines marked `CHECK` in `.railway/railway.ts`:
- the region shows as Singapore for `api` and `worker` (if it refuses the long name, try `asia-southeast1`);
- the Dockerfile found is `backend/Dockerfile` (if it says not found, use `backend/Dockerfile`);
- secrets show as "preserved", never as values.

```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle; railway config apply
```
Why plan first: `apply` creates and changes real services; `plan` changes nothing.

## 4. Database settings (dashboard, `postgres` service)

1. Settings -> Region: **Singapore**. Do it now: moving a database later means downtime.
2. Settings -> Source image: keep a major tag (`postgres-ssl:16`), not a minor one
   (point-in-time recovery does not support minor pins).
3. **Backups** tab: tick **Daily** and **Weekly**. Optional: **Enable PITR** (restore to any minute,
   about 4 weeks back).
4. No public TCP proxy: the API and worker use the private network.
5. `redis` service: same region (Singapore), no public proxy, no backups needed. If it stops,
   requests still pass (limits off, logged as `rate_limit_store_down`); fix it, don't panic.

## 5. Secrets (dashboard, `api` **and** `worker` -> Variables)

Type each one in both services (or make them Shared Variables and reference them). Make new values
for staging; never reuse local or production ones. Run each command alone, copy, paste, close the window.

```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\backend; .venv\Scripts\python -c "import secrets;print(secrets.token_urlsafe(48))"
```
Use for `JWT_SECRET`, then run it again for `PHONE_PEPPER`.

```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\backend; .venv\Scripts\python -c "import base64,os;print(base64.b64encode(os.urandom(32)).decode())"
```
Use for `PII_KEY`. **Keep a copy in your password manager**: phone numbers are encrypted with it; lose
it and every stored number is unreadable.

`GOOGLE_CREDENTIALS_JSON`: base64 of the key file is easiest to paste (one line):
```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\path\to\key.json"))
```
Then delete the downloaded key file from Downloads.

The rest: `PAYMENT_GATEWAY=cashfree`, `CASHFREE_PG_CLIENT_ID`, `CASHFREE_PG_CLIENT_SECRET`,
`CASHFREE_PG_ENV=sandbox`,
`MSG91_*`, `GCS_BUCKET_PREFIX`, `FCM_PROJECT_ID`, optional `SENTRY_DSN`.
`SMS_PROVIDER=msg91` needs `MSG91_TEMPLATE_ID` too, even while sign-up codes go by email: without it
the API stops at start-up. Do **not** switch to `SMS_PROVIDER=console` to get past that: "forgot
password" with a phone number still sends an SMS code, and the console sender would print that code
into Railway's logs, where anyone with log access could use it.

Never set `APP_ENV=local` to get past an error: that turns on fake payments (plan finding R1).

## 6. Domain

`api` service -> Settings -> Networking: the domain `api.staging.gigssy.com` is listed (from the
config). Railway shows a CNAME target: add that CNAME at your DNS provider. HTTPS starts by itself
once DNS has spread (minutes to an hour).

## 7. First deploy

Merge `feature/marketplace` into `master` and push (Railway builds `master`):
```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle; git checkout master; git merge feature/marketplace; git push origin master; git checkout feature/marketplace
```
Watch `api` -> Deployments: build, then **Pre-deploy** (`alembic upgrade head`, 23 migrations on an
empty database), then the health check. `worker` logs say "waiting for the schema" until the
migration is done, then "started".

Check:
```powershell
curl.exe https://api.staging.gigssy.com/readyz
```
Ready looks like `{"status":"ready", ...}`. Then in Railway, the `api` logs: one JSON line per
request, no phone numbers or tokens.

## 8. Connect the outside services

- Cashfree dashboard (test mode) -> Payment Gateway -> Developers -> Webhooks:
  `https://api.staging.gigssy.com/v1/webhooks/cashfree`, version `2026-01-01`, event: successful payment.
  Refunds need the server's address on Cashfree's IP whitelist (`403 ip_not_whitelisted` otherwise).
- App: the EAS `staging` profile already points at `https://api.staging.gigssy.com` (`app/eas.json`).
  Build it and sign up on a phone: code by email, photo upload, a test payment, a push.
- First staff account (it asks for the password privately and shows the database host first):
  ```powershell
  cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\backend; railway ssh --service api
  ```
  then, inside: `python -m gigssy.create_account --phone +91... --name "..." --role admin`.
  `railway ssh` uses Windows' own `ssh` and needs your SSH public key added in Railway
  (Account settings -> SSH keys) first.
  (`railway run` would run it on your PC, where the private database address does not work.)

## 9. Backup restore drill (S6 is not done until this has worked once)

1. Make some data on staging (sign up, post a gig).
2. `postgres` -> Backups -> **Backup now**; wait until it is listed.
3. On that backup: **⋮ -> Restore into new service** -> Deploy. The copy has no public address and
   does not touch the real database.
4. Check the copy: `railway connect <restored service name>` opens `psql` on it through a tunnel
   (needs `psql` on your PC; `--tunnel-only` prints details for pgAdmin instead), then
   `SELECT count(*) FROM identity.users;` and `SELECT version_num FROM alembic_version;` must match staging.
5. Delete the restored service. Write the date and the time it took in `docs/DEVELOPMENT_STATUS.md`.

## 10. Everyday

| Task | How |
|---|---|
| Deploy | push to `master`; only `backend/**` changes rebuild |
| Run a one-off command against staging | `railway ssh --service api`, then the command inside (the database is only on the private network; `railway run` runs on your PC) |
| Roll back code | `api` -> Deployments -> a previous one -> **Redeploy**. Migrations are not undone: write them so older code still works (add columns, don't rename) |
| Change config | edit `.railway/railway.ts`, `railway config plan`, `railway config apply`, commit |
| Stopped worker | admin dashboard "Worker last seen"; Railway restarts a crashed worker by itself |

Railway keeps checking `/readyz` after a deploy and restarts a copy that keeps failing. If the
database is down, restarts can't help; look at `postgres` first.

## 11. Troubleshooting

| You see | Cause | Fix |
|---|---|---|
| `InsecureConfiguration: ... missing, weak or dev settings: X` | variable X missing or too short | set it in **both** services; the message names it, never shows its value |
| Pre-deploy failed, deploy stopped | a migration error; old copies keep running | read the pre-deploy log; fix, push again |
| `/readyz` 503 "schema behind" | pre-deploy didn't run | redeploy `api` (pre-deploy runs again), or `railway ssh --service api` then `alembic upgrade head` |
| Worker exits "schema still behind after 10 min" | as above | as above; Railway restarts the worker |
| `GOOGLE_CREDENTIALS_JSON must be ...` | pasted something else | paste the whole key file, or its base64 |
| Health check fails with status 400 | something limits allowed hosts | allow `healthcheck.railway.app` |
| `railway config plan` refuses a service | it still has an old `railway.json` path set | not expected here (we never had one) |
