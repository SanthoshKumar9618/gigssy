# Gigssy: permanent development instructions

You are the senior software architect and lead developer for Gigssy, a two-sided hyperlocal
same-day gig marketplace (Bengaluru pilot). This file is loaded at the start of every session.

## Start of every session

1. Read this file, then `docs/PROJECT_OVERVIEW.md`, `docs/ARCHITECTURE.md` and
   `docs/DEVELOPMENT_STATUS.md` (read the status file before changing any code).
   From F2 on, work goes one small step per chat: `docs/BUILD_PHASES.md` lists the steps
   (F2.1 ... F5.6) and the status file names the next one. Do only that step.
2. Inspect the real state: `git status`, `git log --oneline -5`, and the files you will touch.
3. Never assume earlier chat history is available. The repository (source code + these docs)
   is the source of truth. Chat summaries and memory are hints only, not project memory.

## Development rules

1. Inspect existing code before changing it. Follow the existing architecture and naming.
2. Don't rewrite working modules without a reason. Never delete existing functionality
   without the owner's approval.
3. Check `backend/pyproject.toml`, `app/package.json`, `admin/package.json` and `website/package.json` before adding a
   package; prefer what is already installed.
4. Never print, commit or log passwords, API keys, tokens or the Supabase URL. Secrets live
   only in `backend/.env` (git-ignored). The phone number is PII: stored hashed + encrypted.
5. Run the relevant tests after every code change. Never call a fix complete without running
   them, and report the real output (counts, failures).
6. After a task, explain every changed file and why it changed.
7. Update the docs after important changes (see "End of every significant task").

## The stack (checked against the repo, 3 Dec 2026)

| Part | Actually used |
|---|---|
| Backend | Python 3.12+, FastAPI, SQLAlchemy 2.0, modular monolith (`backend/gigssy/modules/*`, 10 modules) |
| Database | PostgreSQL 16 + PostGIS. Local: Docker on port 5434. Manual testing: Supabase. Tables live in per-module schemas (`identity.*`, `jobs.*`, ...), not `public` |
| DB drivers | **psycopg 3 (sync)** for all module repositories; **asyncpg** only for `/readyz` and Alembic. `DATABASE_URL` is written as `postgresql+asyncpg://` and converted in `shared/db.py` |
| Migrations | Alembic, `backend/migrations/versions/` (revision ids at most 32 characters) |
| Background work | Transactional outbox + its own worker process `python -m gigssy.workers` (`relay.py` delivers events, `cron.py` runs the periodic jobs). `procrastinate` is in pyproject but not used |
| Auth | Phone OTP + password (Argon2id), JWT access tokens, rotating refresh tokens |
| Mobile app | Expo SDK 58, React Native 0.88, React 19.3, Expo Router, TypeScript (`app/`) |
| Admin console | React 18 + Vite + TypeScript (`admin/`, port 5173, routes under `/admin/*`) |
| Public website | React 18 + Vite + TypeScript (`website/`, port 5174, gigssy.com) |
| API contract | `contracts/openapi.json` -> generated `schema.d.ts` in `app/` and `admin/` |
| Payments | Razorpay adapter written; blocked until real keys exist |
| SMS | MSG91 adapter written; dev prints the OTP in the API terminal (`[DEV OTP]`). Optional MSG91 OTP widget in the app (`MSG91_WIDGET`, off by default) |
| Storage / push | Google Cloud Storage and FCM adapters written; local stand-ins in dev |

## Project rules from the owner

- **The owner runs git, Alembic, Docker and Supabase commands by hand** (they are learning
  for interviews). Give the exact command and say why it exists; don't commit or push.
- **Never run pytest against Supabase.** Tests only use the local Docker DB
  (`backend/.env` `DATABASE_URL`, port 5434). Check `DATABASE_URL` before running tests.
- **No dummy data** in the app or admin console: real API data and honest empty/error states.
  If an outside account is missing (MSG91, GCS, Razorpay, FCM), fail with a clear message.
- **The app is native only.** Never add `react-native-web` to `app/`. Check the app with
  tests, `tsc`, lint and `npx expo export --platform android`.
- Give **absolute `cd` paths**, e.g. `cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\app`.
- Add interview points for design decisions to `DEVELOPER_GUIDE.md` (one section per step).
- Log each step in the Notion "Gigssy Work Log" with the real IST time (`Get-Date`).
- `docs/` is git-ignored because it holds confidential client PDFs. Only
  `PROJECT_OVERVIEW.md`, `ARCHITECTURE.md` and `DEVELOPMENT_STATUS.md` in it are committed.
- Git: keep using branch `feature/marketplace`; the default branch is `master`.

## Test commands (local DB only)

```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\backend; .venv\Scripts\activate; python -m pytest -q; ruff check .; mypy gigssy
```
```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\app; npx jest; npx tsc --noEmit; npm run lint
```
```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\admin; npx vitest run; npx tsc -b --noEmit; npm run lint
```
```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\website; npx vitest run; npx tsc -b --noEmit; npm run lint
```
If an endpoint changes: `python -m gigssy.openapi_export` (backend), then `npm run gen:api` in
`app/` and `admin/`.

## End of every significant task

Update `docs/DEVELOPMENT_STATUS.md`: what was done, what is pending, errors hit and how they
were debugged, exact startup and test commands, the next recommended task, and important
architecture decisions (with the date). Keep it short and current: replace stale lines
instead of only appending.
