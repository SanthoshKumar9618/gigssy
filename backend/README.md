# Gigssy Backend — Modular Monolith (FastAPI + Workers)

Python 3.12+ modular monolith implementing Docs 02–09:
- **10 domain modules** under `gigssy/modules/`: `identity`, `trust`, `jobs`, `payments`, `chat`, `reviews`, `safety`, `notifications`, `media`, `admin`
- **4 layers per module**: `api/`, `application/`, `domain/`, `infra/` + top-level `__init__.py` public surface
- **Shared kernel & resilience**: `gigssy/shared/` (`Money`, `new_id()` UUIDv7, `DomainEvent`, `DomainError`, `retry`, `CircuitBreaker`, `EventOutbox`)
- **Background workers**: `python -m gigssy.workers` (outbox relay + scheduled maintenance)
- **Migrations**: Alembic (`migrations/versions/0001_initial_schema.py` applying `sql/gigssy_schema.sql`)

## Local setup

```bash
python -m venv .venv
source .venv/bin/activate  # or .venv\Scripts\Activate.ps1 on Windows
pip install -e ".[dev]"
pytest -q
mypy --strict gigssy/shared gigssy/modules/*/domain gigssy/modules/*/application
ruff check .
```

## Database

The schema (`sql/gigssy_schema.sql`, doc 4) is applied **only through Alembic**, locally, in CI and in the Cloud Run `migrate` job.

| Database | Used for | `DATABASE_URL` |
|---|---|---|
| Local Docker (`postgis/postgis:16-3.4`) | Development and automated tests | `postgresql+asyncpg://gigssy:gigssy@localhost:<GIGSSY_DB_PORT>/gigssy` |
| Supabase | Manual testing | `SUPABASE_DATABASE_URL` in `backend/.env` |

**Local (from the repo root, then `backend/`):**

```powershell
docker compose up -d db          # host port = GIGSSY_DB_PORT in the root .env (default 5432)
cd backend
alembic upgrade head             # creates 11 schemas, 43 tables, 1 view, seed data
alembic current                  # -> 0001_initial_schema (head)
pytest -q                        # includes tests/test_db_integration.py (skipped if no DB)
```

**Supabase (manual testing):** put a working connection string in `SUPABASE_DATABASE_URL`, then run Alembic with it (a real environment variable overrides `backend/.env`):

```powershell
$env:DATABASE_URL = (Select-String -Path .env -Pattern '^SUPABASE_DATABASE_URL=(.+)$').Matches[0].Groups[1].Value; alembic upgrade head; Remove-Item Env:DATABASE_URL
```

Reset local data: `docker compose down -v` (deletes the `pgdata` volume), then `docker compose up -d db` and `alembic upgrade head`.

`GET /readyz` returns `200 {"status":"ready"}` only when Postgres answers. Otherwise it returns `503 {"status":"not_ready"}`. `GET /healthz` reports only that the process is up.

## Run API & Worker

```bash
uvicorn gigssy.main:app --reload --port 8080
python -m gigssy.workers
```
