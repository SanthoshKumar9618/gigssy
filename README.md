# Gigssy Monorepo

Own product. Two-sided hyperlocal same-day gig marketplace (`docs/` + `backend/` + `admin/` + `website/` + `app/`).

## Repository Layout

| Directory | Stack | Purpose |
|---|---|---|
| [`backend/`](backend/) | Python 3.12+, FastAPI, SQLAlchemy 2.0, Alembic | Modular monolith (10 bounded-context modules + workers) |
| [`backend/sql/`](backend/sql/) | PostgreSQL 16 + PostGIS | **Single source of truth** for the 11-schema DDL (`gigssy_schema.sql`), used by Alembic, Docker, CI and `docker-compose` |
| [`admin/`](admin/) | React 18, TypeScript, Vite | Staff Admin & Ops Console (`/admin/*`) |
| [`website/`](website/) | React 18, TypeScript, Vite | Public website (gigssy.com) |
| [`app/`](app/) | Expo, React Native, Expo Router (TypeScript) | Mobile app for Freelancers ("Find work") & Clients ("Need help") |
| [`docs/`](docs/) | PDF exports | Architecture specs (01–10) and client-facing documents; see [`docs/README.md`](docs/README.md) |
| [`.github/`](.github/) | GitHub Actions | CI/CD workflows for `backend`, `web`, and `app` |

## New here? Start with the Developer Guide

📘 **[DEVELOPER_GUIDE.md](DEVELOPER_GUIDE.md)** covers the commands you run yourself (venv, Docker, Alembic, Supabase, backend, Git), five per topic, each with why it exists, plus diagrams, interview questions, the Phase 1 plan and fixes for real errors.

## Quick Start (Local Stack)

```bash
docker compose up --build
```

- Postgres + PostGIS: `localhost:${GIGSSY_DB_PORT:-5432}` (dev credentials in `docker-compose.yml`, local only). Set `GIGSSY_DB_PORT` in a root `.env` if 5432 is taken.
- Database only: `docker compose up -d db`, then `cd backend && alembic upgrade head` (see [`backend/README.md`](backend/README.md#database))
- Backend API: `http://localhost:8080/healthz`, `http://localhost:8080/readyz` (checks the DB) and `http://localhost:8080/docs`
- Staff console (`--profile web`): `http://localhost:5173` (or `cd admin && npm install && npm run dev`)
- Public website (`--profile web`): `http://localhost:5174` (or `cd website && npm install && npm run dev`)
- Mobile App: `cd app && npm install && npx expo start`
