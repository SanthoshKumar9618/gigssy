# Gigssy Bundle — Structure & Project Audit

**Date:** 30 Nov 2026 · **Scope:** every folder and file in `gigssy_bundle/` (excluding `.venv` and tool caches)

## 1. Final folder structure

```
gigssy_bundle/
├── .github/workflows/        backend.yml · web.yml · mobile.yml
├── backend/                  FastAPI modular monolith
│   ├── gigssy/
│   │   ├── modules/          10 bounded contexts × (api · application · domain · infra)
│   │   ├── shared/           kernel, db, errors, outbox, resilience, observability
│   │   └── workers/          outbox relay + cron
│   ├── migrations/           Alembic (0001 applies sql/gigssy_schema.sql)
│   ├── sql/                  gigssy_schema.sql  ← single source of truth
│   ├── tests/
│   ├── Dockerfile · .dockerignore (new) · pyproject.toml · alembic.ini
├── web/                      React + Vite (public site + /admin console)
│   ├── src/{api,components,pages,styles}
│   ├── Dockerfile · nginx.conf (new) · .dockerignore (new)
├── app/                      Expo / React Native mobile app
│   ├── app/                  Expo Router screens: (auth), (tabs), chat, jobs, unlock
│   └── src/{api,components,hooks,state,theme}
├── docs/
│   ├── README.md (new)       index + naming convention
│   ├── architecture/         01–10 design specs
│   └── client/               Project Flow Document (GIG-PFD-001), Build Pipeline Guide
├── docker-compose.yml · README.md · .gitignore · AUDIT_REPORT.md
```

## 2. Structural changes made

| Change | Before | After | Why |
|---|---|---|---|
| Removed duplicate schema | `database/gigssy_schema.sql` **and** `backend/sql/gigssy_schema.sql` (byte-identical) | `backend/sql/gigssy_schema.sql` only | Two copies drift. Alembic, CI and the backend Docker image all read `backend/sql`, and that file must live inside the backend build context, so it is the copy kept. |
| Grouped docs | 12 PDFs flat in `docs/`, two naming styles | `docs/architecture/` (01–10) and `docs/client/` (2) | Splits internal design specs from client-facing documents. |
| Renamed PDFs | `Gigssy - 04 Database Design & DDL.pdf` | `04_Database_Design_and_DDL.pdf` | No spaces, `&`, `()` or `,` in file names, so they are safe in links, shells and CI. |
| | `Gigssy_Project_Flow_Document_GIG-PFD-001_v1.0.pdf` | `GIG-PFD-001_Project_Flow_Document_v1.0.pdf` | The document ID comes first. |

**Rename log (old → new):**

- `Gigssy - 01 Features & System Design Fundamentals.pdf` → `architecture/01_Features_and_System_Design_Fundamentals.pdf`
- `Gigssy - 02 Architecture Styles.pdf` → `architecture/02_Architecture_Styles.pdf`
- `Gigssy - 03 High-Level Design (HLD).pdf` → `architecture/03_High_Level_Design_HLD.pdf`
- `Gigssy - 04 Database Design & DDL.pdf` → `architecture/04_Database_Design_and_DDL.pdf`
- `Gigssy - 05 Low-Level Design (LLD).pdf` → `architecture/05_Low_Level_Design_LLD.pdf`
- `Gigssy - 06 Domain-Driven Design (DDD).pdf` → `architecture/06_Domain_Driven_Design_DDD.pdf`
- `Gigssy - 07 Design Patterns.pdf` → `architecture/07_Design_Patterns.pdf`
- `Gigssy - 08 Distributed Systems.pdf` → `architecture/08_Distributed_Systems.pdf`
- `Gigssy - 09 Infrastructure Design.pdf` → `architecture/09_Infrastructure_Design.pdf`
- `Gigssy - 10 Build Phases Backend, Database, App & Admin.pdf` → `architecture/10_Build_Phases_Backend_Database_App_Admin.pdf`
- `Gigssy_Project_Flow_Document_GIG-PFD-001_v1.0.pdf` → `client/GIG-PFD-001_Project_Flow_Document_v1.0.pdf`
- `Gigssy_Build_Pipeline_Client_Guide.pdf` → `client/Build_Pipeline_Client_Guide.pdf`

References updated: `docker-compose.yml` (schema mount), `.github/workflows/backend.yml` (path filters), root `README.md`.

## 3. Bugs found and fixed

| # | Severity | File | Problem | Fix |
|---|---|---|---|---|
| 1 | **High** | `backend/Dockerfile` | `COPY alembic.ini sql ./` copies the *contents* of `sql/` into `/app`, so the image has `/app/gigssy_schema.sql`. The migration reads `/app/sql/gigssy_schema.sql`, so the deploy job's `migrate` step would fail with FileNotFoundError. | `COPY sql ./sql` on its own line |
| 2 | **High** | `web/Dockerfile` | Default nginx with no SPA fallback: refreshing or deep-linking `/admin/kyc`, `/safety` etc. returns 404. | Added `web/nginx.conf` (`try_files … /index.html`, long cache for `/assets/`) |
| 3 | **Medium** | `web/` (no `.dockerignore`) | `COPY . .` copied the local `.env` into the build, so Vite would bake local dev `VITE_*` values into the production bundle. It also copied `node_modules`. | Added `web/.dockerignore` |
| 4 | **Medium** | `backend/` (no `.dockerignore`) | Every build sent about 231 MB of context (`.venv` alone is 213 MB) and included `.env` (with `JWT_SECRET`, Razorpay keys) in the context. | Added `backend/.dockerignore` |
| 5 | Low | `.github/workflows/backend.yml` | CI was triggered by `database/**`, but it tested `backend/sql`. An edit to `database/` ran CI against the other copy. | Resolved by having a single copy; path filter updated |
| 6 | Low | `.gitignore` | `*.egg-info/` and `.import_linter_cache/` were not ignored. | Added |

## 4. Verification

| Check | Result |
|---|---|
| `pytest` (backend) | ✅ 29 passed (before and after the changes) |
| `ruff check` | ✅ All checks passed |
| `lint-imports` (layer and module contracts) | ✅ 2 kept, 0 broken |
| `mypy --strict` (shared + domain + application) | ✅ No issues in 47 files |
| Stale references to `database/` | ✅ None left |
| `web/` and `app/` typecheck, lint, tests | ⚠️ **Not run**: `node_modules` is not installed in either project |
| Docker image builds | ⚠️ **Not run** locally |

## 5. Open issues (need your decision, not changed)

1. **`.gitignore` excludes `docs/` and every `*.pdf`.** The README presents `docs/` as part of the repo, but none of the specs would ever be committed. If this is on purpose (the client documents are marked *Confidential*), keep it. If not, remove the `# Docs & PDFs` block.
2. **Not a git repository.** There is no version history, so the CI workflows cannot run yet. Recommended: `git init` and a first commit before the next round of changes.
3. **Table count does not match.** Doc 04, the Alembic migration docstring and the old README all say "44 tables". The SQL has **37 base tables + 6 monthly partitions = 43** `CREATE TABLE`s, plus 1 view (`identity.public_profiles`). Either the doc is counting the view, or one table is missing from the DDL. Confirm against Doc 04 §DDL.
4. **No lockfiles.** There is no `uv.lock`, `package-lock.json` (web) or `package-lock.json` (app). The Dockerfiles and CI fall back to unpinned `npm install` and `uv pip compile`, so builds are not reproducible.
5. **Mobile app version** in `app/package.json` is `1.0.0`, while backend and web are `0.1.0`.
6. **Deprecation warning** in the backend tests: Starlette's `TestClient` on `httpx` is deprecated. This is harmless for now.
7. **`backend/gigssy.egg-info/`** is a leftover from `pip install -e`. It is ignored now and safe to delete.

## 6. Ready for next step

`docs/` now has room for a methodology section (for example `docs/process/` for Agile / Scrum artifacts: sprint plan, backlog, Definition of Done, ceremonies), indexed from `docs/README.md`.
