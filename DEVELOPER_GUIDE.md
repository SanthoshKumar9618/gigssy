# Gigssy Developer Guide: Commands You Run Yourself

> **Read this before starting work.** Each section gives you **five commands**, says **why** each one exists, and ends with the **interview questions** it prepares you for. Every command here was run for real on this project on 30 Nov 2026.

All commands are for **PowerShell** on Windows, starting from the repo root `D:\Gigssy_Architecture_Bundle\gigssy_bundle`.

**Contents**

1. [The big picture (diagrams)](#1-the-big-picture)
2. [Python virtual environment: 5 commands](#2-python-virtual-environment)
3. [Docker: 5 commands](#3-docker-local-database)
4. [Alembic migrations: 5 commands](#4-alembic-database-migrations)
5. [Supabase migration: 5 commands](#5-supabase-migration-manual-testing-db)
6. [Backend run and test: 5 commands](#6-run-and-test-the-backend)
7. [Git and GitHub: 5 commands](#7-git-and-github)
8. [Your daily workflow](#8-your-daily-workflow)
9. [Phase 1 plan: what you do vs what Claude does](#9-phase-1-identity-on-postgres)
10. [Troubleshooting: real errors from this project](#10-troubleshooting-real-errors-we-hit)

---

## 1. The big picture

### 1.1 How a request flows through Gigssy

```mermaid
flowchart LR
    A["📱 Mobile app<br/>(Expo / React Native)"] -->|HTTPS /v1/...| B["⚙️ FastAPI API<br/>backend/gigssy"]
    W["🖥️ Admin web<br/>(React / Vite)"] -->|HTTPS /admin/v1/...| B
    B -->|SQL via SQLAlchemy + asyncpg| D[("🐘 Postgres + PostGIS")]
    B -->|writes event to ops.outbox| D
    D -->|relay reads outbox| K["🔁 Worker<br/>python -m gigssy.workers"]
    K -->|push / SMS| N["📣 FCM / SMS"]
    R["💳 Razorpay"] -->|signed webhook| B
```

**Interview line:** "It's a modular monolith: one FastAPI deployable split into 10 domain modules, one Postgres, and a worker that consumes a transactional outbox, so side effects like push notifications never get lost or sent twice."

### 1.2 Which database is used where

```mermaid
flowchart TB
    subgraph Laptop["Your laptop"]
        C["backend code"] -->|DATABASE_URL<br/>localhost:5434| L[("Local Docker Postgres<br/>gigssy_bundle-db-1")]
    end
    subgraph Cloud["Supabase (Tokyo)"]
        S[("Supabase Postgres<br/>manual testing")]
    end
    C -. "only when you set<br/>DATABASE_URL = SUPABASE_DATABASE_URL" .-> S
    G["GitHub Actions CI"] -->|fresh PostGIS container per run| T[("CI Postgres")]
```

| Database | When | How it gets the schema |
|---|---|---|
| Local Docker | Every day, automated tests | `alembic upgrade head` |
| Supabase | Manual testing in a real cloud database | `alembic upgrade head` with the Supabase URL |
| CI (GitHub) | Every push to `main` and every pull request | `alembic upgrade head` in `backend.yml` |

**The rule:** the schema changes **only through Alembic**, never by clicking in the Supabase dashboard and never with hand-run SQL. Then all three databases stay identical.

### 1.3 From code on your laptop to production

```mermaid
flowchart LR
    E["✏️ Edit code"] --> T["🧪 pytest locally"]
    T --> C["📦 git commit"]
    C --> P["⬆️ git push"]
    P --> CI["🤖 GitHub Actions<br/>lint · types · tests"]
    CI -->|green| S["🚀 Staging<br/>(Cloud Run)"]
    S -->|client approves| PR["🌍 Production"]
    CI -->|red| E
```

### 1.4 The 6 build phases (doc 10)

```mermaid
flowchart LR
    P0["✅ Phase 0<br/>Foundations<br/>wk 1–2<br/>DB · CI · Docker"] --> P1["🔨 Phase 1<br/>Identity & Trust<br/>wk 3–4<br/>OTP login · KYC"]
    P1 --> P2["Phase 2<br/>Marketplace<br/>wk 5–8<br/>post · feed · apply · accept"]
    P2 --> P3["Phase 3<br/>Money + chat<br/>wk 9–10<br/>unlock · Razorpay · chat"]
    P3 --> P4["Phase 4<br/>Safety + beta<br/>wk 11–12<br/>ratings · reports · beta"]
    P4 --> P5["Phase 5<br/>Pilot launch<br/>wk 13+"]
```

Phase 0 is mostly done: the database runs locally and on Supabase, the schema is created by migration, `/readyz` checks the DB, and the code is on GitHub.

---

## 2. Python virtual environment

A **virtual environment** (`.venv`) is a private copy of Python plus packages for this project only, so Gigssy's FastAPI version never clashes with another project's.

| # | Command | Why you use it |
|---|---|---|
| 1 | `cd backend` | All Python commands run from the `backend/` folder, because that's where `pyproject.toml`, `alembic.ini` and `.env` live. |
| 2 | `python -m venv .venv` | Creates the virtual environment (once per machine). It already exists here. |
| 3 | `.\.venv\Scripts\Activate.ps1` | Activates it. Your prompt shows `(.venv)`, and `python`, `pytest` and `alembic` now mean *this project's* copies. In `cmd.exe`, use `.venv\Scripts\activate.bat`. |
| 4 | `pip install -e ".[dev]"` | Installs Gigssy plus its dev tools (pytest, ruff, mypy). `-e` = *editable*: your code edits take effect without reinstalling. |
| 5 | `deactivate` | Leaves the venv when you switch to another project. |

Run these one at a time:

```powershell
cd backend
```

```powershell
.\.venv\Scripts\Activate.ps1
```

```powershell
pip install -e ".[dev]"
```

> If PowerShell says *"running scripts is disabled"*, run this once: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`

**Interview questions:**
- *Why a venv?* Isolation and reproducibility: each project pins its own dependency versions.
- *What does `-e` do?* It's an editable install: Python imports your source folder directly instead of a copied package.
- *Where are dependencies declared?* `backend/pyproject.toml` (`[project].dependencies`, plus `[project.optional-dependencies].dev` for tools).

---

## 3. Docker: local database

**Docker** runs software in an isolated **container**. Here it runs Postgres 16 + PostGIS without installing Postgres on Windows. `docker-compose.yml` describes the services: `db`, `migrate`, `api`, `worker` and `web`.

```mermaid
flowchart LR
    db[("db<br/>postgis/postgis:16-3.4")] -->|healthy| m["migrate<br/>alembic upgrade head"]
    m -->|completed| api["api :8080"]
    m -->|completed| wk["worker"]
    api --> web["web :5173<br/>(profile: web)"]
```

| # | Command (from the repo root) | Why you use it |
|---|---|---|
| 1 | `docker compose up -d db` | Starts **only the database** in the background (`-d` = detached). The host port comes from `GIGSSY_DB_PORT=5434` in the root `.env`, because 5432 is used by another project on this machine. |
| 2 | `docker compose ps` | Shows what's running and whether `db` is `healthy`. The healthcheck runs `pg_isready`. |
| 3 | `docker compose logs -f db` | Streams the database logs (`-f` = follow). Use it when something won't connect. Press Ctrl+C to stop following. |
| 4 | `docker exec -it gigssy_bundle-db-1 psql -U gigssy -d gigssy` | Opens a SQL prompt **inside** the container. Try `\dn` (list schemas), `\dt jobs.*` (list tables) and `\q` (quit). |
| 5 | `docker compose down` | Stops and removes the containers. **Your data survives** in the `pgdata` volume. `docker compose down -v` also **deletes the data**; use it for a clean reset, then run Alembic again. |

```powershell
docker compose up -d db
```

```powershell
docker compose ps
```

```powershell
docker exec -it gigssy_bundle-db-1 psql -U gigssy -d gigssy
```

Inside `psql`, try:

```sql
\dn
SELECT code, name, requires_police_check FROM kernel.categories ORDER BY sort_order;
\q
```

**Interview questions:**
- *Image vs container?* An image is the template (`postgis/postgis:16-3.4`); a container is a running instance of it.
- *What is a volume?* Storage that outlives the container. `pgdata` keeps your database when the container is recreated.
- *Why `depends_on: condition: service_healthy`?* So the API doesn't start before Postgres can accept connections. A container that has started isn't necessarily ready.
- *Why the `.dockerignore` files?* They keep `.venv` (213 MB) and `.env` (secrets) out of the build context, for speed and safety.

---

## 4. Alembic: database migrations

A **migration** is a versioned, repeatable change to the database schema, like git commits for your tables. Alembic records which version a database is at in a table called `alembic_version`.

```mermaid
flowchart LR
    F["migrations/versions/<br/>0001_initial_schema.py"] -->|reads| SQL["sql/gigssy_schema.sql<br/>(doc 4 DDL)"]
    F -->|alembic upgrade head| DB[("database")]
    DB -->|alembic_version = 0001| OK["✅ up to date"]
```

| # | Command (inside `backend/`, venv active) | Why you use it |
|---|---|---|
| 1 | `alembic upgrade head` | Applies every migration the database doesn't have yet. On an empty DB this creates **11 schemas, 43 tables, 1 view and the seed data**. Running it again does nothing, safely. |
| 2 | `alembic current` | Shows which version this DB is at. Expected: `0001_initial_schema (head)`. |
| 3 | `alembic history` | Lists every migration in order: the story of the schema. |
| 4 | `alembic revision -m "add job_edits table"` | Creates a new, empty migration file for **your** next schema change. You then write `upgrade()` and `downgrade()`. |
| 5 | `alembic downgrade -1` | Undoes the last migration. **Local only.** Never run it on Supabase or prod unless you mean to drop data. |

```powershell
alembic upgrade head
```

```powershell
alembic current
```

**Interview questions:**
- *Why migrations instead of running SQL by hand?* They're repeatable, reviewable in git, identical in every environment, and they record which version each database is at.
- *What is an "expand-only" migration (doc 9)?* Add new columns or tables first, deploy the code, and drop old ones in a later release. Rolling back the code then never needs a schema rollback.
- *Where does Alembic get the DB address?* `migrations/env.py` reads `DATABASE_URL` through `gigssy/config.py`. A real environment variable beats `backend/.env`.

---

## 5. Supabase migration (manual-testing DB)

Same Alembic commands, pointed at a different database. `backend/.env` holds two URLs:

```text
SUPABASE_DATABASE_URL=postgresql+asyncpg://...pooler.supabase.com:5432/postgres?ssl=require   ← Supabase
DATABASE_URL=postgresql+asyncpg://gigssy:gigssy@localhost:5434/gigssy                       ← local (default)
```

The app uses `DATABASE_URL`. To target Supabase **for one terminal session**, you temporarily set `DATABASE_URL` to the Supabase value.

| # | Command (inside `backend/`, venv active) | Why you use it |
|---|---|---|
| 1 | `$env:DATABASE_URL = (Select-String -Path .env -Pattern '^SUPABASE_DATABASE_URL=(.+)$').Matches[0].Groups[1].Value` | Copies the Supabase URL into `DATABASE_URL` **for this terminal only**. No file is changed, and the password isn't printed. |
| 2 | `alembic current` | **Always check first**: are you on the database you think you are? On Supabase it shows `0001_initial_schema (head)`. |
| 3 | `alembic upgrade head` | Applies any new migrations to Supabase. |
| 4 | `pytest -q tests/test_db_integration.py` | Proves the Supabase schema is correct: 43 tables, 11 schemas, seed data, PostGIS. |
| 5 | `Remove-Item Env:DATABASE_URL` | **Switches back to local.** Forget this and your next `pytest` or `alembic` runs against Supabase. |

```powershell
$env:DATABASE_URL = (Select-String -Path .env -Pattern '^SUPABASE_DATABASE_URL=(.+)$').Matches[0].Groups[1].Value
```

```powershell
alembic current
```

```powershell
Remove-Item Env:DATABASE_URL
```

> ⚠️ **Never paste the Supabase URL into chat, a commit or a screenshot.** It contains the password. `.env` is in `.gitignore` for this reason.
> ℹ️ In the Supabase dashboard, the tables are under **Table Editor → schema dropdown** (`jobs`, `identity`, `payments`, …), not `public`.

**Interview questions:**
- *How do you run the same migration on dev, staging and prod?* The same Alembic history with a different `DATABASE_URL` per environment, supplied from environment variables or a secret manager (12-factor config).
- *Why `ssl=require`?* The connection crosses the internet, so traffic must be encrypted.
- *What is the Supabase "pooler"?* A connection pooler in front of Postgres, so many app instances share a small number of real DB connections.

---

## 6. Run and test the backend

| # | Command (inside `backend/`, venv active) | Why you use it |
|---|---|---|
| 1 | `pytest -q` | Runs all 37 tests, including the 3 that hit the real local DB. Run it **before every commit**. |
| 2 | `ruff check . ; ruff format --check .` | Lint and formatting checks, the same as CI. Fix formatting with `ruff format .`. |
| 3 | `mypy --strict gigssy/shared gigssy/main.py` | Static type check. CI runs it on `shared`, every module's `domain` and every `application` layer. |
| 4 | `uvicorn gigssy.main:app --reload --port 8080` | Starts the API. `--reload` restarts it when you save a file. |
| 5 | `curl.exe http://localhost:8080/readyz` | Asks "is the API up **and** can it reach the DB?" You should get `{"status":"ready","checks":{"database":"ok"}}`. |

Open **http://localhost:8080/docs** in your browser for interactive API docs (Swagger UI), generated automatically from the FastAPI code.

```powershell
pytest -q
```

```powershell
uvicorn gigssy.main:app --reload --port 8080
```

**Interview questions:**
- *`/healthz` vs `/readyz`?* Liveness vs readiness. `healthz` = the process is alive (don't restart me). `readyz` = I can serve traffic, because the DB answers (send me requests). Cloud Run and Kubernetes use them differently.
- *Unit vs integration test?* Unit tests use in-memory fakes and run in milliseconds. Integration tests (`test_db_integration.py`) use a real Postgres and catch SQL and driver bugs. Both bugs we found today (Alembic `qualname`, and multi-statement SQL through asyncpg) only show up against a real DB.
- *Why ports and adapters?* Business rules depend on interfaces (`UserRepository`), not on Postgres. Tests swap in fakes, and production swaps in SQL. That's Dependency Inversion (doc 5).

---

## 7. Git and GitHub

```mermaid
gitGraph
    commit id: "first init"
    branch github-initial
    commit id: "Initial commit (README on GitHub)"
    checkout main
    merge github-initial id: "Merge + resolve README conflict"
    branch feature/identity-postgres
    commit id: "SQL user repository"
    commit id: "SQL sessions + tests"
    checkout main
    merge feature/identity-postgres id: "PR merged"
```

| # | Command | Why you use it |
|---|---|---|
| 1 | `git status` | **Run it constantly.** Shows the branch, changed files and what's staged. It's how you avoid committing the wrong thing. |
| 2 | `git switch -c feature/identity-postgres` | Creates and moves to a new branch for one piece of work, so `main` stays clean and deployable. |
| 3 | `git add <files>` | Stages exactly the files you mean to commit. Prefer naming files over `git add .`, and check `git status` first so nothing like `.env` slips in. |
| 4 | `git commit -m "Identity: Postgres user repository"` | Saves a snapshot with a message saying **why**. Small commits are easy to review and to revert. |
| 5 | `git push -u origin feature/identity-postgres` | Uploads the branch to GitHub. `-u` links it, so later you can type just `git push`. Then open a **Pull Request** on GitHub; CI runs on it. |

Bonus, needed every day: `git pull` downloads and merges teammates' changes before you start work.

Your first exercise is to commit this guide yourself:

```powershell
git status
```

```powershell
git add DEVELOPER_GUIDE.md README.md
```

```powershell
git commit -m "Add developer guide: commands, diagrams, Phase 1 plan"
```

```powershell
git push
```

**Interview questions, with your real story:**
- *"Tell me about a merge conflict you resolved."* "Our GitHub repo was created with its own README commit, and my local repo had a separate first commit, so the push was rejected as non-fast-forward. I pulled with `--allow-unrelated-histories`, Git flagged an add/add conflict in README.md, I resolved the markers keeping both intents, committed the merge, and pushed."
- *Merge vs rebase?* Merge keeps history exactly as it happened and adds a merge commit. Rebase replays your commits on top for a straight line. Never rebase commits others have already pulled.
- *Why `main` instead of `master`?* It's the current GitHub default, and our CI workflows trigger on `main`.
- *How do you keep secrets out of git?* `.gitignore` for `.env`; commit only `.env.example`; scan with `git ls-files` before pushing; rotate any secret that ever leaks.

---

## 8. Your daily workflow

```mermaid
flowchart TD
    S["Start of day"] --> P["git pull"]
    P --> D["docker compose up -d db"]
    D --> V[".\\.venv\\Scripts\\Activate.ps1<br/>(in backend/)"]
    V --> M["alembic upgrade head"]
    M --> B["git switch -c feature/..."]
    B --> E["edit code + tests"]
    E --> T{"pytest -q<br/>ruff check ."}
    T -->|fail| E
    T -->|pass| C["git add · git commit"]
    C --> PU["git push → Pull Request"]
    PU --> CI{"CI green?"}
    CI -->|no| E
    CI -->|yes| MG["Merge to main"]
```

---

## 9. Phase 1: Identity on Postgres

**Goal (doc 10):** a real person signs up with phone OTP, toggles roles and gets verified, with **data saved in Postgres**, not in memory.

**Where we are:** every module's business logic is written and tested, but the storage adapters are all in-memory (`InMemoryUsers`, `InMemoryOtpChallenges`, `InMemorySessionStore`, `InMemoryIdentityUoW` in `backend/gigssy/modules/identity/infra/adapters.py`). Restart the API and every user disappears. Phase 1 replaces them with Postgres adapters behind the **same ports**, so no business rule changes.

```mermaid
flowchart LR
    UC["Use cases<br/>RequestOtp · VerifyOtp · RotateRefreshToken"] --> P["Ports (Protocols)<br/>UserRepository · OtpChallengeRepository<br/>SessionStore · UnitOfWork"]
    P -.today.-> IM["InMemory* adapters"]
    P ==Phase 1==> SQL["Sql* adapters → identity.users,<br/>identity.otp_challenges, identity.sessions"]
```

| Step | Who | What | You learn |
|---|---|---|---|
| 1 | **You** | `git switch -c feature/identity-postgres` | Branching |
| 2 | Claude | Postgres adapters: `SqlUsers`, `SqlOtpChallenges`, `SqlSessionStore`, `SqlIdentityUoW` (one transaction per use case, doc 4) | Repository + Unit of Work patterns |
| 3 | Claude | Phone encryption (`phone_enc`) and the HMAC `phone_hash`, with the key from env | PII protection, hashing vs encryption |
| 4 | Claude | Wire the router to the SQL adapters; keep the in-memory ones for unit tests | Dependency injection |
| 5 | Claude | Integration tests: sign-up → login → refresh → logout, against real Postgres | Integration testing |
| 6 | **You** | `pytest -q`, then in http://localhost:8080/docs: `POST /v1/auth/otp/request` → copy the code from the `[DEV OTP]` line in the uvicorn terminal → `POST /v1/auth/otp/verify` → click **Authorize**, paste the `access_token` → `GET /v1/me` | Running and testing an API |
| 7 | **You** | `docker exec -it gigssy_bundle-db-1 psql -U gigssy -d gigssy` → `SELECT id, display_name, status FROM identity.users;` | Checking data in SQL |
| 8 | **You** | Run section 5 against Supabase; your user appears in the Supabase Table Editor | Multi-environment migrations |
| 9 | **You** | `git add` → `git commit` → `git push -u origin feature/identity-postgres` → open a PR | The full PR flow |

**Phase 1 (Identity part) exit checklist (doc 10):**
- [x] Sign up and log in work end to end, and a user survives an API restart (`test_user_survives_api_restart_and_second_login_is_same_account`)
- [x] OTP rate limit proven: the 4th request for one phone within 10 min is refused (`test_fourth_otp_request_in_10_minutes_is_429`)
- [x] No phone number or OTP appears in any log line (live smoke test; the dev console line shows only the last 4 digits, and it's disabled outside local/test)
- [x] Refresh-token reuse revokes the whole session family (`test_refresh_rotation_and_reuse_revokes_family`)
- [x] Phone stored encrypted with AES-256-GCM, never in plain text (`test_signup_creates_encrypted_user_and_outbox_event`)
- [x] CI's 80% coverage gate passes: **81.95%** (it was already failing on `main` at 74%). `tests/test_module_use_cases.py` adds 26 business-rule tests for Chat, Media, Payments, Reviews and Notifications. Business-logic layers (`domain/` + `application/`, the scope doc 02 names) went from 74.3% to **87.4%**. The 81.95% is measured *without* the database; CI also runs the DB tests, so its number is higher.
- [ ] Still to come in Phase 1: Trust / KYC on Postgres, the real SMS adapter (MSG91 / Twilio) after DLT approval, device registration

### 9.1 How the Identity code is laid out now

```mermaid
flowchart TB
    R["api/router.py<br/>thin endpoints + Bearer auth"] --> W["infra/wiring.py<br/>IdentityServices: fresh UoW per request"]
    W --> UC["application/use_cases.py<br/>RequestOtp · VerifyOtp · RotateRefreshToken · Logout · GetMe · ToggleRoles"]
    UC --> D["domain/models.py<br/>UserAccount · OtpChallenge · rate limits · errors"]
    W --> PG["infra/postgres.py<br/>SqlUsers · SqlOtpChallenges · SqlIdentityUoW · SqlSessionStore"]
    W --> AD["infra/adapters.py<br/>AesGcmPhoneCipher · JwtAccessTokens · ConsoleOtpSender · InMemory* (tests)"]
    PG --> OB["shared/sql_outbox.py<br/>events -> ops.outbox, same transaction"]
```

**Interview points from this phase:**
- *Why a fresh unit of work per request?* It holds an open DB session, and FastAPI runs sync endpoints concurrently in a thread pool, so a shared one would mix transactions between users.
- *Hash vs encrypt the phone?* Both. `phone_hash` (HMAC with a secret pepper) is for **lookup**: deterministic, one-way. `phone_enc` (AES-GCM, random nonce) is for **reveal after unlock**: reversible only with the key. Even equal phones produce different ciphertexts.
- *Why rotate refresh tokens?* If an old token is ever presented again, someone copied it, so we revoke the whole family and force a fresh OTP login.
- *Why `FOR UPDATE` on the OTP row?* Two parallel guesses would both read `attempts = 4` and both get a try. The row lock serialises them, so the 5-attempt limit holds.
- *"Your coverage gate failed. What did you do?"* "I measured coverage per layer first. Narrowing the gate's scope to `domain/` and `application/` would have hidden the problem, because those layers were only at 74% too. So I wrote tests that pin real business rules (chat masks phone numbers before unlock, ratings close after 72 h, KYC files go to the private bucket) instead of lowering the bar."
- *Why do DB tests skip instead of fail when Postgres is down?* So unit tests still run anywhere. CI always provides Postgres, so there the DB tests always run. Watch the "skipped" count: a sudden jump means your database is down.
- *Why Protocol properties, not attributes?* mypy treats Protocol attributes as invariant, so `SqlUsers` couldn't satisfy `users: UserRepository`. Read-only properties are covariant.

---

### 9.2 Trust / KYC: how verification flows

```mermaid
sequenceDiagram
    participant App as 📱 App (user)
    participant API as ⚙️ API
    participant DB as 🐘 Postgres
    participant W as 🔁 Worker
    participant Rev as 🖥️ Reviewer
    App->>API: POST /v1/media/upload-url ×3 (front, back, selfie)
    API->>DB: media.files rows (owner, purpose)
    App->>API: POST /v1/kyc/submissions
    API->>DB: check each photo is yours + right slot; insert kyc_submissions + KycSubmitted (outbox)
    W->>DB: relay KycSubmitted → identity.users.kyc_status = in_review
    Rev->>API: GET /admin/v1/kyc/queue (oldest first)
    Rev->>API: GET /admin/v1/kyc/{id} → 60 s image URLs
    API->>DB: ops.audit_log 'pii.view'
    Rev->>API: POST /admin/v1/kyc/{id}/decision
    API->>DB: decision + KycDecided (outbox) + audit 'kyc.approve' in ONE transaction
    W->>DB: relay KycDecided → kyc_status = verified (≈1 s)
```

**Your hands-on steps for Trust:**

| # | Command / action | You learn |
|---|---|---|
| 1 | Terminal 1 (`backend/`, venv on): `uvicorn gigssy.main:app --reload --port 8080` | The API process |
| 2 | Terminal 2 (`backend/`, venv on): `python -m gigssy.workers` and watch `[worker] relayed N event(s)` | **The worker is a separate process**: that is the "event-driven edge" of the architecture |
| 3 | In http://localhost:8080/docs: log in, then `POST /v1/media/upload-url` with `kyc_id_front`, then `kyc_selfie` | Signed uploads |
| 4 | `POST /v1/kyc/submissions` with both `media_id`s → `GET /v1/me` shows `kyc_status: in_review` | Async badge update |
| 5 | Make yourself a reviewer (below), log in again, then `GET /admin/v1/kyc/queue` → `POST /admin/v1/kyc/{id}/decision` with `{"approve": true}` | Role-based access |
| 6 | See the audit trail (below) | Append-only audit log |

Note: reviewers can't approve their **own** KYC, so use two phone numbers, one user and one reviewer.

Grant the reviewer role (staff roles are never self-service):

```powershell
docker exec -it gigssy_bundle-db-1 psql -U gigssy -d gigssy -c "INSERT INTO identity.user_roles (user_id, role) SELECT id, 'reviewer' FROM identity.users WHERE display_name = 'YOUR NAME';"
```

Read the audit trail (try `UPDATE` or `DELETE` on it: the trigger refuses):

```powershell
docker exec -it gigssy_bundle-db-1 psql -U gigssy -d gigssy -c "SELECT created_at, action, entity_type, actor_id FROM ops.audit_log ORDER BY id DESC LIMIT 10;"
```

See the outbox, the "to-do list" of events the worker relays:

```powershell
docker exec -it gigssy_bundle-db-1 psql -U gigssy -d gigssy -c "SELECT seq, event_type, published_at FROM ops.outbox ORDER BY seq DESC LIMIT 10;"
```

**Interview points from Trust / KYC:**
- *"How do modules talk if they can't import each other?"* Each module declares the port it needs (Trust's `MediaLookup`). Media publishes a gateway. One **composition root** (`gigssy/composition.py`, outside `modules/`) plugs one into the other. import-linter enforces it in CI. That's the customer-supplier pattern from doc 6.
- *"What's the transactional outbox, and why not just call Identity directly?"* The decision, its `KycDecided` event and its audit row commit in **one** transaction. A worker relays the event later. If the worker is down, nothing is lost: the badge catches up when it restarts. A direct call could succeed for Trust and fail for Identity, leaving them out of sync forever.
- *"What's a poison message?"* An event whose handler always fails. Without care it blocks the queue forever. Our relay parks it in `ops.dead_letters` for an admin to replay and moves on.
- *"Why `FOR UPDATE SKIP LOCKED`?"* So you can run several workers. Each one grabs different rows, and none waits on another.
- *"How do you stop someone verifying with stolen photos?"* Every `media_id` is checked for **owner** and **purpose** before the submission is accepted. A wrong owner gets the same "not found" as a missing file, so attackers can't probe which IDs exist.
- *Bug we found in the smoke test:* the worker's `print` output vanished. When stdout isn't a terminal (Docker, a file), Python buffers it. Fix: `flush=True` (or `PYTHONUNBUFFERED=1`, which the Dockerfile already sets).

### 9.3 Admin web console: KYC review (React)

The staff console (`web/`, http://localhost:5173/admin) now talks to the real API: staff sign in with phone OTP, and only `reviewer` / `admin` accounts get in.

```mermaid
flowchart LR
    L["/admin/login<br/>phone → OTP"] --> G{"AdminLayout guard"}
    G -->|no session| L
    G -->|signed in, not staff| NA["Not authorised page"]
    G -->|reviewer / admin| Q["/admin/kyc<br/>queue polls every 30 s"]
    Q -->|click Review| D["GET /admin/v1/kyc/{id}<br/>pii.view audited · images 60 s"]
    D -->|Approve / Reject + reason| X["POST …/decision<br/>audited · KycDecided"]
```

**Web commands (in `web/`):**

| # | Command | Why |
|---|---|---|
| 1 | `npm ci` | Installs **exactly** the versions in `package-lock.json` (what CI uses). `npm install` may update the lockfile; `npm ci` never does |
| 2 | `npm run dev` | Dev server on :5173 with hot reload |
| 3 | `npm test` | Vitest: 29 tests (token refresh, open-redirect guard, SLO colours) |
| 4 | `npm run typecheck ; npm run lint` | TypeScript strict + ESLint, the same as CI |
| 5 | `npm run build` | Production bundle in `dist/`, served by nginx in Docker |

**Try it:** run the API (`uvicorn … --port 8080`), the worker, and `npm run dev`. Open http://localhost:5173/admin, sign in with your reviewer phone (the code is in the API terminal), review a submission, and approve it. The applicant's `GET /v1/me` turns `verified` within about 1 second.

**Interview points from the console:**
- *Where do you keep tokens in a browser?* The access token in **memory only** (gone on reload, unreadable from storage by injected script). The refresh token in **sessionStorage** (survives reload, dies with the tab). Every storage call is wrapped in try/catch, because privacy modes block storage.
- *Why does the client share one refresh between parallel requests?* Three requests hit 401 together. Three refreshes would present the same refresh token three times, and the backend reads reuse as theft and revokes the session. One shared promise means one refresh.
- *Why is "open submission" a mutation, not a query?* Opening writes a `pii.view` audit row. A query would re-run on window focus or StrictMode double-mount and write fake "views". It must be a deliberate click.
- *What's an open redirect?* A login page that sends you to `?from=//evil.com` after sign-in. `safeAdminRedirect` only allows paths inside `/admin`, and the tests cover `//`, `/\`, and full URLs.
- *Is hiding the menu enough for security?* No. The UI guard is convenience. The **API** enforces `reviewer` on every `/admin/v1` route (a router-level dependency), which the backend tests check.

## 11. Phase 2a: Marketplace core (jobs on Postgres)

```mermaid
flowchart LR
    C["Client (verified)"] -->|POST /v1/jobs| J[("jobs.jobs<br/>address encrypted<br/>PostGIS location")]
    F["Freelancer"] -->|GET /v1/jobs?lat&lng| FEED["Nearby feed<br/>URGENT → TODAY → nearest<br/>area only, no address"]
    FEED --> J
    F -->|POST /jobs/{id}/applications| GATE{"Eligibility chain<br/>suspended? KYC? police?"}
    GATE -->|ok| A[("jobs.applications")]
    C -->|POST /applications/{id}/accept| LOCK["SELECT … FOR UPDATE<br/>on the job row"]
    LOCK -->|slot free| OK["accepted · ApplicantAccepted"]
    LOCK -->|last slot taken| FULL["409 SLOTS_FULL"]
```

**Your hands-on steps (http://localhost:8080/docs):**

| # | Action | You learn |
|---|---|---|
| 1 | Log in as a client with a **verified** KYC (approve one in the console, section 9.3), then `POST /v1/jobs` | BR-01: only verified clients post |
| 2 | As a second, verified user: `GET /v1/jobs?lat=12.97&lng=77.64&radius_km=10` | The PostGIS feed: distance, ranking, no address |
| 3 | `POST /v1/jobs/{id}/applications`, then `GET /v1/jobs/{id}` → `address_revealed: false` | BR-06: trust before contact |
| 4 | As the client: `GET /v1/jobs/{id}/applications`, then `POST /v1/applications/{id}/accept` | The row-locked accept |
| 5 | See the rows (below) | How the outbox records `JobPosted`, `ApplicationSubmitted`, `ApplicantAccepted` |

```powershell
docker exec -it gigssy_bundle-db-1 psql -U gigssy -d gigssy -c "SELECT title, status, filled_slots, slots, applications_count, ST_AsText(location) FROM jobs.jobs ORDER BY created_at DESC LIMIT 5;"
```

See the PostGIS plan yourself. On a small table you'll see a scan; at 20,000 rows the test proves it switches to `jobs_open_geo`:

```powershell
docker exec -it gigssy_bundle-db-1 psql -U gigssy -d gigssy -c "EXPLAIN SELECT id FROM jobs.jobs WHERE status='open' AND ST_DWithin(location, ST_SetSRID(ST_MakePoint(77.6,12.97),4326)::geography, 3000);"
```

**Interview points from Phase 2a:**
- *"How do you stop two clients filling the last slot twice?"* `SELECT … FOR UPDATE` on the job row inside the accept transaction. The second request waits for the lock, then sees `filled_slots == slots` and gets `409 SLOTS_FULL`. The test fires both at once with a `threading.Barrier`. A DB `CHECK (filled_slots <= slots)` is the second line of defence.
- *"Why keyset (cursor) pagination, not OFFSET?"* New jobs arrive while someone scrolls. OFFSET then skips or repeats items, and it gets slower with every page. A cursor of `(rank, distance, id)` means "continue after this exact row": stable and index-friendly.
- *"Your index wasn't used. Is that a bug?"* Not on a small table. Postgres's cost model rightly prefers a scan. The test seeds 20,000 jobs, runs `ANALYZE`, checks the plan, and **rolls back**. Always test plans at realistic data sizes.
- *"Why does the repository replay status steps?"* The DB trigger allows only legal single steps (`open → in_progress → completed`), as a last line of defence. The aggregate records each step, and the repository writes them in order, so both rule layers agree.
- *"Why encrypt the address but not the location?"* The pin must be searchable (`ST_DWithin`), so it stays in clear but is never sent before unlock. The street address is never searched, so it's AES-GCM encrypted with its own purpose label (`job_address`): a phone ciphertext can't be decrypted as an address.
- *"How do modules check each other without imports?"* Jobs declares `ApplicantDirectory`, and the composition root builds it from Identity's badges. "Blocked by client" waits for Safety in Phase 4: the port already exists, so wiring it is one line.

## 12. Phase 2b: Notifications (inbox, nearby fan-out, daily cap)

```mermaid
flowchart LR
    POST["POST /v1/jobs"] -->|same transaction| OB[("ops.outbox<br/>JobPosted")]
    OB -->|worker relay, every 1 s| H["notifications.nearby"]
    H --> CAND["notify.preferences<br/>alert point within<br/>the user's radius (GiST)"]
    CAND --> AUD["Identity: active freelancer<br/>+ matching skill"]
    AUD --> INBOX[("notify.inbox<br/>UNIQUE (user, event)")]
    INBOX -->|only new rows| CAP{"BR-19<br/>push on? quiet hours?<br/>&lt; 20 pushes today (IST)?"}
    CAP -->|yes| PUSH["push (console now, FCM later)<br/>sets pushed_at"]
    CAP -->|no| STAY["inbox only"]
```

What's new:
- **Migration `0002_notify_alert_location`** adds `notify.preferences.alert_location` (where "jobs near me" is measured from, with its own GiST index) and `notify.inbox.pushed_at` (the daily cap counts pushes, not inbox rows).
- **API:** `GET /v1/inbox?limit&before`, `POST /v1/inbox/read` (`{"item_ids": [...]}`, or `{}` for all), `GET|PUT /v1/me/notification-prefs` (radius, cap, quiet hours, `alert_lat`/`alert_lng`).
- **Worker handlers:** `JobPosted` → nearby freelancers; `ApplicationSubmitted` → the client; `ApplicantAccepted` → the freelancer.
- Jobs events now also carry `client_id` and `title`. Adding fields keeps the event at v1, because old consumers just ignore them.

**Your hands-on steps.** First, the migration. Local Docker is already on `0002`; Supabase is not:

```powershell
cd backend; .venv\Scripts\alembic current
```

```powershell
$env:DATABASE_URL = (Select-String -Path .env -Pattern '^SUPABASE_DATABASE_URL=(.+)$').Matches[0].Groups[1].Value; .venv\Scripts\alembic upgrade head; Remove-Item Env:DATABASE_URL
```

(If `SUPABASE_DATABASE_URL` isn't set in your shell, copy it from `backend/.env`.) To practise rolling back, run this on local Docker only, then `upgrade head` again:

```powershell
.venv\Scripts\alembic downgrade -1
```

| # | Action (http://localhost:8080/docs) | You learn |
|---|---|---|
| 1 | Freelancer: `PUT /v1/me/notification-prefs` with `alert_lat: 12.97, alert_lng: 77.64` | Where alerts are measured from |
| 2 | Client (another user): `POST /v1/jobs` near that point | The outbox row is written with the job |
| 3 | Start the worker: `python -m gigssy.workers` (or `docker compose up worker`) | Relay → handler → inbox |
| 4 | Freelancer: `GET /v1/inbox` → one `job_nearby` item | Inbox = source of truth |
| 5 | Apply, then accept as the client, and check both inboxes | `application_new`, `application_accepted` |

```powershell
docker exec -it gigssy_bundle-db-1 psql -U gigssy -d gigssy -c "SELECT type, title, pushed_at IS NOT NULL AS pushed, read_at FROM notify.inbox ORDER BY created_at DESC LIMIT 10;"
```

**Interview points from Phase 2b:**
- *"How do you avoid a dual write (DB commit + push)?"* The job and its `JobPosted` event commit together (transactional outbox). The push happens later in the worker, after the inbox row is committed. If the push fails, the inbox still has it: "pushes are hints, the inbox is the truth".
- *"At-least-once delivery means duplicates. How do you avoid double pushes?"* `notify.inbox` is `UNIQUE (user_id, source_event_id)`. The insert uses `ON CONFLICT DO NOTHING RETURNING id`, and only rows that are really new get a push. A redelivered event changes nothing (`test_redelivered_event_does_not_duplicate_inbox_or_push`).
- *"Each user has their own radius. How is that still indexed?"* A per-row radius alone can't use the GiST index. So the query has two `ST_DWithin`s: one with a constant (the 25 km cap), which uses `preferences_alert_geo`, and then each user's own radius on that small set. Check it with `EXPLAIN` (section 11 shows how).
- *"How do you enforce '20 pushes a day'?"* Count `job_nearby` rows with `pushed_at` since **midnight IST** (one query for the whole batch, never one per user). Above the cap, the inbox row is still written. Only the push is skipped.
- *"What if the worker falls behind during a burst of URGENT posts?"* Doc 8 backpressure: if a `JobPosted` waited more than 2 minutes, the fan-out radius drops to 2 km. Fewer recipients, so it catches up faster.
- *"Why ask Identity for skills instead of joining its tables?"* Module boundaries. Notifications owns `notify.*`. Identity answers "which of these users are active freelancers with this skill?" through a function the composition root passes in. It's one batched query (no N+1). Users with no skills chosen yet get every category.

## 13. Phase 2c: Job expiry sweep (BR-17)

**Rule:** an `open` job with **no filled slot** expires at its **start time**. Its pending applications become `cancelled`, a `JobExpired` event goes out, and the client gets a `job_expired` inbox item. A job with even one accepted person never expires.

```mermaid
flowchart LR
    W["worker loop<br/>every 5 min"] --> F["SELECT due ids<br/>(index jobs_due_expiry)"]
    F --> L["per job: own transaction<br/>SELECT … FOR UPDATE"]
    L --> R{"Job.expire(now)<br/>still open + 0 filled?"}
    R -->|yes| E["expired · pending → cancelled<br/>JobExpired → outbox"]
    R -->|no, someone was accepted| S["skip (rollback, nothing changed)"]
```

- **Migration `0003_jobs_due_expiry_index`:** a partial index `(starts_at) WHERE status='open' AND filled_slots=0`.
- **Fixed:** `workers/cron.py` had a bulk `UPDATE … SET status='expired' WHERE status IN ('open','filled')`. The DB trigger rejects `filled → expired`, it used the wrong time (`ends_at`), and it skipped the aggregate (no event, pending applications left hanging). It's gone. The sweep is the `ExpireDueJobs` use case, run from `python -m gigssy.workers`.

**Your steps:** run `alembic upgrade head` again (local and Supabase, as in section 12). Then post a job, backdate it and start the worker:

```powershell
docker exec -it gigssy_bundle-db-1 psql -U gigssy -d gigssy -c "UPDATE jobs.jobs SET starts_at = now() - interval '5 minutes', ends_at = now() + interval '3 hours' WHERE id = '<job id>';"
```

```powershell
cd backend; .venv\Scripts\python -m gigssy.workers
```

The worker sweeps once at startup and prints `expired 1 unfilled job(s) (BR-17)`.

**Interview points from Phase 2c:**
- *"Why not one bulk UPDATE?"* It bypasses the domain: no event, no cascade to applications, and a different rule from the one the API enforces. Load the aggregate, call `expire()`, save, outbox. Same path as every other state change.
- *"What if a client accepts while the sweep runs?"* The SELECT is only a hint. Each job is locked with `FOR UPDATE`, and the aggregate re-checks the rule under the lock. If the accept got there first, `filled_slots = 1` and the sweep skips it (`test_accept_that_lands_first_beats_the_sweep`).
- *"Two workers both running the sweep?"* Safe without a distributed lock. The second one waits for the row lock, sees `expired`, and does nothing. That makes the job idempotent, which is cheaper than a leader election.
- *"Why one transaction per job, not one per batch?"* A long batch transaction would hold many row locks (blocking accepts), and one bad row would roll back everything.


## 14. Phase 2d (backend): Admin jobs API

> From now on we build **backend first for every phase, then the frontend** (see [docs/BUILD_PHASES.md](docs/BUILD_PHASES.md)). So 2d is the API only; the admin web Jobs page waits for the frontend track (F2).

| Endpoint | Who | What |
|---|---|---|
| `GET /admin/v1/jobs?status&q&client_id&cursor&limit` | reviewer, admin | Newest first, keyset pages, `status_counts` for filter chips |
| `GET /admin/v1/jobs/{id}` | reviewer, admin | Applicants, **status history**, staff actions. No address or exact pin. |
| `POST /admin/v1/jobs/{id}/cancel` `{"reason": "..."}` | **admin only** | Cancels with a reason. Writes the `JobCancelled` event and a `job.cancel` audit row in one transaction. |

- **Migration `0004_jobs_status_history`:** a table plus an `AFTER INSERT OR UPDATE OF status` trigger, so every status change is recorded, whoever makes it. Existing jobs are backfilled (their `from_status` is NULL, because the real path is unknown).
- `test_db_integration` now expects 44 tables (43 + `jobs.status_history`).

**Your steps:** `alembic upgrade head` (local + Supabase). Then give yourself the admin role and log in again (roles are read at login):

```powershell
docker exec -it gigssy_bundle-db-1 psql -U gigssy -d gigssy -c "INSERT INTO identity.user_roles (user_id, role) SELECT id, 'admin' FROM identity.users WHERE display_name = '<your name>' ON CONFLICT DO NOTHING;"
```

Then in Swagger: `GET /admin/v1/jobs`, open one, cancel one, and read the history:

```powershell
docker exec -it gigssy_bundle-db-1 psql -U gigssy -d gigssy -c "SELECT job_id, from_status, to_status, changed_at FROM jobs.status_history ORDER BY id DESC LIMIT 10;"
```

**Interview points from Phase 2d:**
- *"Why a trigger for history and not application code?"* Application code only records the changes that go through it. A trigger also catches the expiry sweep, a migration, or someone fixing data by hand in SQL. History you can't bypass is the point of an audit view.
- *"Why not read history from the outbox?"* The outbox is a delivery queue, not a record. Published rows are purged after 7 days.
- *"Why can reviewers view but not cancel?"* Least privilege. Reviewers decide KYC. Cancelling someone's job is a moderation action with money side effects (unlocks get refunded in Phase 3), so only admins can, and every cancel is audited with a reason.
- *"Why doesn't the admin detail show the address?"* Staff don't need it to moderate, and every view of personal data would have to be audited as `pii.view`. Not returning it at all is simpler and safer (data minimisation, DPDP).

## 15. B1/B2 backend leftovers (skills, consents, devices, staff user search, retention, partitions)

| What | Endpoint / job |
|---|---|
| Skills | `PUT /v1/me/skills {"category_codes": [...]}`. Max 10, must be active categories, `[]` = all. `GET /v1/me` now returns `skills`. |
| Consents (DPDP) | `GET/POST /v1/me/consents {"purpose","version"}`, `DELETE /v1/me/consents/{purpose}`. Terms/privacy can't be withdrawn. |
| Push tokens | `POST /v1/me/devices` now really saves the token (it was a stub). |
| Staff user search | `GET /admin/v1/users?q=` with a full phone (`+91…` or 10 digits) or a name; `GET /admin/v1/users/{id}` |
| A user's jobs | `GET /admin/v1/jobs?client_id=` (posted), `GET /admin/v1/applications?freelancer_id=` (applied) |
| KYC retention | `KycDecided` carries `media_ids` → Media sets `delete_after = decision + 30 days` → daily purge deletes the object, then marks the row `deleted` |
| Partitions | The worker creates the **next 3 months** of `chat.messages` / `ops.audit_log` partitions daily |

The worker now has a small scheduler (`PeriodicJob`): expiry every 5 min; partitions and KYC purge daily. Each runs once at startup.

**Supabase:** migrated to `0004` on 30 Nov 2026 (44 tables). These leftovers need **no new migration**.

**Real error we hit (worth knowing):** the first worker run failed with `updated partition constraint for default partition "audit_log_default" would be violated`. November 2026 audit rows were already in the DEFAULT partition, because the schema's first partition is December. Postgres won't create a partition for rows that sit in DEFAULT. Moving them would mean deleting from the append-only audit log (its trigger forbids that), so the job creates **future months only**.

**Interview points:**
- *"How do you search users by phone if phones are encrypted?"* We don't decrypt everything and grep. The phone is also stored as an HMAC (`phone_hash`, keyed with a secret pepper). Hash the searched number the same way and do an exact index lookup. No partial matching on numbers, and results show only `+91 ••••••3210`.
- *"How do you implement data retention?"* Stamp the deadline when the clock starts (`delete_after`, set from the `KycDecided` event), with a partial index on it. A daily job deletes storage first, then marks the row. If the job crashes in between, the next run deletes again, which is harmless (idempotent).
- *"Why create partitions ahead of time?"* Rows for a missing month go to DEFAULT, and after that you can't create that month's partition without moving rows. A daily, idempotent "ensure next 3 months" job means a missed run or two never matters.
- *"Consent design?"* One active row per (user, purpose), via a partial unique index, tied to the notice version the user saw. A new version closes the old row, so history is kept. Withdrawing is as easy as granting (DPDP).

## 16. Phase 3a: Pay to unlock (orders, signed webhooks, ledger, reconciliation)

```mermaid
sequenceDiagram
    participant F as Freelancer app
    participant API as Gigssy API
    participant GW as Gateway (Razorpay / fake)
    participant W as Worker
    F->>API: POST /v1/unlocks {application_id} (+ Idempotency-Key)
    API->>API: accepted? price in force? live order already?
    API->>GW: create_order (outside any DB transaction)
    API-->>F: order_id, gateway_order_id, ₹29
    F->>GW: checkout (UPI/card)
    Note over F: app callback is NOT trusted, it only starts polling
    GW->>API: POST /v1/webhooks/{provider} + signature
    API->>API: verify HMAC → one transaction: payment, order paid,<br/>ledger (D=C), unlock row, ContactUnlocked
    F->>API: GET /v1/unlocks/{order_id} (every 2 s, ≤30 s)
    W->>API: relay ContactUnlocked → Jobs: application 'unlocked' (address shown) + inbox
    W->>GW: every 15 min: orders still 'created' → fetch_capture → same grant path
```

- **Migration `0005`** allows `gateway = 'fake'` in `payments.orders`, for local/test only. The app refuses to start outside local/test with `PAYMENT_GATEWAY=fake` or the default webhook secret, and it doesn't even register the fake gateway there.
- **The fake gateway signs webhooks** (HMAC-SHA256, the same as Razorpay). Before this, the stub accepted any body, which would have broken BR-07.
- **Prices:** the seeded unlock prices start **1 Dec 2026** (launch). Before that, `POST /v1/unlocks` answers `409 PRICE_NOT_SET`, by design. Tests add a temporary pre-launch price and remove it afterwards.
- **Real Razorpay:** the adapter code is ready (`RazorpayGateway`, including `fetch_capture` for reconciliation). Set `PAYMENT_GATEWAY=razorpay`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET`, and run `pip install razorpay`.

**Try it locally** (Swagger, after 1 Dec, or with a pre-launch price row): accept an applicant → as the freelancer, `POST /v1/unlocks` → copy `gateway_order_id`. Then sign a fake webhook in Python:

```powershell
cd backend; .venv\Scripts\python -c "import hmac,hashlib,json; b=json.dumps({'event':'payment.captured','event_id':'evt_1','order_id':'<gateway_order_id>','payment_id':'pay_1','amount_paise':2900}).encode(); print(b.decode()); print(hmac.new(b'whsec_test',b,hashlib.sha256).hexdigest())"
```

Send that body to `POST /v1/webhooks/fake` with header `X-Razorpay-Signature: <hex>`, then `GET /v1/unlocks/{order_id}`.

```powershell
docker exec -it gigssy_bundle-db-1 psql -U gigssy -d gigssy -c "SELECT txn_id, account, direction, amount_paise FROM payments.ledger_entries ORDER BY id DESC LIMIT 6;"
```

**Interview points from Phase 3a:**
- *"Why not trust the app's 'payment success' callback?"* The client is under the user's control and can be faked. Only the gateway's signed server-to-server webhook proves the money moved. The app just polls our API.
- *"How do you get exactly-once unlocks with at-least-once webhooks?"* Unique keys at every layer: `webhook_events (gateway, event_id)` for the same delivery, `payments.gateway_payment_id` for the same payment arriving under a new event id or via reconciliation, and `unlocks.application_id` for one unlock ever. The inserts use `ON CONFLICT DO NOTHING RETURNING`, so a duplicate is a normal answer, not an exception. The tests send the same webhook 3 times plus a replay: 1 unlock, 1 payment, 1 event.
- *"What if the webhook never comes?"* Reconciliation every 15 minutes asks the gateway about orders still `created`. A capture goes through the **same** grant function (one code path, one set of rules). After 24 h unpaid, the order is `expired`.
- *"Why read the raw body in the webhook?"* The HMAC covers the exact bytes. Parsing to JSON and re-serialising changes spacing or key order, and the signature fails.
- *"Why call the gateway outside the DB transaction?"* A slow vendor must never hold row locks or a pooled connection. If two taps race, `orders_one_live_unlock` keeps one order, and the extra gateway order simply expires unpaid.
- *"Why double-entry?"* Every paid order posts balanced lines (D gateway_clearing = C revenue + C GST). `SUM(D) - SUM(C) = 0` per `txn_id` is a one-line check that catches money bugs. It's also the nightly check in 3b.
- *"Why a 'fake' gateway in the DB check constraint?"* Honest data: dev orders say `fake`, not `razorpay`. Production can't produce them, because startup refuses the fake gateway. A downgrade re-adds the stricter rule as `NOT VALID`, because money history is never deleted.

## 17. Phase 3b: Refunds, two-person approval, admin money views

```mermaid
flowchart LR
    C["JobCancelled<br/>(client or staff)"] --> S["system refund<br/>source=system, status=approved"]
    L["money arrives after the<br/>application closed (saga 2)"] --> S
    A1["admin A: POST /admin/v1/refunds"] --> R["manual refund<br/>status=requested"]
    R -->|"admin B approves<br/>(never A: TWO_PERSON_RULE + DB CHECK)"| AP["approved"]
    S --> W{"worker, every minute<br/>one refund per transaction<br/>SKIP LOCKED"}
    AP --> W
    W -->|gateway ok| P["processed · ledger D refunds / C clearing<br/>order refunded · RefundIssued → inbox"]
    W -->|gateway down| RT["attempts+1 → retry next minute"]
    RT -->|5 failures| F["failed = admin queue<br/>POST /refunds/{id}/retry"]
```

- **Migration `0006`:** `refunds.source` ('manual' needs a requester, 'system' has none), `attempts`, `last_error`, at most one system refund per payment (so a redelivered `JobCancelled` does nothing), and an index for the worker's queue.
- **Admin endpoints:** `GET /admin/v1/orders|unlocks|refunds|webhooks`, `GET /admin/v1/ledger/check`, `POST /admin/v1/refunds` (+ `/approve`, `/reject`, `/retry`), `GET /admin/v1/dead-letters`, `POST /admin/v1/dead-letters/{id}/replay`. Viewing is for any staff member; every money action and replay is **admin-only** and audited. The old stubs in the admin module are gone (they would have shadowed the real routes).
- **Worker:** refunds every minute; ledger balance check daily (logs an error if any transaction has debits ≠ credits).

**Your steps:** `alembic upgrade head` on Supabase (section 12 command). Two admin accounts are needed to try a manual refund. Cancel a job after an unlock, and watch:

```powershell
docker exec -it gigssy_bundle-db-1 psql -U gigssy -d gigssy -c "SELECT source, status, attempts, amount_paise, reason FROM payments.refunds ORDER BY created_at DESC LIMIT 5;"
```

**Interview points from Phase 3b:**
- *"How do you refund safely with retries?"* Our refund id goes to the gateway as the receipt (the idempotency key), so a crash after the gateway refunded but before we saved can't pay out twice on retry. One refund per transaction, locked with `FOR UPDATE SKIP LOCKED`, so two workers never take the same refund.
- *"What's the two-person rule and where is it enforced?"* A refund needs one admin to request it and a different admin to approve it. It's checked in the use case (`TWO_PERSON_RULE`) **and** by a database `CHECK (approved_by <> requested_by)`, so even a direct SQL update can't break it.
- *"What's a saga here?"* Cancelling a job can't roll back a payment. Instead, a compensating action runs later (a refund), driven by the `JobCancelled` event, and retried until it succeeds or a human takes over. The job stays cancelled either way.
- *"What if a handler keeps failing?"* The relay parks the event in `ops.dead_letters`, so the queue keeps moving. An admin fixes the cause and replays it. Handlers are idempotent, so a replay is safe.

## 18. Phase 3c: Chat (REST + one WebSocket per device)

```mermaid
sequenceDiagram
    participant A as Worker's phone
    participant API1 as API instance 1
    participant DB as Postgres
    participant API2 as API instance 2
    participant B as Client's phone
    A->>API1: WS {"type":"auth","token":...}
    B->>API2: WS {"type":"auth","token":...}
    A->>API1: {"type":"message.send", body, client_msg_id}
    API1->>DB: BEGIN; lock conversation; retry? → same message;<br/>INSERT message; outbox MessageSent; pg_notify(gigssy_chat); COMMIT
    API1-->>A: message.ack
    DB-->>API1: NOTIFY (only after COMMIT)
    DB-->>API2: NOTIFY
    API2-->>B: message.new
    Note over DB: worker: MessageSent → push ONLY if B's heartbeat is older than 60 s
```

- **Opens on accept:** `ApplicantAccepted` → conversation + 2 participants + a system line. Before the unlock, phone numbers and links are replaced with `[phone hidden until unlock]`, so nobody can skip the fee.
- **REST:** `GET /v1/conversations`, `GET /v1/applications/{id}/conversation`, `GET|POST /v1/conversations/{id}/messages`, `POST /v1/conversations/{id}/read`.
- **WebSocket `/v1/ws`:** the first frame is `{"type":"auth","token":...}` (a bad token closes with 4401). Then `ping`/`pong` every 25 s, `message.send` → `message.ack`, `read`, plus server `message.new` frames.
- **Migration `0007`:** `chat.presence` (heartbeat time) and an index for retry lookups.

**Your steps:** run `alembic upgrade head` on Supabase (0006 + 0007). Try it: accept an applicant, then `GET /v1/applications/{id}/conversation`, then `POST /v1/conversations/{id}/messages` with a phone number in the text. It comes back masked.

**Interview points from Phase 3c:**
- *"Why doesn't the unique index stop duplicate messages?"* `chat.messages` is partitioned by month, and Postgres requires the partition key (`created_at`) in every unique index. A retry has a new `created_at`, so the index can't see it as a duplicate. The fix: lock the conversation row, look up `(sender, client_msg_id)`, and only then insert.
- *"How do sockets on different servers get the message?"* `pg_notify` inside the same transaction as the insert. Postgres delivers it to every listening API instance **only after commit**, so nobody sees a rolled-back message. Redis pub/sub is the usual next step at bigger scale (doc 9).
- *"How do you know if someone is offline?"* A heartbeat every 25 s writes `chat.presence`. If the last one is older than 60 s, the worker sends a push. It's stored in the DB, not in API memory, because there can be several API instances.
- *"Why is the token in the first frame and not the URL?"* URLs get written to proxy and server logs, and anyone with log access could replay the token.
- *"What if a phone misses a frame?"* Pushes and frames are hints; the database is the truth. After a reconnect, the app fetches history over REST.

## 19. Phase 3d: 360° photo, viewable only after unlock

| Step | Who | Endpoint |
|---|---|---|
| 1. Get an upload URL | client | `POST /v1/media/upload-url {"purpose":"job_360","content_type":"image/jpeg","size_bytes":...}` |
| 2. Upload the bytes | app | `PUT` to the signed URL (bytes never pass through our API) |
| 3. Mark it done | client | `POST /v1/media/{media_id}/complete` |
| 4. Attach to the job | client | `PUT /v1/jobs/{job_id}/pano {"media_id": ...}` (or `DELETE` to remove) |
| 5. View | client / **unlocked** freelancer | `GET /v1/jobs/{job_id}/pano` → 5-minute signed URL; anyone else gets `403 PANO_LOCKED` |

`GET /v1/jobs/{id}` now has `has_pano`, so everyone can see that a 360° view exists, as a reason to unlock.

**Not built yet (B5, with Google Cloud Storage):** in production, step 3 is done by a storage "object finalized" notification. It also **strips EXIF data** (phone photos carry the GPS location of the home), and enforces the real file size. Locally the app calls `/complete`.

**Interview points from Phase 3d:**
- *"Why does a photo need protection?"* A 360° view of a home's interior is as sensitive as its address, so it follows the same rule (BR-06): only after a verified, paid unlock. The URL is signed and expires in 5 minutes, so a copied link soon stops working.
- *"Why tell people a photo exists if they can't see it?"* Knowing it exists is useful for deciding to unlock, and it doesn't leak anything private. The rule hides **content**, not the fact that it exists.
- *"Why direct-to-storage uploads?"* Large files never pass through the API (no memory or bandwidth cost, no request timeouts), and the API only hands out a 10-minute, single-object signed PUT.
- *"Why 404 for someone else's file, not 403?"* Saying "forbidden" would confirm that the id exists. "Not found" gives an attacker nothing to probe.

## 20. Phase 4a: Reports, blocks, suspensions (BR-20)

```mermaid
flowchart LR
    R["POST /v1/reports"] --> C{"3 DIFFERENT people<br/>in 24 h? (BR-20)"}
    C -->|yes| AUTO["auto suspension<br/>(source=auto, pending review)"]
    ADM["admin: resolve report<br/>dismiss · warn · suspend"] --> STAFF["staff suspension<br/>(audited)"]
    AUTO --> EV["UserSuspended"]
    STAFF --> EV
    EV --> ID["Identity: status = suspended<br/>(can't post/apply, public card hidden)"]
    EV --> N["inbox: account on hold"]
    LIFT["admin unsuspend / timer ends (worker)"] --> RE["UserReinstated → status = active<br/>(only when the LAST suspension ends)"]
```

- **User endpoints:** `POST /v1/reports`, `POST /v1/blocks`, `DELETE /v1/blocks/{user_id}`, `GET /v1/blocks`.
- **Admin endpoints:** `GET /admin/v1/reports` (oldest first, with how many different people reported that user in 24 h), `POST /admin/v1/reports/{id}/resolve {action: dismiss|warn|suspend, note}`, `POST /admin/v1/users/{id}/suspend|unsuspend`, `GET /admin/v1/users/{id}/suspensions`. Viewing: any staff member. Actions: admins only, written to the audit log.
- **Blocks** (either direction) now fill Jobs' `blocked_by_client` check: no applying to each other's jobs. Chat refuses with `403 BLOCKED`.
- **Migration `0008`:** suspensions get a `source` (`staff`/`auto`) and `lifted_by`, and at most one active auto-hide per user.

**Interview points from Phase 4a:**
- *"How do you stop one person abusing reports to hide someone?"* Count **distinct reporters**, not reports. A repeat report from the same person within 24 h returns the same report, and each reporter is capped at 10 a day. The auto-hide is temporary and goes to human review.
- *"Who changes the account status: Safety or Identity?"* Safety decides; Identity owns the status and applies it from events. One owner per piece of data, which is the same pattern as KYC badges.
- *"Two suspensions overlap and one is lifted. Is the user active?"* No. They're reinstated only when the **last** active suspension ends. The test covers a timed suspension running out via the worker.
- *"Why don't reporters see the outcome?"* Feedback such as "this person is now hidden" would teach people how to game the system. Support handles appeals.

## 21. Phase 4b: Ratings (BR-16) and no-show strikes (BR-15)

| Endpoint | Who |
|---|---|
| `POST /v1/jobs/{id}/ratings {ratee_id, stars 1-5, comment}` | client ↔ each freelancer who **completed** the gig, within 72 h, once |
| `GET /v1/jobs/{id}/ratings/pending` | who you can still rate on that gig |
| `GET /v1/users/{id}/ratings` | average, count, latest ratings with the rater's name |
| `POST /admin/v1/users/{id}/lift-apply-ban {note}` | admin (audited): end a BR-15 ban early |

```mermaid
flowchart LR
    C["client: POST /jobs/{id}/complete"] --> GC["GigCompleted<br/>(+ freelancer_ids)"]
    GC --> JD["Identity: jobs_done = count from Jobs"]
    GC --> RG["inbox to both sides: rate your gig"]
    R["POST /jobs/{id}/ratings"] --> RS["RatingSubmitted"] --> RA["Identity: rating_avg/count = summary from Reviews"]
    NS["client: POST /jobs/{id}/no-show<br/>(after start + 30 min)"] --> NSR["NoShowRecorded"]
    NSR --> ST{"Safety strikes in 30 days"}
    ST -->|2| BAN["7-day apply ban (APPLY_BANNED)"]
    ST -->|3+| REV["report into staff queue"]
```

- **Migration `0009`:** `safety.strikes` (one per application) and `safety.apply_bans`. The schema test now expects 41 tables.
- **Bug found and fixed:** recording a no-show on a **full** job freed the slot but left the job `filled`. The database rule "filled ⇒ every slot taken" rejected the update. A full job now goes back to `open`, so the client can hire a replacement (the same rule as a withdrawal). There's a regression test.
- **Gotcha:** Alembic revision ids must fit in **32 characters** (`alembic_version.version_num` is `varchar(32)`). `0009_safety_strikes_and_apply_bans` failed at 34, so it was renamed `0009_strikes_and_apply_bans`.

**Interview points from Phase 4b:**
- *"Why recompute averages instead of `count + 1`?"* Events are delivered at least once. `+1` on a redelivery double counts, while "ask Reviews for the real average" is idempotent. The same goes for `jobs_done`.
- *"Why isn't a no-show just a 1-star rating?"* They mean different things. A rating is an opinion; a no-show is a fact with a rule attached (BR-15). Mixing them would let one bad day ruin a rating, and would hide the pattern the rule is meant to catch.
- *"Why an apply ban and not a suspension?"* It's proportionate. The freelancer can still finish current gigs, chat and get paid; only new applications stop for 7 days. Suspension is for safety problems.
- *"Your DB constraint caught a bug. Isn't that bad?"* It's the point of defence in depth: the domain should prevent it, and the database refuses it if the domain fails. Without that rule, a "filled" job with 0 people would have silently left the feed.

## 22. Phase 4c: Police-check gate, end to end

```mermaid
flowchart LR
    U["freelancer: upload certificate<br/>POST /v1/police-checks"] --> Q["GET /admin/v1/police-checks/queue"]
    Q --> V["GET /admin/v1/police-checks/{id}<br/>60 s URL · pii.view audited"]
    V --> D["POST .../decision {clear, valid_until}"]
    D --> B["badge: cleared → may apply to driving / tuition / senior tech"]
    B --> E{"daily worker:<br/>valid_until passed?"}
    E -->|yes, no newer clearance| X["badge: expired → POLICE_CHECK_REQUIRED again"]
    E -->|yes, but renewed| K["old check expired, badge stays cleared"]
```

- **The gap that was fixed:** before 4c, nothing ever expired a clearance. The badge said `cleared` forever, so an outdated certificate kept unlocking police-gated categories.
- **New endpoints:** `GET /admin/v1/police-checks/queue` (oldest first, no certificate in the list), `GET /admin/v1/police-checks/{id}` (signed URL, and every open is audited, like KYC).
- **Which categories are gated** comes from `kernel.categories.requires_police_check` (seeded: driving, tuition, senior_tech).

**Also fixed: the flaky test from Phase 3b.** `test_feed_shows_nearby_jobs_today_first_without_address` put jobs at a random point and expected the feed to contain *exactly* those jobs. The Docker DB keeps every old test's jobs, so as it grew, an old job sometimes landed within 5 km and the exact-list check failed. Both feed tests now check order, no duplicates, and exclusion **for their own jobs only**.

**Interview points from Phase 4c:**
- *"How do you expire something time-based?"* Store the deadline (`valid_until`) with a partial index on it, and have a daily job move rows past it to `expired`. That emits the same event as a human decision, so every consumer (here, Identity's badge) reacts with no special code.
- *"Renewal edge case?"* Before downgrading the badge, check whether the user holds **another** valid clearance. Expiring yesterday's certificate must not undo today's renewal.
- *"Your test was flaky. How did you find out why?"* It passed alone but failed in the full run, so the cause was shared state rather than the code. Random coordinates plus a database that's never wiped meant leftover rows sometimes fell inside the search radius. The fix: assert on what the test owns, not on the whole result.

## 23. Phase 4d: DPDP right to erasure and right of access

```mermaid
sequenceDiagram
    participant U as User
    participant ID as Identity
    participant W as Worker (hourly)
    participant M as Each module
    U->>ID: POST /v1/me/deletion-request
    ID-->>U: deletion_pending, erase_after = +7 days
    opt within 7 days
        U->>ID: POST /v1/me/deletion-request/cancel → active again
    end
    W->>ID: due requests → in_progress
    ID->>M: AccountErasureDue (one event)
    M->>M: identity · jobs · chat · notifications · safety · media · reviews<br/>(each erases ITS OWN data)
    M->>ID: completion flag per step → all 7 = completed
```

| What happens to | After erasure |
|---|---|
| Profile | "Deleted user", phone wiped + hash randomised (the same number can sign up again as a **new** account), bio/avatar/skills cleared |
| Devices / sessions / consents | deleted / revoked / withdrawn (consent history kept as proof) |
| Their jobs | open ones cancelled (freelancers who paid get the unlock fee back via the BR-12 saga), street address replaced with `[erased]` |
| Their applications | withdrawn |
| Chat | their messages lose the sender. The text becomes `[message deleted]`, unless a report about them is **open** (then it's kept as evidence) |
| Inbox, alert preferences, blocks, presence | deleted |
| Files (KYC, avatar, 360°, certificate) | deleted from storage now |
| Ratings | stars kept (other people's averages); their comments removed |
| Payments, ledger, audit log, reports | **kept** with the anonymous id (financial and safety records must be retained by law) |

- **Endpoints:** `POST /v1/me/deletion-request`, `POST /v1/me/deletion-request/cancel`, `GET /v1/me/data-export` (JSON, one section per module, audited as `data.export`), `GET /admin/v1/deletion-requests?status=` (per-module `steps`, `stuck` = in progress for over 1 h).
- **Migration `0010`:** `erase_after`, `steps` (jsonb), `started_at`, status `cancelled`, one open request per user.
- A user with a pending deletion can still refresh their session, so they can open the app and press "cancel".

**Bugs hit while building (both the same kind):** Postgres couldn't work out the type of a bare parameter used inside `CASE WHEN :keep …` and `jsonb_build_object(…, :at)` (`IndeterminateDatatype`). The fix is an explicit `CAST(:x AS boolean / text)`. Because the first failing step stopped the remaining steps for that event, the test showed four modules "not erased", but the cause was one cast in the step-recording code. Calling each module's erase function directly found it in one go.

**Open item:** one `test_dpdp.py` run failed once and then passed 5 times in a row. The cause isn't known yet (a leftover worker was ruled out).

**Interview points from Phase 4d:**
- *"Why anonymise instead of deleting the user row?"* Payments, ledger and audit rows must be kept by law and reference the user id. Anonymising removes the person and keeps the records consistent. Deleting the row would break foreign keys or force deleting financial history.
- *"How do 7 modules erase without breaking module boundaries?"* One event, `AccountErasureDue`. Each module erases **its own** tables and records a completion flag. Identity owns the request and marks it completed when all flags are in. A failed step is dead-lettered and replayed; every step is idempotent.
- *"Why a 7-day undo?"* Accidental or coerced deletions are real, and erasure can't be undone. A short grace period is the usual balance, and DPDP allows a reasonable time to act.
- *"What goes in a data export?"* Everything about the person, including their own phone and job addresses in full, but **not** reports other people filed about them, which would expose the reporters.

## 24. Phase B5 (code part): real vendor adapters, paid boosts, Terraform

B5 is the "go live" phase. Much of it needs outside accounts (GCP, Razorpay live keys, MSG91 with a DLT template, Firebase). So we built **everything that is code** now, behind the same ports the console/fake adapters already used. When an account arrives, it is a config change, not a code change (Strategy + Adapter patterns, doc 7).

```mermaid
flowchart LR
    C["Client"] -->|POST /v1/boosts| P["Payments<br/>order at gateway"]
    G["Razorpay"] -->|signed webhook| P
    P -->|JobBoosted| J["Jobs<br/>urgency=urgent<br/>boosted_until"]
    J -->|JobPromoted<br/>with area + pin| N["Notifications<br/>re-alert (wide: +5 km)"]
    J -.-> F["Feed: URGENT first<br/>only while boosted_until > now"]
```

**What was built**
- **Media**: `GcsObjectStore` (V4 signed URLs; on Cloud Run it signs through IAM, so no key file). On `POST /v1/media/{id}/complete` the API now checks the bytes: the object exists, isn't bigger than declared, and its **magic bytes** match the declared type. Photos are **re-encoded without EXIF** (GPS, camera serial, time), after applying the orientation tag. A bad file → `422 UPLOAD_REJECTED`, row `rejected`, object deleted.
- **SMS**: `Msg91OtpSender` (`SMS_PROVIDER=msg91`). India requires a DLT-registered template, so we send the template id + the code, never free text. 5xx/timeouts: one retry, then `503 SMS_UNAVAILABLE` ("tap resend").
- **Push**: `FcmPushChannel` (`PUSH_PROVIDER=fcm`), FCM HTTP v1. One message per device token. Tokens FCM calls dead are deleted. An outage raises `TransientError`, so the circuit breaker opens and the inbox stays the source of truth.
- **Boosts (BR-18)**: `urgent` (job must start within 24 h; URGENT until it starts) and `wide` (+5 km reach for 24 h). Same money path as unlocks: price book → gateway order → only a **signed webhook** grants it → balanced ledger (`revenue_boost` + GST) → `JobBoosted`. If the job closed while the client was paying, there is no boost and a full refund is scheduled.
- **Config guard**: staging/prod refuse to start with `PUSH_PROVIDER=console` or `STORAGE_BACKEND=local` (as with the dev secrets).
- **Terraform** in `infra/terraform/`: Cloud Run (api, worker, migrate job), Artifact Registry, 4 private buckets (CMEK on `kyc-private`), Secret Manager, one service account per role, GitHub → GCP via Workload Identity Federation (no JSON keys).

**Commands (run these yourself)**

```powershell
cd backend
.venv\Scripts\python.exe -m pip install -e ".[dev]"
```
Installs the new `pillow` dependency (EXIF strip). `.[gcp,razorpay]` adds the cloud SDKs; only the Docker image needs them.

```powershell
.venv\Scripts\alembic.exe upgrade head
```
Local Docker DB: `0011_boosts` (boost prices + "one unpaid boost order per job and tier" index). Already applied locally.

```powershell
$env:DATABASE_URL = (Select-String -Path .env -Pattern '^SUPABASE_DATABASE_URL=(.+)$').Matches[0].Groups[1].Value; .venv\Scripts\alembic.exe upgrade head; Remove-Item Env:DATABASE_URL
```
Supabase: takes it from `0005` to `0011`. Never run pytest in this window.

```powershell
.venv\Scripts\python.exe -m pytest tests/test_b5_adapters.py tests/test_boosts.py -q
```
24 new tests. Vendor HTTP is mocked with `httpx.MockTransport`, so no account is needed.

```powershell
cd ..\infra\terraform; terraform init -backend=false; terraform validate
```
Needs the Terraform CLI. Checks the syntax without touching GCP.

**Prices are set by admins, not code.** Migration `0011` only seeds starting values (₹49 urgent, ₹29 wide). After that, an admin changes prices through the API (the console page comes in F5):

| Endpoint | Who | What it does |
|---|---|---|
| `GET /admin/v1/prices` | any staff | Current price and next scheduled change, per kind (`unlock`, `boost_urgent`, `boost_wide`) and category |
| `POST /admin/v1/prices` | admin | New price now or at `starts_at` (≤ 90 days ahead), for one `category_code` or every category if left empty. A `reason` is required |
| `POST /admin/v1/prices/cancel-scheduled` | admin | Drops a change that hasn't started yet |

How a change is stored: the current row gets `valid_to = start`, and a new row starts there. Old rows are never edited, so every past order still matches the price it was charged (ledger and GST stay correct). Only one scheduled change at a time per kind and category (`409 PRICE_CHANGE_PENDING`). Every change is in `ops.audit_log` as `price.change` / `price.cancel_scheduled`.

- *Interview: "Why not just UPDATE the price?"* Prices are effective-dated data. Overwriting loses the answer to "what did we charge on 3 March?", which accounting and refund disputes need. Ending a row and adding a new one keeps a full timeline, and the `EXCLUDE` constraint guarantees two prices never overlap.

**Interview points from B5:**
- *"Why check magic bytes when you already validate Content-Type?"* Content-Type is the client's claim. The first bytes of the file are the truth. Without this check, a "JPEG" could be an HTML page that a reviewer's browser renders.
- *"Why re-encode photos instead of deleting EXIF tags?"* Re-encoding keeps only pixels, so no metadata block of any kind (EXIF, XMP, comments) can slip through. Apply the orientation first, or portrait photos end up sideways.
- *"How do you sign GCS URLs on Cloud Run without a key file?"* Through the IAM `signBlob` API with the runtime service account, which has Token Creator on itself only. No long-lived key exists to leak.
- *"Why does Jobs emit `JobPromoted` instead of Notifications handling `JobBoosted`?"* Payments doesn't know the job's location. Jobs owns that data, so it re-publishes the facts Notifications needs. Each module only publishes facts about its own data.
- *"Why only one unpaid boost order per job, enforced in the DB?"* Two taps can race past any check in the app. A partial unique index (`WHERE status = 'created'`) settles it in one place, and the loser's insert becomes `ON CONFLICT DO NOTHING`.
- *"Why Workload Identity Federation?"* GitHub swaps its short-lived OIDC token for GCP access, and only our repository is allowed to. There is no service-account JSON key in CI secrets to leak or rotate.

## 25. F0 step 0: one API contract for the app and the admin console

Frontend order (decided 2 Dec 2026): **step 0 (shared contract) → F0-A mobile app shell → F0-B admin finish-up**, one at a time.

The backend already describes itself as OpenAPI (that's what `/docs` shows). Step 0 saves that description to a file and generates TypeScript types from it, so the app and the console can never call a field the API doesn't have.

```mermaid
flowchart LR
    B["FastAPI code"] -->|python -m gigssy.openapi_export| C["contracts/openapi.json<br/>(committed)"]
    C -->|npm run gen:api| A["app/src/api/schema.d.ts"]
    C -->|npm run gen:api| W["web/src/api/schema.d.ts"]
    CI["CI"] -.->|--check / check:api| C
```

**When you change the API (3 commands, then commit all 3 files together)**

```powershell
cd backend; .venv\Scripts\python.exe -m gigssy.openapi_export
```
Rewrites `contracts/openapi.json`. Keys are sorted, so `git diff` shows exactly what changed in the API. No database needed.

```powershell
cd web; npm run gen:api
```
Regenerates the admin console's types (`openapi-typescript`).

```powershell
cd app; npm run gen:api
```
The same for the mobile app (after `npm install` in `app/`, which is F0-A step 1).

**Guards:** `tests/test_openapi_contract.py` fails if the contract file is stale. CI runs `python -m gigssy.openapi_export --check` (backend) and `npm run check:api` (app, web), which regenerates the types and fails if they differ from what's committed. Changes under `contracts/` also trigger the app and web CI.

**Interview points:**
- *"Contract-first or code-first?"* Code-first generation with a committed contract. FastAPI's models are the source of truth, and the committed `openapi.json` is the reviewable contract. A PR that changes it is visibly an API change, and the frontends' compiler catches every caller it breaks.
- *"Why commit generated files?"* So a reviewer sees the API change in the diff, and the frontends build without a running backend. CI makes sure the committed copy can't drift from the code.

## 26. F0-A step 1: app upgraded to Expo SDK 58, running on your phone

The app was scaffolded on Expo SDK 52 (Nov 2024). The Expo Go app in the Play Store / App Store only opens projects on the **current** SDK, so the first job was the upgrade.

| | before | now |
|---|---|---|
| Expo SDK | 52 | **58.1.1** |
| React / React Native | 18.3.1 / 0.76.3 | **19.3.0 / 0.88.1** |
| expo-router | 4.0 | 58.0 (router now versioned with the SDK) |
| TypeScript / Jest | 5.9 / 29 | 6.0 / 30 |
| Node (CI + `.nvmrc`) | 20 (end-of-life Apr 2026) | **22** |

**What changed, and why**
- `npx expo install --fix` sets every Expo/React Native package to the exact version the SDK was tested with. Don't hand-pick versions for these; mismatches crash at runtime, not at build.
- Added `expo-constants`, `expo-linking` (the router needs them), `react-native-svg` (the icon library needs it), and `react-dom` **pinned to 19.3.0**: npm otherwise picked 19.3.1, which demands react 19.3.1 and made `npm ci` fail.
- `overrides: { "openapi-typescript": { "typescript": "$typescript" } }`: the type generator still says "TypeScript 5 only", but it works with 6. The override tells npm to use our TypeScript. We proved it by regenerating `schema.d.ts`, and the output was byte-identical.
- `tsconfig.json`: removed `baseUrl` (deprecated in TS 6; `paths` now written as `./src/*`), and added `"types": ["jest"]`, because TS 6 no longer loads every `@types/*` package automatically.
- `eslint.config.js` → `eslint.config.mjs`: marks just that file as an ES module, instead of setting `"type": "module"` for the whole app (which would confuse Metro/Babel).
- CI: `npm ci` instead of `npm install`. It installs exactly what `package-lock.json` says and fails if that file is out of sync with `package.json`. Node comes from `app/.nvmrc`.
- `expo-env.d.ts` is git-ignored: Expo regenerates it on every start.

**Checked:** `tsc`, `eslint`, `jest` (3 passed), a full Android bundle (`npx expo export --platform android`, 2.6 MB Hermes bytecode), and `npx expo-doctor` (20/20).

**Run it on your phone (you do this)**

1. Install **Expo Go** from the Play Store / App Store. The phone and the PC must be on the same Wi-Fi.

```powershell
cd app; npm install
```
Installs the exact versions in `package-lock.json` into `node_modules/`. Already done on this PC; needed after a fresh clone.

```powershell
npx expo start
```
Starts **Metro**, the bundler that turns our TypeScript into one JavaScript bundle and serves it to the phone. It prints a QR code. On Android, scan it inside Expo Go; on iPhone, scan it with the Camera app. Edits on the PC reload on the phone in about a second ("Fast Refresh").

If the phone can't connect (office/college Wi-Fi often blocks device-to-device traffic), use a tunnel:
```powershell
npx expo start --tunnel
```

**Phone → your backend:** on a phone, `localhost` means *the phone*, not your PC. You don't need to edit anything for this: keep `EXPO_PUBLIC_API_URL=http://localhost:8080` in `app/.env`. In development the app swaps `localhost` for the IP your PC is serving the app from (the `exp://192.168.x.x:8081` line), so it follows you when you change Wi-Fi. See `src/config/env.ts` and section 28. When the app opens, the Expo terminal prints `[gigssy] API http://<ip>:8080`. `EXPO_PUBLIC_*` values are baked into the bundle at build time, so they must never be secrets.

**Interview points:**
- *"Expo Go vs a development build?"* Expo Go is a ready-made app with a fixed set of native modules: fast to start, no Android Studio needed. A development build (`eas build --profile development`) is your own app binary, needed once you add a native module Expo Go doesn't contain. We use Expo Go until then.
- *"`npm install` vs `npm ci`?"* `install` may update the lock file; `ci` deletes `node_modules` and installs exactly the lock file, or fails. Use `ci` in CI for reproducible builds.
- *"What's a peer dependency conflict?"* A library says "I work with react X". If two libraries need different versions of react, npm refuses (`ERESOLVE`). Fix it by aligning versions or with a scoped `overrides` entry. Avoid `--legacy-peer-deps`, which hides the problem for every package.

## 27. F0-A step 2: design tokens and the UI kit

**Rule:** screens never hard-code a colour, font size or font. They use components from `src/ui/`, and those use `src/theme/tokens.ts`. Changing the brand is then one file, and every button in the app looks and behaves the same.

```mermaid
flowchart LR
    T["src/theme/tokens.ts<br/>colours, type scale, spacing, radii, touch"] --> U["src/ui/*<br/>Text, Button, TextField, Card,<br/>Badge, Chip, Screen, state views, icons"]
    U --> C["src/components/*<br/>JobTicketCard, LocationBlock"]
    U --> S["app/* screens"]
    C --> S
```

| Piece | What it does |
|---|---|
| `tokens.ts` | Colours (incl. dark "ink" shades of amber/teal/coral for readable text on soft backgrounds), `type` scale (display, title, heading, body, caption, label, money), spacing, radii, `touch.minHeight = 48` |
| `Text` | Every string; picks a type variant + colour; respects the phone's font size up to 1.6× |
| `Button` | primary / accent / secondary / ghost / danger; `loading` shows a spinner **and ignores taps** (no double payments/OTPs); 48 dp tall |
| `TextField` | Label above the box (placeholders disappear when you type), error in red and read aloud, hint text |
| `Card`, `Badge`, `Chip` | Surfaces, status pills (Urgent / Today / accepted), filter toggles |
| `Screen` | Paper background, padding, safe-area insets (notch, gesture bar), optional scroll |
| `LoadingState` / `EmptyState` / `ErrorState` | Every data screen shows exactly one of these or its data; error has "Try again" |
| `icons.ts` | The only place icons are imported (see bundle size below) |

**Fonts:** Anek Latin (headings; Space Grotesk until 22 Dec 2026), Inter (text), IBM Plex Mono (money), loaded with `expo-font` in `app/_layout.tsx`. The splash screen stays up until they're loaded, so text doesn't flash in the system font. If a font fails, the app still opens with the system font.

**Bundle size, a real catch:** after adding fonts and icons the Android bundle went from 2.6 MB to **5.4 MB**. Two causes:
1. `import { Inter_400Regular } from "@expo-google-fonts/inter"` bundles *every* weight and italic of the family. Fix: `@expo-google-fonts/inter/400Regular`.
2. `import { Inbox } from "lucide-react-native"` bundles all ~1,600 icons, because Metro (React Native's bundler) doesn't remove unused exports. Fix: one file per icon, collected in `src/ui/icons.ts`.

Result: **2.9 MB**, 5 font files. An ESLint `no-restricted-imports` rule now fails the build if anyone imports either package root again.

**Tests:** `__tests__/ui.test.tsx` uses React Native Testing Library. It finds elements the way a user or screen reader does (`getByRole("button", { name: "Send OTP" })`, `getByLabelText("Mobile number")`), so the tests also check accessibility. Jest is pointed at lucide's CommonJS files (`moduleNameMapper` in `package.json`) because Jest can't load the `.mjs` build.

```powershell
cd app; npm test
```
Runs all app tests (11).

```powershell
npx expo start
```
Reload the app on your phone to see the new look: fonts, tab icons, job tickets, buttons with spinners.

**Interview points:**
- *"Why a design-token layer?"* One source of truth for colours, type and spacing. Components consume tokens and screens consume components, so design changes are cheap and consistent, and dark mode later means swapping one token set.
- *"How do you keep a React Native bundle small?"* Measure it (`npx expo export`), import deep paths for icon and font packs (Metro doesn't tree-shake), and add a lint rule so it can't regress.
- *"Why test by role and label?"* Tests that query like a screen reader break when accessibility breaks, and don't break when you restyle.
- *"How do you prevent double submits on mobile?"* The button goes into a loading state that is also disabled while the request runs, and the API is idempotent (`Idempotency-Key` header) as a second line of defence.

## 28. F0-A step 3: the typed API client, tokens and error messages

**One way to call the API**, checked by the compiler against `contracts/openapi.json`:

```ts
const me = await api.get("/v1/me");                                   // me.display_name: string
await api.post("/v1/jobs/{job_id}/applications", { path: { job_id }, body: {} });
api.get("/v1/nope");                                                  // ✗ compile error
```

| File | Job |
|---|---|
| `src/api/types.ts` | Type helpers: which paths exist per method, their path/query/body, and the success response |
| `src/api/client.ts` | `createApiClient`: headers, timeout (15 s), idempotency keys, tokens, refresh, retry |
| `src/api/errors.ts` | `ApiError` (`status`, `code`, `fields`), and `friendlyMessage(err)`: every backend code → one plain sentence |
| `src/api/instance.ts` | The app's single client (`EXPO_PUBLIC_API_URL` + SecureStore) |
| `src/api/queryClient.ts` | React Query: retry only transient errors, never retry mutations, refetch when the app returns to the foreground |
| `src/auth/tokenStore.ts` | Refresh token in the OS keystore via `expo-secure-store` |
| `src/auth/SessionContext.tsx` | `status` (loading / signedIn / signedOut), `requestOtp`, `verifyOtp`, `signOut` |
| `src/api/queries.ts` | Query hooks and keys (`useMe` so far) |

**How login and tokens work**

```mermaid
sequenceDiagram
    participant App
    participant Store as SecureStore
    participant API
    App->>API: POST /v1/auth/otp/request (no token)
    App->>API: POST /v1/auth/otp/verify
    API-->>App: access (15 min) + refresh
    App->>Store: save refresh (access stays in memory)
    App->>API: GET /v1/me + Bearer access
    API-->>App: 401 (access expired)
    App->>API: POST /v1/auth/refresh (old refresh)
    API-->>App: NEW access + NEW refresh (old one is now dead)
    App->>Store: save new refresh
    App->>API: GET /v1/me again (same request, once)
```

- **Only the refresh token is stored**, in Android Keystore / iOS Keychain, readable after the first unlock and never copied to backups or a new phone. The 15-minute access token lives in memory, so a restart costs one refresh call.
- **Single-flight refresh.** The backend rotates the refresh token on every use, and a reused one counts as theft (the whole session family is revoked). If three screens hit 401 together and each refreshed, the second refresh would log the user out. So all callers wait on **one** refresh promise. A test proves only one refresh call is made.
- **Retry once, same key.** After a refresh the original request is retried once, with the same `Idempotency-Key`, so the server treats it as one action (no double apply or double payment).
- **Session ended vs offline.** If the refresh gets `SESSION_INVALID` / `SESSION_REVOKED`, the token is deleted and the app goes to sign-in. If the refresh fails because there's **no network**, nothing is deleted: the user is just offline.
- **Errors.** The backend sends `{"code": "KYC_REQUIRED", "detail": …}`. The phone adds `NETWORK_ERROR`, `TIMEOUT` and `VALIDATION_ERROR` (FastAPI's 422 list, turned into `fields`). Screens call `friendlyMessage(err)`; raw text from a 5xx is never shown.

**Changing Wi-Fi needs no edits.** Your PC gets a different IP on each network (home, office, phone hotspot). `src/config/env.ts` reads the IP Expo serves the app from (`Constants.expoConfig.hostUri`, e.g. `192.168.1.226:8081`) and puts it in place of `localhost` in the API and WebSocket URLs. Rules: development builds only; only `localhost`/`127.0.0.1` is swapped (an explicit IP or domain in `.env` wins); with `expo start --tunnel` there is no LAN IP, so nothing is swapped. Tests: `__tests__/env.test.ts`. If the phone can't reach the API after switching networks, check that uvicorn runs with `--host 0.0.0.0` and that Windows marks the new network as **Private** (the firewall rule you allowed is for private networks).

**A generator setting changed.** `npm run gen:api` now passes `--default-non-nullable false` (app and web). Without it, every field with a server default counted as *required*, so the login call had to invent a `display_name` and `city_code`. Now defaults are optional. A few response fields (e.g. `skills`, `has_pano`) become optional too; read them with `?? default`.

**Tests (25):** `api-client.test.ts` runs the client against a fake server (refresh on launch, 401 → refresh → retry with the same key, one shared refresh, revoked → logout, offline → stay signed in, timeout, error mapping); `api-types.test.ts` is checked by `tsc` (wrong path / method / param / body must not compile); `phone.test.ts` checks phone-number normalising.

**Try login on your phone (you do this)**

The API must be reachable from the phone, so start it on all network interfaces, not just `127.0.0.1`:

```powershell
docker compose up -d db
```
Starts Postgres (it stops after a reboot).

```powershell
cd backend; .venv\Scripts\activate; uvicorn gigssy.main:app --reload --host 0.0.0.0 --port 8080
```
`--host 0.0.0.0` means "accept connections from other devices on this Wi-Fi". If Windows Firewall asks, allow **Private networks** only.

Leave `app/.env` at `http://localhost:8080`: the app swaps in your PC's current Wi-Fi IP by itself (below). In a second terminal:

```powershell
cd app; npx expo start --clear
```
`--clear` empties Metro's cache, needed after changing `.env`. In Expo Go: Profile → Sign in → your number → the 6-digit code is printed in the uvicorn terminal as `[DEV OTP]`. Profile then shows your name, KYC status and a Sign out button.

**Interview points:**
- *"Where do you store tokens on mobile?"* Refresh token in the OS keystore (SecureStore), access token in memory only. Never AsyncStorage: it's a plain file.
- *"How do you handle token refresh with concurrent requests?"* Single flight: one shared promise, everyone awaits it. Essential with rotating refresh tokens and reuse detection.
- *"What do you retry?"* Reads on network errors and 5xx only, max 2. Never 4xx, never mutations automatically. Safe retries rely on idempotency keys.
- *"Why generate types instead of writing them?"* The compiler then checks every call against the real API; a backend rename breaks the build, not a user's phone.

## 29. Local stack audit (3 Dec 2026) and the logo

**What was wrong when "the database connection is wrong":**

| Symptom | Real cause | Fix |
|---|---|---|
| uvicorn: `chat_listen_failed ... Connect call failed ('127.0.0.1', 5434)` | The Postgres container had stopped when Docker Desktop restarted (`Exited (255)`), and nothing started it again | `docker-compose.yml`: `restart: unless-stopped` on `db`. It now comes back whenever Docker starts. Data was safe in the `pgdata` volume (still at `0011_boosts`) |
| Live chat stayed off even after the DB was back | The chat LISTEN connection tried once at startup and gave up | `PgNotifyBridge` now retries in the background (1 s → 30 s backoff) and reconnects after a drop, logging one short `chat_listen_unavailable` line instead of a traceback. Tests: `tests/test_chat_bridge.py` |
| `npx expo start` → `ConfigError ... app\app\package.json does not exist` | Running from `app\app` (the screens folder) | Always run from `D:\Gigssy_Architecture_Bundle\gigssy_bundle\app` |
| 2 backend tests failed (`test_expiry`, `test_safety`) | 243 old test jobs passed their start time (no local worker to expire them), and 57 old open reports filled the first page | Tests now drain the sweep / ask for `limit=200`. 205 passed |

**Check the whole chain yourself (each should answer):**

```powershell
docker compose ps
```
`gigssy_bundle-db-1` must say `Up ... (healthy)`.

```powershell
curl.exe http://192.168.1.226:8080/readyz
```
Use your current Wi-Fi IP (Expo shows it as `exp://<ip>:8081`). `{"status":"ready","checks":{"database":"ok"}}` means the phone can reach the API and the API can reach the DB. On a new network, Windows must mark the Wi-Fi as **Private**.

```powershell
curl.exe http://192.168.1.226:8081/status
```
`packager-status:running` means Metro (the app server) is reachable from the phone.

Start only **one** uvicorn. A second one can't get port 8080 and just confuses the logs.

**The logo (replaced on 1 Jan 2027, see section 188; this is the old one).** `Gigssy logo.pdf` holds one 3600×1920 picture (not vectors). `app/scripts/brand_assets.py` cuts the app images from it, without redrawing:

| File | Used for |
|---|---|
| `assets/images/icon.png` (1024², square) | iOS/store icon; the OS rounds the corners |
| `assets/images/adaptive-icon.png` + `#16213D` | Android launcher (ticket inside the 66% safe zone) |
| `assets/images/splash-icon.png` on `#16213D` | Splash screen |
| `assets/images/logo-mark.png`, `wordmark.png` | In-app `<Logo />` (sign-in screen) |

Theme colours now come from the logo: ink = navy `#16213D`, amber `#F1A93B`, cream `#F7F4EB`. **Expo Go shows its own icon:** the app icon and splash appear only in a real build (`eas build`); in Expo Go you see the logo on the sign-in screen. Ask the designer for an SVG: crisper, and no pixel boxes to maintain.

**Interview points:**
- *"A service starts before its database: what do you do?"* Don't crash and don't give up: retry with exponential backoff and a cap, log briefly, and expose readiness (`/readyz`) separately from liveness (`/healthz`).
- *"Why `restart: unless-stopped`?"* Dev containers survive reboots, but a deliberate `docker compose stop` is respected (unlike `always`).

## 30. Real data everywhere: every screen on the live API (3 Dec 2026)

**Rule:** the app shows only what the server returns. No sample jobs, chats, alerts or "demo pay" buttons. An empty database means empty screens with a helpful message. That's correct, not a bug.

| Screen | API |
|---|---|
| Start (`app/index.tsx`) | Session status: loading → splash text, signed in → Jobs, signed out → Sign in. Tabs redirect to Sign in after sign-out (auth gate) |
| Jobs (feed) | `GET /v1/jobs?lat&lng&radius_km=10&category`, categories from `GET /v1/meta`. Phone location via `expo-location` ("while using the app" only) |
| Gig details | `GET /v1/jobs/{id}`; apply / withdraw; owner sees applicants (`GET /v1/jobs/{id}/applications`), Accept/Decline, Mark done, Cancel; "Open chat" via `GET /v1/applications/{id}/conversation` |
| Post tab | `GET /v1/me/jobs` + **Post a new gig** (`app/jobs/new.tsx` → `POST /v1/jobs`, pinned at your precise GPS fix, times typed in IST) |
| Applications | `GET /v1/me/applications` |
| Chat list / thread | `GET /v1/conversations`; messages `GET …/messages` polled every 4 s while open, send `POST …/messages` with `client_msg_id`, `POST …/read` |
| Alerts | `GET /v1/inbox`, marks shown items read |
| KYC | `GET /v1/kyc/status`; camera/gallery (`expo-image-picker`), shrink to 1600 px (`expo-image-manipulator`), `POST /v1/media/upload-url` → PUT to cloud storage → `POST /v1/media/{id}/complete` → `POST /v1/kyc/submissions` |
| Unlock | `POST /v1/unlocks` (idempotent) → gateway checkout → poll `GET /v1/unlocks/{id}` every 2 s for 30 s. The phone never decides a payment succeeded: only the signed webhook does |
| Profile | `GET /v1/me`; the Find Work / Need Help toggle is saved on the phone (SecureStore) |

**What still needs outside accounts before it works end to end (no code can fake these honestly):**

| Feature | Needs | Until then |
|---|---|---|
| SMS OTP to real phones | MSG91 auth key + DLT template (`SMS_PROVIDER=msg91`) | Code printed in the uvicorn terminal as `[DEV OTP]` |
| KYC / 360° photo uploads | A GCS bucket + service account (`STORAGE_BACKEND=gcs`) | The local store hands out a link that can't take uploads, so the app says "Couldn't upload the photo" |
| Paying to unlock | Razorpay keys (`PAYMENT_GATEWAY=razorpay`) **and** an EAS build with `react-native-razorpay` (Expo Go can't load it) | The Unlock screen creates the real order, then says online payment isn't available. Nothing is charged |
| Push notifications | Firebase project (`PUSH_PROVIDER=fcm`) + EAS build | Alerts tab (inbox) still shows every alert |

**Run it against Supabase (you do this):**

```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\backend; .venv\Scripts\activate
```
```powershell
$env:DATABASE_URL = (Select-String -Path .env -Pattern '^SUPABASE_DATABASE_URL=(.+)$').Matches[0].Groups[1].Value; alembic upgrade head
```
Brings Supabase from `0005` to `0011_boosts` (same migrations as local). `alembic current` should then print `0011_boosts (head)`. If `SUPABASE_DATABASE_URL` isn't set in this window, paste the URL from `backend/.env` instead.
```powershell
uvicorn gigssy.main:app --host 0.0.0.0 --port 8080
```
Same window, so the API now reads and writes Supabase. Check: `curl.exe http://<your-ip>:8080/readyz`. **Never run `pytest` in this window**: tests write test data into the database they point at.

**Try the whole flow with two phones (or two accounts):** A signs in → Profile → KYC (blocked by uploads until GCS) … because apply and post need verified KYC, approve test users from the admin console, or in Supabase SQL for your own test accounts only. Then A posts a gig → B sees it in Jobs (within 10 km) → B taps "I'm interested" → A gets an alert, opens the gig, Accept → both see the chat → B sees "Unlock contact".

**Interview points:**
- *"Why no mock data in the app?"* Mocks in UI code hide integration bugs and can ship to production. Use real empty states, and seed test data on the server side (a dev/staging DB), never in the client.
- *"How does the client know a payment succeeded?"* It doesn't trust the gateway's in-app callback. The server marks the order paid only from the HMAC-signed webhook (or reconciliation); the app polls the server.
- *"Why do uploads go straight to storage?"* The API hands out a short-lived signed PUT URL, so big files never pass through the API servers. `complete` then verifies type and size and strips EXIF/GPS.

## 31. Password login, sign-up and forgot password (3 Dec 2026)

**What you see now:** Sign in = *Mobile number or email* + *Password* (with a show/hide eye), **Forgot password?** under it, then **Sign in**, then "Sign in with a one-time code instead", and at the bottom **Create a new account**.

**Decision (yours):** passwords are added *next to* OTP, not instead of it. The phone stays the account's anchor: sign-up proves it with an SMS code, and "forgot password" texts a code to that same phone. Email reset is not built yet: you haven't picked an email provider. Add it once you choose one (SES / SendGrid / Resend).

```mermaid
sequenceDiagram
    participant App
    participant API
    Note over App,API: Sign up
    App->>API: POST /v1/auth/otp/request (phone)
    App->>API: POST /v1/auth/signup (phone, code, name, email?, password)
    API-->>App: 201 tokens (signed in)
    Note over App,API: Sign in
    App->>API: POST /v1/auth/password/login (phone or email, password)
    API-->>App: 200 tokens / 401 INVALID_CREDENTIALS / 429 LOGIN_LOCKED
    Note over App,API: Forgot password
    App->>API: POST /v1/auth/password/forgot (phone or email)
    API-->>App: 202 always (code texted to the account's phone, if it exists)
    App->>API: POST /v1/auth/password/reset (phone or email, code, new password)
    API-->>App: 200 tokens, every other device signed out
```

| Piece | Where |
|---|---|
| Rules: password policy, lockout, `Credentials` | `backend/gigssy/modules/identity/domain/models.py` |
| Use cases `SignUp`, `PasswordLogin`, `ForgotPassword`, `ResetPassword` | `backend/gigssy/modules/identity/application/passwords.py` |
| Argon2id hasher, email cipher | `backend/gigssy/modules/identity/infra/adapters.py` |
| Table `identity.credentials` | migration `0012_password_login` |
| Screens | `app/app/(auth)/login.tsx`, `signup.tsx`, `forgot-password.tsx`, `otp-login.tsx` |
| Tests | `backend/tests/test_passwords.py` (19), `app/__tests__/identifier.test.ts`, `ui.test.tsx` (PasswordField) |

**Security choices:**
- **Argon2id** (`argon2-cffi`), 64 MiB / 3 passes. The salt and settings are stored inside the hash string, and `needs_rehash` upgrades old hashes at the next login.
- **Email** stored like the phone: an HMAC for lookups (`email_hash`, UNIQUE) and an AES-GCM copy (`email_enc`). Never in plain text.
- **Same answer for every failure:** a wrong password, an unknown phone and an unknown email all give `INVALID_CREDENTIALS`. A dummy hash check makes them take the same time too. "Forgot password" always answers 202.
- **5 wrong passwords lock password login for 15 minutes.** OTP sign-in and reset still work, so an attacker can't lock the owner out for good.
- **Password rules:** first NIST 800-63B (length only); **replaced on 4 Dec 2026 by the owner's rules, see section 47.** Checked *before* the SMS code is used up (`WEAK_PASSWORD`).
- **Reset signs out every other device** (`revoke_all_for_user`), then signs in this one.
- **Someone who joined with OTP** can use "Create a new account" with the same number to add a password; they keep the same account.
- **DPDP:** erasure deletes the credentials row; the data export says whether an email/password is on file.

**You run (local DB, then Supabase):**

```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\backend; .venv\Scripts\activate; pip install -e ".[dev]"
```
Installs the new `argon2-cffi` dependency (already installed on this PC's venv; needed after a fresh clone or on CI).

```powershell
alembic upgrade head
```
Local DB is already at `0012_password_login`. For Supabase, set `$env:DATABASE_URL = (Select-String -Path .env -Pattern '^SUPABASE_DATABASE_URL=(.+)$').Matches[0].Groups[1].Value` first (see section 30); it goes `0005` → `0012`.

```powershell
python -m pytest tests/test_passwords.py -q
```
19 tests: policy, sign-up, phone/email login, lockout, forgot + reset, plus 2 end-to-end tests against Postgres.

**Try it on the phone:** Create a new account → name, number, password → the code appears in the uvicorn terminal as `[DEV OTP]` → you're in. Sign out (Profile) → sign in with the password. Then "Forgot password?" → code from the terminal → new password.

**Interview points:**
- *"How do you store passwords?"* A slow, memory-hard, salted hash (Argon2id; bcrypt/scrypt are acceptable), never encryption. Settings live in the hash, so cost can be raised and old hashes upgraded on login.
- *"How do you stop account enumeration?"* The same error and the same timing for "no such user" and "wrong password", and "forgot password" always answers "accepted".
- *"Brute force?"* Per-account lockout (5 tries / 15 min) with a recovery path that still works (OTP / reset), plus the OTP limits per phone and per IP.
- *"Why revoke sessions on reset?"* If the old password leaked, the attacker's sessions must die too.
- *"Why are a reset code and a login code the same thing here?"* Both prove the same phone. A reset code grants nothing an OTP login doesn't already grant, so one mechanism with one set of rate limits is simpler and safer.

## 32. Build profiles, new sign-in screen, admin on real data, first accounts (3 Dec 2026)

### 32.1 Three builds of one app (F0-A step 5)

| `APP_ENV` (eas.json profile) | App name | Package id | API |
|---|---|---|---|
| `development` | Gigssy Dev | `com.gigssy.app.dev` | your PC (`expo start`) |
| `preview` | Gigssy Staging | `com.gigssy.app.staging` | `https://api.staging.gigssy.com` |
| `production` | Gigssy | `com.gigssy.app` | `https://api.gigssy.com` |

- `app/app.config.ts` takes `app.json` and changes only the name, ids and scheme per build, so all three can sit on one phone.
- Fixed: preview and production had **no WebSocket URL**, so a staging build would have chatted with the production server. Every profile now sets both URLs.
- A staging or store build **refuses to start** if its API URL is `http://`, `localhost`, an IP or `*.supabase.co` (`releaseUrlProblem` in `src/config/env.ts`, with tests).
- OTA updates and EAS builds stay **off** until the project has an id. You make one once with an Expo account:

```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\app; npx eas-cli login; npx eas-cli init
```
`init` prints a project id. Paste it into `EAS_PROJECT_ID_FROM_INIT` in `app/app.config.ts` and commit it. It is not a secret, and it has to be in the file because EAS's own build machines read `app.config.ts` too: a value kept only in your shell or in a GitHub secret would be missing there, and the cloud build would fail. Only `EXPO_TOKEN` is a GitHub secret. CI now ships from `master` (it said `main`, which this repo doesn't use).

- `expo-dev-client` is installed: the `development` profile needs it, and it's the step after Expo Go (Razorpay, push).

### 32.2 The sign-in screen

A navy brand header (same colour as the icon and splash) with a ticket-perforation edge, and the form in a raised card. Below that: **Forgot password?**, **Sign in**, an "or" line, **Sign in with OTP**, then "New to Gigssy? **Create an account**" and a privacy line. The eye button shows or hides the password. Tests: `__tests__/login-screen.test.tsx` (4).

### 32.3 Admin console: no made-up data

| Page | Before | Now |
|---|---|---|
| Dashboard | API returned fixed zeros | `GET /admin/v1/kpis` counts real rows (`admin/infra/kpis.py`, "today" = IST); "—" if it can't load |
| Refunds | one fake ₹49 refund, button changed only the browser | `GET /admin/v1/refunds` with filters, Approve/Reject call the API; your own request shows "Needs another admin" |
| Reports | one fake report | `GET /admin/v1/reports`, Review → dismiss / warn / suspend with an audit note |
| Public landing | three invented gigs and fixed ₹29–₹49 prices | "How Gigssy works" (prices are set by admins) |

Checked live in a browser against the API: staff login, the "Not authorised" page for a normal user, KPIs, KYC queue, refunds, and dismissing a report (`POST .../resolve → 200`).

**Your local database is a test database.** Every `pytest` run leaves accounts, jobs and reports in it ("Flaky Farhan", "asked for cash"). The admin shows them because they really are in that database. Supabase stays clean as long as you never run `pytest` against it.

### 32.4 Making the first admin and test accounts (you run this)

The first admin can't be made from the console (nobody can sign in to it yet), and the API never hands out staff roles. So there is a command-line tool. It asks for the password with hidden typing, checks it with the app's rules, stores only the Argon2 hash, writes an audit row for staff roles, and shows which database it will write to before asking "yes".

1. Upgrade Supabase (it is at `0005`):
```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\backend; .venv\Scripts\activate; $env:DATABASE_URL = (Select-String -Path .env -Pattern '^SUPABASE_DATABASE_URL=(.+)$').Matches[0].Groups[1].Value; alembic upgrade head
```
**Why this long line:** `SUPABASE_DATABASE_URL` is a line in `backend\.env`, not a Windows environment variable, so `$env:SUPABASE_DATABASE_URL` is **empty** in a new window. Setting `DATABASE_URL` to that empty value deletes it, and the app falls back to `.env`'s local URL: you'd be working on localhost without knowing. `Select-String` reads the URL out of `.env` instead, without printing the password. It lasts only for this window.

Check before going on (both must point at Supabase):
```powershell
alembic current
```
must say `0012_password_login (head)`, and `create_account` must print `Database : aws-0-ap-northeast-1.pooler.supabase.com`. If it says `localhost`, press Ctrl+C: the line above wasn't run in this window.

2. Same window, one admin and two app users. **Replace every placeholder** with the real number, name and email (the tool refuses `"Your Name"` and `@example.com`), or leave `--email` out:
```powershell
python -m gigssy.create_account --phone +91XXXXXXXXXX --name "<real name>" --email <real email> --role admin
```
```powershell
python -m gigssy.create_account --phone +91XXXXXXXXXX --name "App User One"
```
```powershell
python -m gigssy.create_account --phone +91XXXXXXXXXX --name "App User Two"
```

**Password rules** (the tool prints them before asking; section 47): 8-64 characters, no spaces, at least one A-Z, a-z, 0-9 and a special character (`@ # $ % & !`); not a well-known password; must not contain the phone number or the part of the email before `@`. The shape `Monsoon@Kite42` works. Nothing shows while you type, not even dots. Ctrl+C cancels cleanly, and nothing is written until you type `yes`.

3. Start the API on Supabase (same window) with `uvicorn gigssy.main:app --host 0.0.0.0 --port 8080`. The app users sign in on the phone with number + password. The admin signs in at `http://localhost:5173/admin/login` with the **Password** tab (mobile number or email + the password typed in step 2). The **One-time code** tab still works; the code is printed in that uvicorn window until MSG91 is set up.

### 32.5 Admin console password sign-in

`web/src/pages/AdminLoginPage.tsx` has two tabs: **Password** (default) and **One-time code**. Both call the same API as the app (`POST /v1/auth/password/login`, or the OTP endpoints), so the same lockout applies: 5 wrong passwords lock password sign-in for 15 minutes, and the OTP tab is the way back in. A wrong password and an unknown account give the same message, "Wrong mobile number, email or password." The password field is cleared after every attempt. A signed-in account without the `reviewer`/`admin` role still sees "Not authorised": the password proves *who* you are, and the role decides *what* you may open.

There is no "forgot password" page in the console on purpose: staff reset it from the Gigssy app, or sign in with a one-time code. Checked live: wrong password shows the error, right password opens the KPI dashboard.

**Interview points:**
- *"Why does the staff console use the same login endpoint as the app?"* One set of rules (hashing, lockout, timing equaliser, session revocation) to test and audit; staff powers come from roles checked on every admin request, not from a separate login.
- *"Authentication vs authorisation?"* Authentication = proving who you are (password or OTP). Authorisation = what that identity may do (roles). The console checks both.

**Interview points (32.4):**
- *"How do you create the first admin?"* With an out-of-band bootstrap tool run by an operator against the database: never a public "make me admin" endpoint, never a default password. Grant the role, audit it, then do everything else in the console.
- *"Why separate package ids per environment?"* Test builds can't overwrite the store app, can't receive its OTA updates, and testers can run both side by side.
- *"How do you stop a misconfigured release build?"* Validate configuration at startup and fail loudly (https, real domain) instead of quietly sending tokens to the wrong place.

### 32.6 Audit before the commit (3 Dec 2026, 23:12)

Before committing sections 31–32, the uncommitted work was read through again and all three test suites were re-run. Fixed:

| Found | Fix |
|---|---|
| `POST /v1/auth/signup` without first requesting a code gave **404** (the "no challenge" error leaked out) | Now `INVALID_OTP`, the same as a wrong code. New test in `test_passwords.py` |
| `create_account --role admin` saved the role and its audit row in **two** transactions, so a crash between them could grant admin without an audit row | Both are in one transaction now (`uow.audit`, in `SqlIdentityUoW`) |
| The EAS project id came only from an env var or GitHub secret, but **EAS's build machines read `app.config.ts` too** and would not have it | You paste the id into `EAS_PROJECT_ID_FROM_INIT` in `app.config.ts` (it is not a secret); CI no longer needs an `EAS_PROJECT_ID` secret |

Known limits, kept on purpose for now:
- **Emails are not verified yet.** Someone could sign up with your email first, and you would then get `EMAIL_TAKEN`. Reset still goes to the *account's phone*, so this can't take over an account. Fix: send a verification link once an email provider is chosen.
- **`LOGIN_LOCKED` shows that an account exists** (only real accounts can be locked). Most sites accept this; the lock lasts only 15 minutes, and the OTP limits still apply.

**Interview points:**
- *"Why should 'no code was requested' look the same as 'wrong code'?"* Different errors (404 vs 400) tell an attacker something about the system's state. Auth endpoints should fail in one uniform way.
- *"Why write the audit row in the same transaction?"* Audit is part of the change. If the change commits and the audit doesn't, you have a privilege grant nobody can trace: the outbox pattern applies the same idea to events.
- *"Is an unverified email a security hole?"* Only if the email can be used to recover the account. Here recovery goes to the verified phone, so the risk is that someone takes your email first, not that they take over your account.

### 32.7 Project memory lives in the repo (3 Dec 2026)

| File | Purpose |
|---|---|
| `CLAUDE.md` (root) | Permanent rules: read the docs first, inspect code, test before claiming done, the stack as it really is, your rules (you run git/Alembic, no pytest on Supabase, no dummy data, native-only app) |
| `docs/PROJECT_OVERVIEW.md` | What Gigssy is, who uses what, repo map |
| `docs/ARCHITECTURE.md` | Modules, layers, outbox, auth, environments, dated decisions |
| `docs/DEVELOPMENT_STATUS.md` | Where things stand, what is uncommitted, next steps, commands, known issues. **Updated at the end of every task** |

`docs/` used to be ignored completely (confidential client PDFs). `.gitignore` now says `docs/*` and then lets these three files through with `!docs/...`. You can't do that with `docs/` (a trailing slash ignores the folder itself, and Git never looks inside an ignored folder to find exceptions). The PDFs and `BUILD_PHASES.md` stay out of Git.

Checking the stated stack against the code found two differences, now written down: repositories use **psycopg 3 (sync)**, with asyncpg only for `/readyz` and Alembic; and `procrastinate` is installed but unused, because the worker is our own outbox relay.

**Interview points:**
- *"How do you keep a project understandable when people (or AI sessions) change?"* Put the decisions and status in version control next to the code, with dates, and make reading them the first step. Chat logs and memories are not a source of truth.
- *"`docs/` vs `docs/*` in .gitignore?"* `docs/` ignores the directory, so negations inside it can't work. `docs/*` ignores its contents, so `!docs/file.md` can bring single files back.

## 33. Is F0 done? The check (4 Dec 2026)

**F0 = the shells** (doc 10): an Expo project with design tokens, a generated API client and EAS profiles, plus an admin shell with staff login. All of that is in the code:

| F0 item | Where | Checked how |
|---|---|---|
| Expo SDK 58 app, tokens + UI kit | `app/src/theme/tokens.ts`, `app/src/ui/` | 43 tests, tsc, lint, expo-doctor 20/20 |
| Typed API client from the contract | `app/src/api/`, `contracts/openapi.json` | `openapi_export --check` says up to date |
| Auth gate, role toggle, password + OTP sign-in, sign-up, forgot password | `app/app/(auth)/`, `app/app/index.tsx` | screen tests |
| Build profiles | `app/app.config.ts`, `app/eas.json` | env tests; Android bundle exports (3.0 MB Hermes) |
| Admin shell + staff login | `web/src/components/Layout.tsx`, `AdminLoginPage.tsx` | 34 tests, tsc, lint, production build |

**Not signed off yet,** because a shell is only proven when a real person signs in on a real phone against the real database:
1. Supabase upgraded to `0012` and the first accounts created (section 32.4).
2. The firewall fix, then sign in on the phone (section 32 / `docs/DEVELOPMENT_STATUS.md`).
3. Commit the work.

**Fixed during the check:** the admin sidebar said "STAFF 2FA", but there is no second factor; it now says "STAFF DECISIONS AUDITED". The menu said "Orders, Refunds & DLQ" for a page that only lists refunds; it now says "Refunds".

**Not F0:** the admin pages for jobs, users, police checks, dead letters and prices. `docs/BUILD_PHASES.md` places them in F2-F5, next to the app screens that create that data.

**Interview points:**
- *"When is a phase done?"* When its exit check passes in the real environment, not when the code is written. Green unit tests prove the parts; an end-to-end sign-in proves the wiring (network, config, database, secrets).
- *"Why is a false security label a bug?"* Staff trust what the console says. "2FA" on screen when there is none makes people skip protections they think they have. UI text is a claim, and claims must be true.
- *"Tests skipped vs failed?"* The DB tests skip when no database is reachable, so CI without Postgres still runs the pure tests. The catch: a skip can look like a pass. Always read the skipped count (today 107 skipped because Docker Desktop was off).

## 34. F1 Onboarding & KYC, part 1 (4 Dec 2026)

**What was built**

| Where | What |
|---|---|
| Backend | `PATCH /v1/me` (name, home city, bio; send only what changes, an empty bio clears it). `/v1/me` now also returns `bio` and `profile_complete`. Rules live in `UserAccount.update_profile` (domain); the city must be live in `kernel.cities`. No migration: the columns already existed |
| App | `app/onboarding.tsx`: name + city + "Find work / Need help / Both" (+ skills when finding work). The tabs layout sends every account there until `profile_complete` is true. `app/edit-profile.tsx`: name, city, bio, skills. Profile tab shows bio + skills. KYC screen: optional business-proof photo |
| Admin console | `/admin/users` (search by full number or name, query kept in the URL) and `/admin/users/:id` (profile, badges, consents, suspensions, applications). Sidebar link "Users" |
| Bug fix | `media.erase_user` mixed Postgres' `now()` with the app clock, so `test_dpdp` failed about 1 run in 3 (`files: 1 != 0`). Both now use the app clock; 8/8 runs pass |

**How "needs onboarding" is decided.** An account made by phone OTP gets the name `Gigssy User` (`PLACEHOLDER_NAME`). `profile_complete = name != placeholder AND city set`. Nobody can save the placeholder as their name, so the flag can't get stuck. Password sign-ups already ask for a name, so they skip the step.

**Try it**
1. Start the API and the app (startup commands in `docs/DEVELOPMENT_STATUS.md`).
2. Sign in with an OTP on a number with no account: the app opens "Welcome to Gigssy". Fill it in: you land on the feed.
3. Profile tab -> "Edit profile & skills": change the bio, save, see it on the Profile tab.
4. Admin console -> Users: search the full number (masked in the results), open the user.

**Interview points:**
- *"Why PATCH and not PUT for the profile?"* PUT replaces the whole resource; the app only sends what changed. With PATCH, `null`/missing means "leave it", so two screens editing different fields can't wipe each other.
- *"Why not a `onboarded_at` column?"* It needs a migration (and a Supabase upgrade) to answer a question the data already answers. A derived flag from a named constant is enough, and the rule that blocks saving the placeholder keeps it honest. If onboarding grows (terms accepted, photo), a column becomes worth it.
- *"Why check rules in the app if the server checks them?"* Only for a quick, clear message. The server is the source of truth; `src/lib/profile.ts` mirrors it and says so.
- *"Why can't staff search part of a phone number?"* Phones are stored as an HMAC + an encrypted copy. A hash only matches the whole number, which is the point: no `LIKE '%3210'` over phone numbers, so staff can't trawl for numbers.
- *"How did you find the flaky test?"* Ran it alone 4 times, read the diff (`files: 1`), followed `media.files.delete_after`: written with the database clock, compared with the Python clock. Measured the skew (about ±2 ms between Windows and the Docker VM). Rule: **one clock per comparison**.

**Not in this part (still F1):** "My verification" status screen polish, avatar photo, a real-phone run of onboarding + KYC upload (needs the GCS bucket or the local storage stand-in reachable from the phone).

## 35. F1 part 2: KYC from a real phone, status screens, decision alert (4 Dec 2026)

**The problem.** In local dev the API handed out fake `storage.googleapis.com` upload links (`LocalObjectStore`). Fine for tests, but a phone's PUT went nowhere, so KYC could never be submitted from a phone.

**What was built**

| Where | What |
|---|---|
| Backend | `DiskObjectStore` (`media/infra/adapters.py`): files under `backend/.local-storage/` (git-ignored, it holds ID photos). Links are **relative** paths on our own API, `/v1/dev-storage/{bucket}/{key}?exp=..&sig=..`, signed with an HMAC over method + bucket + key + expiry. Two routes (`PUT`, `GET`) answer only when that store is active and are left out of `openapi.json`. Chosen automatically when `APP_ENV=local` (the API you run by hand); tests (`APP_ENV=test`) keep the in-memory store. Real bytes mean `complete` now really checks them (size, magic bytes) and strips EXIF/GPS, same as production |
| Backend | `KycDecided` -> new `notifications.kyc_decided` handler: inbox item + push ("You're verified" / "Verification not accepted"). The text never says why: lock screens are public |
| App | `apiUrl()` in `src/config/env.ts` puts the API base in front of relative links (uploads, 360° photo), so links follow the PC's Wi-Fi IP. KYC screen: consent checkbox (recorded as `kyc_processing` consent, version `2026-12`, before any upload), "Uploading photo 2 of 3…", hints per photo, a friendly text per reject reason, "Submit again", "Check again" while in review, verified date. `Checkbox` added to the UI kit. Tapping the KYC alert in the inbox opens the KYC screen |
| Admin console | KYC review images go through `storageUrl()`, so dev-storage links load (through the Vite proxy) |

**Try it on the phone**
1. Start the API (`uvicorn ... --host 0.0.0.0`) and the worker (`python -m gigssy.workers`): the worker delivers the decision alert.
2. App -> Profile -> "Identity verification (KYC)": add ID front + selfie, last 4, tick the box, Submit. You see "Uploading photo 1 of 2…", then "In review".
3. Check `backend\.local-storage\kyc-private\` on the PC: the photos are there (EXIF removed).
4. Admin console -> KYC Queue -> open it: the images show. Reject with "blurry" -> the phone gets "Verification not accepted"; the KYC screen shows the reason and "Submit again".

**Interview points:**
- *"Why not just let the API accept uploads in production too?"* Image bytes through the API cost CPU, memory and Cloud Run request time, and a slow phone holds a connection open. Signed direct-to-bucket uploads keep the API small. The dev store copies that shape (signed, expiring, method-bound link; then `complete`) so the app code is the same in both.
- *"How is the dev link protected?"* HMAC-SHA256 with a key derived from the JWT secret; the signature covers the method (a PUT link can't read), bucket, key and expiry (can't be stretched). Keys are checked against a strict pattern and the resolved path must stay under the storage folder (no `../`). Size is capped while streaming (413).
- *"Why relative links?"* The API doesn't know which IP the phone uses to reach it. The client knows its own API base (which already follows the Wi-Fi IP), so it completes the link. GCS links are absolute and pass through untouched.
- *"Why record consent before uploading?"* DPDP: purpose-bound consent must come before processing. The consent row has a version, so if the text changes, people agree again.
- *"What may a push notification say?"* Only what is safe on a locked screen: the outcome, never the reason or document details.

### 35.1 The backend refuses KYC without consent

`SubmitKyc` now checks first that the person has an **active** `kyc_processing` consent (any version, not withdrawn); otherwise `422 KYC_CONSENT_REQUIRED` and nothing is stored. Trust doesn't read Identity's tables: it declares what it needs (`ConsentLookup = Callable[[user_id, purpose], bool]` in `trust/application/use_cases.py`), Identity provides `IdentityServices.has_active_consent`, and `gigssy/composition.py` plugs one into the other. The app already records the consent before uploading, and shows "Tick the box to agree to the ID check" if the server ever says no.

**Interview points:**
- *"Why enforce on the server if the app already asks?"* Any client (an old app version, a script with a stolen token) can call the API. A legal requirement (DPDP: purpose-bound consent before processing) must hold at the point of processing, not in one UI.
- *"How do modules talk without importing each other's internals?"* The consumer owns the port (customer-supplier). Trust names the question; Identity answers; the composition root wires it. import-linter would fail the build if Trust imported Identity's infra.
- *"Why is the dependency required, not optional with a default?"* A default of "always allowed" would silently switch off a legal check if someone forgot to wire it. Required means a missing wire fails at startup and in tests.

**Still open:** ~~avatar photo~~ (done in 36).

## 36. F1 part 3: the profile photo (4 Dec 2026)

**What was built**

| Where | What |
|---|---|
| Backend, Media | An `avatar` upload must be a photo (JPEG/PNG/WebP): a PDF is refused at `POST /v1/media/upload-url` (422). New `discard(media_id)` on Media's public gateway: sets `delete_after = now` so the daily purge deletes the file (same clock as the purge) |
| Backend, Identity | `UserAccount.set_avatar()` returns the photo it replaced. `SetAvatar` use case: the file must be **your** `avatar` upload and **ready** (`complete` ran, so EXIF/GPS is gone); otherwise 404 / 422 / 409. After the commit, the old photo goes to `discard`. Identity's port `AvatarFiles` (describe, signed read link, discard) is answered by Media through `_AvatarFilesFromMedia` in `gigssy/composition.py` |
| API | `PUT /v1/me/avatar {media_id}`, `DELETE /v1/me/avatar` (both return the account). `avatar_url` (signed, 1 hour) on `GET /v1/me` and `GET /v1/users/{id}/public`. Contract and both `schema.d.ts` regenerated |
| App | `Avatar` in the UI kit: the photo, or initials if there's none or the link fails (no stock picture). Edit profile: "Take photo" / "Choose photo" (cropped square, front camera), "Remove"; saved at once, 512 px. Profile tab shows it next to the name. `pickPhoto(source, front, square)` and `uploadPhoto(uri, purpose, maxWidth)` got optional arguments; KYC calls are unchanged |

**Try it on the phone** (after restarting the API): Profile -> "Edit profile & skills" -> "Choose photo" -> crop -> the circle shows it, and so does the Profile tab. The file is in `backend\.local-storage\avatars\`. Change it again: the old file disappears after the worker's daily purge (the row gets `delete_after` straight away).

**Interview points:**
- *"Why is the photo a separate endpoint and not a field in `PATCH /me`?"* Setting it needs a check in another module (Media: is this file yours, finished, a photo?) and a side effect (delete the old file). Keeping it apart keeps `PATCH /me` a plain field update, and the endpoint can return 404/409 with a precise reason.
- *"Why must the upload be `ready`?"* `complete` checks the magic bytes and re-encodes the image without EXIF. A profile photo is shown to strangers; a phone photo's GPS tag would reveal where someone lives.
- *"Why delete the old photo after the commit, not before?"* If the database update fails, the user still has their old photo. A file deleted too early can't come back; a file deleted a bit late costs nothing.
- *"Why ask for the gateway on every call in `_AvatarFilesFromMedia`?"* Tests swap `app.state.media.store`; a gateway captured once at startup would keep the old store. It's also simply where Media's own `gateway` property points.
- *"Why initials and not a default picture?"* No dummy data: a generic face looks like a real photo. Initials are honest and still help people tell profiles apart.

## 37. F2.1 The feed (4 Dec 2026)

**What was built**

| Where | What |
|---|---|
| Backend, Jobs | `client_id` added to each `GET /v1/jobs` item (`FeedItem` + the feed SQL + `FeedItemOut`). Nothing else changed; `test_jobs.py` checks it. Contract and both `schema.d.ts` regenerated |
| App, `src/api/queries.ts` | `useFeed(coords, category, radiusKm)` is now a React Query **infinite query**: page 1 has no cursor, the next page uses `next_cursor`, 20 per page. `FEED_RADII_KM = [2, 5, 10, 25]`, default 10. New `usePublicProfile(userId)` (`GET /v1/users/{id}/public`, fresh for 30 min because the photo link lasts 1 h) |
| App, `JobTicketCard.tsx` | The poster's `Avatar` (32 px) next to their name; initials while it loads, when there is no photo or when the lookup fails. `feedItemToTicket()` maps an API item to the ticket. The screen-reader sentence now also says who posted it and whether they are KYC verified |
| App, `(tabs)/feed.tsx` | Category chips + distance chips ("Within 2/5/10/25 km"); pull to refresh; "Load more" while there is a next page, then "That's every open gig within N km"; honest states: location off (Allow location / Open settings), GPS error, first-load error with retry, a failed refresh keeps the tickets and shows a red line, a failed "Load more" keeps the tickets and offers "Try again", empty feed offers "Show all categories" or "Look within 25 km" |
| Tests | `__tests__/feed-screen.test.tsx` (15 tests); `ui.test.tsx` ticket test updated |

**The decision: how the ticket gets the poster's photo.** The feed had the poster's name but not their id or photo. Two options: (a) the feed returns a signed `client_avatar_url`, or (b) the feed returns `client_id` and the app reads the public card it already has an endpoint for. We chose **(b)**: one column in Jobs' own table, no new cross-module call (signing a photo link belongs to Identity + Media; putting it in the Jobs feed would make Jobs depend on both), and React Query asks once per *poster*, not per ticket, and caches it. Cost: up to 20 extra small requests on a fresh page of 20 different posters. If the pilot shows that hurts, a batch endpoint (`GET /v1/users/public?ids=...`) replaces it without touching the screen.

**Try it on the phone:** see the checklist in `docs/DEVELOPMENT_STATUS.md` (F2.1 phone check).

**Interview points:**
- *"Why cursor paging and not `?page=2`?"* OFFSET pages shift when someone posts a gig between two requests: a ticket shows up twice or is skipped. The API's cursor is the last row's sort key (rank, distance, id), so the next page starts exactly after it. The app also drops a repeated `job_id`, in case a refresh races "Load more".
- *"Why `useInfiniteQuery` and not your own list in state?"* It keeps the pages, the next cursor, "is the next page loading" and "did it fail" for us, and a pull to refresh reloads the shown pages in order with fresh cursors. Own state would need all of that again, with the bugs.
- *"Why is the location rounded in the query key?"* Three decimals is about 110 m. Without rounding, every GPS wobble would be a new key and throw away the loaded pages.
- *"Why does a failed refresh keep the old tickets?"* Blanking a working list because the network blinked is worse than showing slightly old gigs with a clear "Couldn't refresh" line. A first load with nothing to show gets the full error screen instead.
- *"Why does the empty feed offer a wider distance?"* An empty list with no next step is a dead end; the most likely fix (look further, or drop the category filter) is one tap.
- *"Why isn't the avatar announced separately to screen readers?"* The whole ticket is one button with one sentence ("…, posted by Rohan S, KYC verified"). Separate elements inside a button would make TalkBack read fragments.

## 38. F2.2 Job detail + "I'm interested" (4 Dec 2026)

**What was built**

| Where | What |
|---|---|
| Backend, Jobs domain | Apply refusals got their own codes instead of generic ones: `OWN_JOB` (422, was `DOMAIN_ERROR`), `ALREADY_APPLIED` (409, was `CONFLICT`), `JOB_NOT_OPEN` (409, was `CONFLICT`), and applying to a full job now says `SLOTS_FULL` (409). They subclass the old errors, so HTTP statuses and any `except Conflict` stay the same. The duplicate check from the database's unique index raises `ALREADY_APPLIED` too. No endpoint shape changed: the contract is identical |
| App, `src/lib/applyGate.ts` | One shape for "why you can't apply + the one fix": `applyRefusal(code)` for the server's answer, `applyPrecheck(me, needsPolice)` from your own badges before you tap, `closedJobBlock(status, slotsLeft)` from the gig itself |
| App, `jobs/[id].tsx` | Poster photo (`PosterAvatar`, moved out of `JobTicketCard` into its own file), "Police check needed" badge, optional note to the client (max 300), and a reason card in place of "I'm interested" when applying can't work: Verify my ID (-> KYC), ID in review (-> status), police check (-> other gigs), apply ban, suspended, blocked, slots full, closed, own gig, already applied (-> refresh). The server's refusal no longer jumps to the KYC screen by itself; it offers it. Pull to refresh asks again |
| App, `errors.ts` | Messages for the three new codes |
| Tests | `apply-gate.test.ts` (17), `job-detail-screen.test.tsx` (18); backend `test_jobs.py` checks `ALREADY_APPLIED`, `OWN_JOB`, `SLOTS_FULL`, `JOB_NOT_OPEN` |

**Bug caught by a test while building:** the first version made a new idempotency key on *every* failed apply. After a network error the first request may have reached the server, so a retry with a new key could create a second application. Now only a definite refusal gets a new key; a network retry reuses the old one.

**Interview points:**
- *"Why check eligibility in the app when the server checks anyway?"* So the screen never offers a button that is sure to fail. The server stays the judge: the app's check uses badges that can be stale, so every server refusal maps to the same reason card.
- *"Why a reason card with one action, not an alert?"* An alert says "no" and disappears. The card stays where the button was, says why, and offers the one thing that helps (verify ID, see other gigs, refresh). If there is nothing to do in the app (apply ban, suspension), it says so honestly instead of showing a useless button.
- *"Why give each refusal its own error code?"* The app must not parse English `detail` text. A stable code is part of the API contract; the wording can change freely.
- *"Why subclass `Conflict` instead of a new base class?"* Existing callers that catch `Conflict` and clients that look at the HTTP status keep working. Only the `code` gets more precise.
- *"Why reuse the idempotency key after a network error but not after a refusal?"* A timeout doesn't tell you whether the server did the work: same key means "same attempt", so the server can return the first result. A refusal is a definite answer, so the next tap (say, after KYC) is a new attempt.

## 39. F2.3 Post a gig + My posts (4 Dec 2026)

What changed (app only, the API already had `POST /v1/jobs` and `GET /v1/me/jobs`):
- `src/lib/postJob.ts`: the form as plain data, `validatePostJob`, `buildPostJobBody`, status
  labels and the Active/Past filter. The screen only holds state and calls these.
- `jobs/new.tsx`: a visible map pin ("Pin my exact spot" takes a fresh high-accuracy GPS fix,
  "Check in Maps" opens it), optional pay note, publishes the pin the person saw.
- `jobs/posted.tsx`: success screen; back gesture and header back are off.
- `(tabs)/post.tsx`: status badges with words and tones, Active / Past / All chips, an empty
  message per filter.

Interview points:
- **Why pull validation out of the screen?** Pure functions are tested without rendering, and
  the limits sit in one file next to a comment naming the server model they mirror. The
  server still validates: client checks are for fast, friendly messages, not for safety.
- **Why publish the pin the user saw, not a GPS fix taken at submit?** The old code took a new
  fix on submit, so the posted spot could differ from what was shown. What you confirm is
  what you send.
- **Why no draggable map?** `react-native-maps` on Android needs a Google Maps API key (an
  outside account). Until then GPS + "open in Maps to check" is honest and works offline of
  any key.
- **Why a success screen with back disabled?** After a POST, going back to a filled form
  invites a second publish. The idempotency key covers a retried request, but a new tap
  after success is a new post; removing the way back avoids it.
- **Active vs past is computed on the phone.** `GET /v1/me/jobs` returns a short list per
  client, so a server filter isn't worth an API change yet.

## 40. F2.4 Client side of applications (4 Dec 2026)

What changed (app only; `GET /v1/jobs/{id}/applications`, accept, decline and cancel existed):
- `src/lib/applicants.ts`: status words, pending-first sort, slot maths, `canAccept`, cancel reasons.
- `ApplicantCard`: photo via `PosterAvatar(freelancer_id)`, rating or "No ratings yet", gigs
  done, ID/police badges, note, Accept / Decline / Open chat.
- `CancelGigCard`: "Cancel this gig" opens a reason picker; the reason code goes to the API.
- `jobs/[id].tsx`: slots counter above the list, decline confirm, refresh on `SLOTS_FULL`.

Interview points:
- **Who guards the last slot?** The server: accept locks the job row, so two taps on two
  phones can't both win. The app hiding Accept is only a hint; on `SLOTS_FULL` it refetches
  so the screen shows the truth instead of guessing.
- **Why confirm decline but not accept?** Decline is final and tells the person no. Accept
  is what the client came to do and is reversible by cancelling; extra dialogs on the happy
  path slow the main flow.
- **Why reason codes, not free text?** Codes are short (server max 60), countable in the
  admin console and free of personal data. Free text can be added later as a separate field.
- **Why sort pending first?** The list is a to-do list for the client: people waiting for a
  decision matter most, and oldest first is fair to whoever applied early.

## 41. Two test accounts with real data (4 Dec 2026)

For testing the app by hand you need two people: one who posts gigs and one who applies. `python -m gigssy.seed_test_accounts` makes them in whatever database `DATABASE_URL` points at (it shows the host and asks "yes" first):

| Account | Phone (sign in with) | What it has |
|---|---|---|
| **Asha (test)** | `9000020001` | Profile, ID verified, both roles, **4 open gigs** near the place you give (event staff 2 slots, delivery, dog walking per hour, tuition that needs a police check) |
| **Ravi (test)** | `9000020002` | Profile + skills (event staff, delivery, dog walking), ID verified, both roles, **1 application** with a note to Asha's college-fest gig |

Both use **one password you type** (hidden, the app's rules). It is never printed or saved anywhere except as an Argon2 hash.

**How it's built:** accounts are written by the same `write_account()` as `create_account` (now shared). Everything else (profile, roles, skills, KYC consent, the 4 gigs, the application) goes through the **real API in-process** (FastAPI `TestClient`), so the same validation and events apply as from the phone. Only the ID badge is set directly, because test people have no real ID documents. Each gets an audit row `kyc.verified_for_testing` with `real_review: false`, so nobody mistakes it for a real review. It refuses to run if either phone already exists, so it never changes existing data. Tests: `tests/test_seed_test_accounts.py` (3, local DB, random phones).

**You run, for Supabase** (all in one window; Supabase must be at `0012` first, section 32.4):
```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\backend; .venv\Scripts\activate; $env:DATABASE_URL = (Select-String -Path .env -Pattern '^SUPABASE_DATABASE_URL=(.+)$').Matches[0].Groups[1].Value; alembic current
```
Must say `0012_password_login (head)` (if not: `alembic upgrade head`). Then:
```powershell
python -m gigssy.seed_test_accounts --lat 12.9719 --lng 77.6412 --area "Indiranagar"
```
Use your own spot for `--lat/--lng` (long-press in Google Maps shows it) so the gigs are inside the feed's distance. It must print `Database : aws-0-ap-northeast-1.pooler.supabase.com`.

**Then the phone uses Supabase only if the API does:** start uvicorn **in that same window** (`uvicorn gigssy.main:app --reload --host 0.0.0.0 --port 8080`), and the worker in another window with the same `$env:DATABASE_URL` line. An API started in a fresh window talks to the local Docker database instead.

**Interview points:**
- *"How do you seed test data without faking the system?"* Drive it through the real API so validation, events and rules run. Only shortcut what is impossible for a test person (a real ID review), and audit that shortcut.
- *"Why refuse instead of 'upsert' when the account exists?"* A seed tool that edits existing rows can silently damage real data. Refusing is safe and the message says why.
- *"Why fixed numbers like 90000 2000x?"* Password login sends no SMS, so they cost nothing, and they're easy to spot in the admin console. **But they look like real Indian mobiles and might belong to someone:** never tap "Forgot password" or OTP sign-in for them once MSG91 is live (the code would go to a stranger), and delete these accounts before launch.

## 41. F2.5 Freelancer applications tracker (4 Dec 2026)

What changed (app only; `GET /v1/me/applications` and withdraw existed):
- `src/lib/myApplications.ts`: `trackerView(app)` turns application status + job status into
  label, tone, hint, Active/Past and which buttons show.
- `(tabs)/applications.tsx`: Active / Past chips, withdraw with confirm, "Unlock contact" on
  accepted applications, each card opens its gig, an empty message per filter.

Interview points:
- **Why derive "Expired" instead of adding a status?** The application didn't change; its gig
  did. Reading `job_status` shows the truth with no migration and no cron job writing to every
  application. Add a real status only if the server needs to act on it.
- **Why one function returning a view object?** Every rule (label, colour, which buttons) is
  in one tested place; the screen just draws it. Adding a status touches one switch.
- **Why refetch after a failed withdraw?** The usual cause is that the client acted at the
  same moment (accepted, cancelled). Refetching shows the new state rather than a stale card.
- **Withdraw is offered while accepted too**: freelancers' plans change; a withdraw frees the
  slot for someone else, which is better for the client than a no-show.

## 42. F2.6 Notifications: inbox taps and settings (4 Dec 2026)

What changed (app only; inbox, read and prefs endpoints existed):
- `src/lib/notifications.ts`: `inboxTarget(item)` picks the screen from the inbox type and its
  `data` (job_id / application_id), plus quiet-hours parsing.
- `app/notification-settings.tsx`: job alerts on/off, radius 2/5/10/25 km, "nearby" measured
  from a fixed spot or from where you last used the app, quiet hours (IST).
- Inbox: cards with nowhere to go are not tappable; a "Notification settings" link on top.

Not done (blocked): push permission and `POST /v1/me/devices`. Android push tokens come from
FCM, which needs `expo-notifications`, the Firebase `google-services.json` and a dev build (Expo
Go can't receive remote push on Android). The settings screen says so instead of pretending.

Interview points:
- **Why route by type, not by whatever id is in `data`?** The same `job_id` means different
  things: for "accepted" the useful next screen is unlock, for "new applicant" it's the gig.
  One mapping function, unit-tested for every type, keeps that decision in one place.
- **Why settings are server-side, not on the phone?** The worker that creates job alerts runs
  on the server; it must know radius, quiet hours and on/off without the phone being online.
- **Why "both or neither" quiet hours?** The server rejects a half pair (`model_validator`);
  checking first gives a friendly message instead of a 422.
- **Why the inbox exists even with push?** Push is best-effort (the OS can drop it, users turn
  it off). The inbox is the durable record; push is only a doorbell pointing at it.

## 43. F2.7 Admin Jobs page (4 Dec 2026)

What changed (web only; `/admin/v1/jobs`, `/jobs/{id}` and `/jobs/{id}/cancel` existed):
- `web/src/pages/JobsPage.tsx`: status chips with counts from `status_counts`, title/area
  search, keyset cursor "Load more"; filters live in the URL.
- `web/src/pages/JobDetailPage.tsx`: facts, applicants, status history, staff actions,
  cancel form (admins only) with reason + browser confirm.
- `web/src/pages/jobs/logic.ts`: tones, `canStaffCancel`, reason check, pay line.
- `web/src/api/client.ts` + `types.ts`: three calls typed from the generated contract.

Interview points:
- **Why filters in the URL?** Back from a job returns to the same filtered list, and a link
  can be shared with another admin. The URL is the state; nothing to sync.
- **Why cursor paging, not page numbers?** New jobs arrive all the time; offset pages shift
  and repeat rows. A cursor ("after this created_at + id") is stable and uses an index.
- **Why does the UI hide cancel for reviewers if the server already refuses?** Defence in
  depth: the server's 403 is the rule; hiding the form is courtesy so a reviewer isn't
  offered a button that can only fail.
- **Why a written reason with a minimum length?** Staff cancelling a user's gig is a
  privileged action; the reason goes to the audit log (`job.cancel`) so the action can be
  reviewed later. Five characters stops "x" and "." without being bureaucratic.

## 44. F2.8 Admin user detail: posted jobs and applications (4 Dec 2026)

What changed (web only): `UserDetailPage.tsx` gets a "Posted jobs (as a client)" table from
`GET /admin/v1/jobs?client_id=` (the F2.7 call with one more filter); applications link to the
admin job page and use the same status colours as the Jobs pages.

Interview points:
- **Why reuse the jobs list endpoint instead of a new `/users/{id}/jobs`?** Same data, same
  rules, same paging; one endpoint to test and secure. A filter parameter is cheaper than a
  second route that would drift.
- **Why only the newest 50 here?** The user page is an overview; the count comes from
  `status_counts`, so staff see the total without loading every row.
- **Why the module boundary still holds:** Identity serves the profile, Jobs serves jobs and
  applications; the page composes them in the browser. No module imports another (doc 2).

### 41.1 Setting a new password for existing accounts (4 Dec 2026)

`python -m gigssy.set_password --phone <E.164> [--phone ...]` sets **one** new password for the accounts you name, like "Forgot password" does: the password is typed hidden (never on the command line, so it isn't saved in PowerShell history), checked with the app's rules for each account, stored only as an Argon2 hash with its own salt. Any lock is cleared, **every device is signed out**, and each change gets an audit row `password.set_by_operator`. It shows the database and the accounts and asks "yes" first. A phone without an account is refused, never created. Tests: `tests/test_set_password.py` (3).

**Interview point:** *"How do operators reset a password safely?"* Never with an `UPDATE ... SET password = ...` in SQL. Use the same code path as the user's reset (hash, lock clear, session revoke) plus an audit row, so the change is safe, consistent and traceable.

## 45. F2.9 F2 exit test preparation (4 Dec 2026)

Before the two-phone test: backend suite with the real local DB (293 passed), all three test
suites, then a scripted end-to-end run (E1-E8 in the status file).

Found while preparing:
- **Test isolation:** `test_create_account` used a fixed email; the local DB keeps rows between
  runs, so the second run failed on "already belongs to another account". Fix: derive the
  email from the random phone. Rule: tests against a persistent DB must create unique data.
- **Copy that lied:** the F2.6 settings screen said alerts follow the phone; the server's
  fan-out only matches saved alert spots. Reading the producer (the job-alert use case) before
  the test caught it. Fix: say "Not set yet" and that no alerts arrive until a spot is set.

Interview points:
- **Why an exit test after unit tests pass?** Unit tests check parts against their own
  assumptions; only the end-to-end run checks the assumptions between parts (worker running,
  alert spot set, skills matching the category).
- **Why the worker matters:** job alerts are made by the outbox relay, not by the request
  that posted the job. If the worker is down, posting still works; alerts just wait.

## 46. Switching between Docker and Supabase; why a login says 401 (4 Dec 2026)

**Bug:** password login on the phone and admin console gave `401 INVALID_CREDENTIALS` for
Asha (test), Ravi (test) and the admin account. The API window used `DATABASE_URL` from
`backend/.env` (local Docker, port 5434); those accounts only exist in Supabase. Proof:
Supabase showed `failed_attempts = 0` for all three, so no request ever reached it.

**What changed:**
- `DB_TARGET` in `gigssy/config.py` (`resolve_database_url`): `local` (default) uses
  `DATABASE_URL`, `supabase` uses `SUPABASE_DATABASE_URL`. Set it per window:
  `$env:DB_TARGET = "supabase"` before uvicorn, the worker, `alembic` or the seed tools.
  The startup line `[gigssy] database: ... (Supabase)` confirms it.
- Supabase pooler "tenant id" check (`check_supabase_pooler_url`): on
  `*.pooler.supabase.com` the user must be `postgres.<project-ref>`, and the port 5432
  (session mode). Wrong values stop startup with a clear message (no password, no ref shown).
- Dev-only reason for a refused login: `InvalidCredentials.reason` (no account / no password
  yet / wrong password / deleted). In local dev the API prints
  `[DEV] 401 INVALID_CREDENTIALS: <reason> (database: <host>)`. The HTTP answer is unchanged.
- `tests/conftest.py` stops pytest if the database is not local (and ignores `DB_TARGET`).
- Tests: `test_db_target.py` (switch, tenant id, port, guard), new cases in
  `test_passwords.py` (reason per case, same response body, only a wrong password counts
  towards the lock, end-to-end over HTTP + Postgres).

Interview points:
- **What is the "tenant id" in a Supabase URL?** The pooler (Supavisor) is shared by many
  projects on one host, so it routes by user name `postgres.<project-ref>`. Plain `postgres`
  gives "Tenant or user not found". A direct `db.<ref>.supabase.co` host doesn't need it.
- **Session (5432) vs transaction (6543) pooling:** transaction mode hands a different server
  connection to every transaction, so `LISTEN/NOTIFY` (our live chat) and session settings
  break. We use session mode.
- **Why one 401 for every reason?** Different answers would let anyone test which phones
  have accounts (account enumeration). The reason is only useful to us, so it goes to the dev
  terminal, never to the client. A dummy Argon2 check also keeps the timing the same.
- **Why a switch instead of pasting the URL?** The URL holds the password; pasting it into
  terminals leaks it into history and chat. One word picks between two URLs that live only in
  the git-ignored `.env`.
- **Why a pytest guard?** Tests create and delete rows; one run against Supabase would fill
  the manual-testing data with junk. A rule in a doc is easy to forget; a guard isn't.

## 47. New password rules (4 Dec 2026)

The owner replaced the NIST "length only" rule with explicit rules. A password must:

1. be 8-64 characters; 2. have no spaces; 3. have an uppercase letter (A-Z); 4. a lowercase
letter (a-z); 5. a digit (0-9); 6. a special character (`@ # $ % & !` or any other symbol);
7. not be a common password (`password123`, `12345678`, `admin123`, `p@ssw0rd`, ...,
compared lower-cased so `Password@123` is refused too); 8. not contain the phone number or
the email's username (the part before `@`, if 3+ characters); 9. passwords are
case-sensitive (`Moon@1234` and `moon@1234` are different).

**Where it lives**
- Server (the real check): `identity/domain/models.py` `password_problems()` +
  `check_password_policy()`. Used by sign-up, reset, `create_account`, `seed_test_accounts`
  and `set_password`. The error names every broken rule: `the password needs no spaces, an
  uppercase letter (A-Z), ...`.
- API: sign-up and reset accept `max_length=64`; **login still accepts up to 128**, so a
  longer password someone already set keeps working.
- App: `src/lib/identifier.ts` `passwordProblems()` / `passwordError()` give the same answer
  before the SMS is sent (no wasted code); the hint under the field lists the rules.

**Existing passwords keep working.** Rules apply only when a password is *set*. So the
earlier shared test password still signs in; but setting a new one like `Moon1234` is now
refused (no special character): use something like `Moon@1234`.

**Interview points**
- *Why check on both client and server?* The client check is only for speed and a clear
  message; the server is the only one that counts (anyone can call the API directly).
- *Why a maximum of 64?* Argon2 handles long input fine, but a cap stops someone sending
  megabytes to burn CPU. Login keeps 128 so no old password gets locked out by a new limit.
- *Why don't rules apply at login?* Re-checking would lock out users whose password was
  valid when they set it. The usual way is to ask for a new password at the next reset.
- *NIST trade-off:* NIST 800-63B says composition rules push people to `Password@1`-style
  passwords; the common list (compared lower-cased) covers those. The owner chose explicit
  rules because users and auditors expect them; this is a product decision, documented.
- *Why case-sensitive "for free"?* Argon2 hashes the exact bytes; we never lower-case a
  password (only emails are lower-cased).

## 46. F3.1 Unlock screen (4 Dec 2026)

What changed (app only; `POST /v1/unlocks`, `GET /v1/unlocks/{id}` existed):
- `src/lib/unlock.ts`: price from `/v1/meta` before an order exists, one message per refusal
  code, "already unlocked" check.
- `unlock/[applicationId].tsx`: price + what you get, Pay -> server order -> checkout ->
  poll; contact card (client photo, badges, exact address, chat) once unlocked.

Interview points:
- **Who decides the payment succeeded?** Never the app. The server flips `unlocked` only when
  the gateway's *signed webhook* arrives; the app polls for that. A tampered app can't unlock.
- **Why an idempotency key per visit?** A double tap or a retry after a timeout must not create
  two orders; the server returns the same order for the same key.
- **Why show the meta price first but charge the order amount?** The price can change between
  screens (admin price change); the order is the contract, so it replaces the preview.
- **"Already unlocked" is success, not an error**: the user's goal is met; showing an error
  for it would be confusing.
- **Why no phone number on the contact card?** The phone is encrypted PII and no endpoint
  reveals it; in-app chat after unlock is the contact channel, which keeps both sides' numbers
  private (doc 3 privacy).

## 48. Phone and email rules (4 Dec 2026)

**Phone (India):** required; exactly 10 digits starting 6, 7, 8 or 9; `+91` in front is
optional (`9876543210` and `+919876543210` are the same account); no letters or special
characters; unique (one account per phone, via the unique `phone_hash`); checked on the
backend; ownership proved by OTP (sign-up and OTP login).
- Server: `normalise_indian_phone()` in `identity/domain/models.py` (error `INVALID_PHONE`);
  the API's `IndianPhone` / `Identifier` types in `identity/api/router.py` accept both forms
  and hand the use cases E.164. Field names stay `phone_e164` so old clients keep working.
- App and admin console: `toIndianE164()` accepts the same, and drops spaces typed for
  readability (`98765 43210`). Dashes, brackets, letters and a leading `0` are refused.
- CLI tools (`create_account`, `set_password`) take `--phone 9876543210` too.

**Email:** required at sign-up (the app's field is no longer "optional"); valid format;
exactly one `@`; a real-looking domain (`gmail.com`, `mail.example.in`: labels of
letters/digits/hyphens, 2+ letter ending); no spaces; at most 254 characters; one account
per email (`EMAIL_TAKEN`); invalid or incomplete ones refused (`INVALID_EMAIL`).
- Compared lower-cased. The rule says "lower-case the domain"; we lower-case the **whole**
  address, as before, because Gmail and most providers treat `Asha@` and `asha@` as one
  inbox, so they must be one account. Changing it now would also break the stored hashes.
- Accounts made by OTP login (and by the CLI without `--email`) still have no email; the
  rule applies to the sign-up form.

**Interview points**
- *Why normalise at the edge?* The API accepts what people type, then turns it into one
  canonical form (E.164) before anything else sees it. Every hash, lookup and SMS uses one
  form, so the same phone can never become two accounts.
- *Why not strip any non-digit on the server?* The owner's rule says no special characters;
  being strict on the server and friendly in the app (spaces only) keeps both honest.
- *Why one email regex in three places?* App and console check for a fast message; the
  server is the one that counts. Tests in all three pin the same examples.

## 47. F3.2 Location block and the 360° entrance photo (6 Dec 2026)

What changed (app only; `PUT/GET/DELETE /v1/jobs/{id}/pano` existed):
- `usePano`: fetches the 5-minute signed link; refetched every 4 minutes.
- `app/pano/[jobId].tsx`: the photo at 60% screen height in a horizontal scroll (drag to look
  around); width from the image's own ratio. `PANO_LOCKED` -> "opens after you unlock".
- `PanoManager`: client's live gig, pick from gallery -> `uploadPhoto(uri, "job_360", 4096)` ->
  `PUT .../pano {media_id}`; view; remove with confirm.
- `LocationBlock`: `hasPano` + `onOpenPano` instead of a raw URL.
- `app/package.json` jest `testTimeout: 15000` (fixes the flaky feed-screen test).

Interview points:
- **Why signed URLs that expire?** The bucket stays private; a leaked link dies in 5 minutes.
  The server checks "client or unlocked freelancer" (BR-06) every time it signs one.
- **Why refetch at 4 minutes?** Refresh before expiry, so an open viewer never shows a dead link.
- **Why a scroll viewer, not a WebGL sphere?** No extra native module (works in Expo Go and the
  store build), small, and good enough to find a gate. A sphere viewer can replace it later
  behind the same screen.
- **Why 4096 px for panoramas but 1600 px for other photos?** A panorama is ~4x wider than tall;
  at 1600 px it would be too blurry to read a door number.
- **Flaky test lesson:** a test that fails only under full-suite load is usually a timeout,
  not a logic bug. Read the error ("Exceeded timeout of 5000 ms") before changing code.
- **Typed routes:** expo-router writes `.expo/types/router.d.ts` when `expo start` runs. A new
  screen fails `tsc` until it has run once.

## 48. F3.3 Chat list and thread (6 Dec 2026)

What changed (app only): `src/lib/chatOutbox.ts` (pending messages, merge, mask detection,
unread badge); the thread shows Sending… / Sent / failed + retry and a masked-contact note;
the list shows avatars, role and bold unread; the Chat tab has an unread badge.

Interview points:
- **Idempotent send:** each message gets ONE `client_msg_id` when typed; every retry reuses it
  and the server's unique key on it makes the second insert a no-op. The old code made a new
  id per attempt, which defeats de-duplication.
- **Optimistic UI without lying:** the bubble appears at once as "Sending…" and turns into the
  server's message only when the server answers; failures stay visible with Retry instead of
  silently vanishing.
- **Why the server masks, not the app:** masking in the app could be bypassed by a modified
  client; the server rewrites the stored text before anyone can read it (fee-bypass control).
- **Merge by client id:** a poll can return the message before the POST does; matching on
  `client_msg_id` shows it once.

## 49. F3.4 Live chat over WebSocket (6 Dec 2026)

What changed (app only; `/v1/ws` existed): `src/realtime/chatSocket.ts` (connection, backoff,
heartbeat, acks), `ChatSocketProvider` (lifecycle with sign-in and AppState, cache updates),
socket-first send with REST fallback, polling only while the socket is down.

Interview points:
- **Why the token in the first frame?** Query strings are logged by proxies and servers; a
  token in a URL leaks. The server waits 10 s for `{"type":"auth"}` and closes with 4401.
- **Exponential backoff with jitter:** after an outage every phone reconnects; without jitter
  they all retry at the same second (thundering herd). Reset to 1 s after a good `ready`.
- **Heartbeat:** mobile networks drop sockets silently (NAT timeouts). Ping every 25 s; no pong
  in 10 s means dead, so reconnect instead of waiting for TCP to notice (minutes).
- **At-least-once + idempotency = effectively once:** the app may send a message twice (socket
  timeout, then REST). The same `client_msg_id` makes the server return the first row.
- **Pushes are hints, the DB is the truth:** on every `ready` the app refetches over REST, so
  frames missed while offline or in the background are never lost.
- **Background:** the OS kills idle sockets; closing on purpose and reconnecting on `active`
  is predictable and saves battery. Offline push (FCM) covers the gap later.
- **Testability:** the socket class takes a WebSocket factory and timer functions, so tests
  drive reconnects and timeouts with a fake clock in milliseconds.

## 50. F3.5 Admin orders, unlocks and webhook log (6 Dec 2026)

What changed (web only; the `/admin/v1/orders|unlocks|webhooks` endpoints existed): Orders page,
Webhook log page, "Unlocks (as a worker)" on the user page, helpers in `pages/payments/logic.ts`.

Interview points:
- **Read-only by design:** viewing money is for any staff member; moving money (refunds) is
  admin-only, two-person and audited (F3.6). Separate pages keep that line obvious.
- **Paid comes only from the signed webhook:** the console shows `created` (amber) until the
  gateway's webhook arrives; the app's "payment done" screen is never trusted.
- **Webhook log as the first debugging tool:** bad signature (possible forgery, ignored),
  amount mismatch, unknown order. `UNIQUE (gateway, event_id)` makes replays harmless.
- **Filters in the URL:** a support agent can send a link to "this user's failed orders".
- **Validate before the server does:** a partial user id would be a 422; the page explains it.
- **Typed by hand where the API is loose:** these endpoints return `dict[str, Any]`, so the
  generated contract has no row type. The hand-written types mirror the SQL columns; a later
  fix is Pydantic response models on the server so `gen:api` covers them.

## 51. F3.6 Refunds with a second admin, and dead letters (6 Dec 2026)

What changed: refund request form on paid orders, Retry on failed refunds, admin-only buttons,
a Dead letters page with Replay; the admin orders query now returns `payment_id` and
`refundable_paise`.

Interview points:
- **Two-person rule (maker-checker):** one admin requests, a different admin approves; the
  server refuses self-approval (`TWO_PERSON_RULE`). Banks use it so one compromised or careless
  account can't move money alone. The UI hides the button, but the server is the guard.
- **No double refund:** the server locks the payment row (`FOR UPDATE`) and counts requested +
  approved + processed refunds before accepting a new one. The console shows the same number.
- **Money as integer paise:** "19.50" is parsed as text into 1950, never `parseFloat * 100`
  (0.07 * 100 = 7.000000000000001 in floating point).
- **Dead-letter queue:** after N failed tries an event is parked instead of blocking the
  outbox. Replay only after fixing the cause; handlers are idempotent, so replay is safe.
  409 means it failed again and stays parked.
- **Payload not shown:** event payloads can hold personal data; staff see handler, error and
  tries. Least privilege for an ops screen.
- **Small backend read change, no contract change:** the endpoint returns dicts, so adding
  columns didn't change `openapi.json` (the reason to move to Pydantic models later).

## 52. F3.7 F3 exit test: split by what is really ready (6 Dec 2026)

No code. Checked the real config (without printing secrets): the local server uses the fake
gateway, and the Razorpay secret and SDK are missing. So the chat half runs now and the money
half waits for keys, instead of faking a "passed" payment.

Interview points:
- **Exit test = end to end on real devices:** unit tests prove the parts; the exit test proves
  the flow (socket reconnect, background, retry) where real networks misbehave.
- **Don't fake the gate:** a payment test on the fake gateway proves nothing about signatures,
  webhook delivery or refunds at the bank. Blocked is an honest status.
- **What the money test really checks:** paid only after the signed webhook; refund needs two
  admins; order goes to `refunded`; the ledger balances; nothing parked in dead letters.
- **Test mode before live:** Razorpay test keys + a tunnel for webhooks give the full flow with
  no real money; live keys come only after this passes.

## 53. F4.1 Finish a gig and "Rate your gig" (6 Dec 2026)

What changed (app only; `/complete`, `/no-show`, `/ratings`, `/ratings/pending` existed):
confirm before done, no-show button from start + 30 min, rate card on the gig page, the
`/rate/[jobId]` screen, inbox `rate_gig` opens it.

Interview points:
- **The server owns the rules, the app explains them:** no-show only after start + 30 min
  (BR-14), ratings only within 72 h, once, other side only (BR-16). The app hides or explains
  buttons, but a direct API call still gets refused.
- **Ask the server who is left to rate** (`/ratings/pending`) instead of re-deriving the 72 h
  window on the phone: the phone's clock can be wrong, the server's can't be skipped.
- **Destructive actions confirm and say the consequence:** no-show counts toward a 7-day apply
  pause; "done" can't be undone and opens ratings.
- **Idempotent UI for refusals:** `ALREADY_RATED` (double tap, second phone) is treated as done,
  not as an error loop.
- **Event-driven prompt:** `GigCompleted` -> outbox -> Notifications puts "How was ...?" in both
  inboxes (deduped per user + event), so Jobs doesn't call Notifications directly.
- **Test hygiene:** a real QueryClient in a test leaves a 5-minute mutation clean-up timer and
  Jest never exits; `gcTime: Infinity` in the test client fixed it.

## 54. F4.2 Report and block (6 Dec 2026)

What changed: blocked people (either direction) are filtered out of the feed, applicant lists
and chat lists on the server; the app gets a Report or block screen and a Blocked people list.

Interview points:
- **Module boundaries:** Jobs and Chat don't query `safety.blocks`. Safety offers
  `hidden_from(user)` and the composition root injects it (the same customer-supplier pattern
  as `blocked_between`). Swapping Safety for a service later changes one function, not SQL in
  three modules.
- **Filter on the server, not the phone:** hiding on the client still leaks the data in the
  API response. `NOT (client_id = ANY(:hidden))` keeps blocked people out of the payload.
- **Both directions:** if B blocks A, A must not see B either; otherwise a harasser just sees
  who blocked them by what is missing on one side only.
- **Silent block, anonymous report:** the blocked person isn't told; the reporter isn't told
  the outcome. Both reduce retaliation and gaming.
- **Idempotent report:** one key per screen visit (and the server's 24 h de-dup) means a retry
  after a network error doesn't file two reports.
- **Contract discipline:** even a docstring is part of `openapi.json`; the contract test caught
  it, fixed with `openapi_export` + `gen:api`.
- **Alerts too:** new-gig and boost alerts (`NotifyNearbyFreelancers`) drop anyone blocked
  either way with the client before the inbox row or push; a test proves it fails without the
  fix (the "test the test" habit).

## 55. F4.3 Police verification (6 Dec 2026)

What changed (app only; `/v1/police-checks` existed): a Police verification screen with status,
expiry and certificate upload; the apply gate sends people there instead of a dead end.

Interview points:
- **Turn a refusal into a path:** "needs police verification" used to say "coming soon"; now
  the same card opens the screen that fixes it.
- **Two sources of truth, different speeds:** the profile badge changes only when a reviewer
  decides (event `PoliceCheckDecided`); the request itself is in Trust. The job page reads the
  open request so it says "being checked" instead of asking for a second upload, and the server
  still refuses a second open request (409).
- **Expiry as calendar days in IST:** "valid until 30 Jun" is an Indian date, so "today" is
  computed in IST; a UTC date would be a day off after 18:30 UTC.
- **Warn before it bites:** 30 days before expiry the screen asks for a new certificate, so a
  worker isn't locked out of tuition gigs on the day it lapses.
- **Sensitive upload:** signed link straight to storage, EXIF stripped by the server, only staff
  open it through an audited view; 2000 px keeps small print readable.
- **Scope honesty:** PDFs need `expo-document-picker` (a new native package), so v1 takes photos.

## 56. F4.4 Privacy: consents, data export, account deletion (6 Dec 2026)

What changed (app only; the `/v1/me/consents`, `/data-export` and `/deletion-request` endpoints
existed): one screen, Profile -> Privacy & your data, for the rights the DPDP Act gives a user.

Interview points:
- **Consent is a record, not a switch:** each row has a purpose, the notice version and the
  granted/withdrawn times. The screen shows the newest record per purpose and no switch for a
  consent that was never asked for.
- **Required vs optional:** terms and privacy can't be withdrawn while using the service; the
  screen points to account deletion, and the server enforces the same rule.
- **Deletion has friction and an undo:** typing DELETE stops accidents; the 7-day window covers
  regret or a stolen phone. Sign-in stays allowed while pending, or nobody could undo.
- **Erasure is a saga:** after 7 days the worker publishes `AccountErasureDue`; each module erases
  its own data and reports a step, so no module deletes another's rows and a retry is safe.
- **Say what is kept:** payment records, safety reports and star ratings stay without the name;
  message text stays only while a report about that person is open. The text on the screen was
  checked against each module's `erase_user`.
- **Trade-off:** the export uses React Native's built-in `Share` (JSON text), so no new native
  package. A real file, needed for very large exports, would take `expo-file-system` + `expo-sharing`.

## 57. F4.5 Polish: offline, honest states, accessibility (6 Dec 2026)

What changed (app only): an offline banner, screens that keep their data when a refresh fails, and
an accessibility pass over the UI kit, so every screen gets it.

Interview points:
- **Offline means "can't reach our server":** Wi-Fi can be on with no internet, and the server can
  be down. So the app judges from real requests: any HTTP answer, even a 500, is "reachable". No
  native package needed.
- **Don't cry wolf:** one lost request starts a check (`/healthz`); the banner shows only if that
  fails too. Several failures share one check, and checks stop while the app is in the background.
- **`isError` doesn't mean "no data":** React Query sets it when a background refresh fails, with
  the old data still there. Checking only `isError` blanked lists and half-filled forms.
  `failedToLoad` keeps data through temporary failures, but a 403/404 replaces it (a blocked
  person's gig must disappear).
- **Never sell what you couldn't load:** the unlock screen used to show "Pay" when the gig failed
  to load; now it shows the error.
- **Contrast is arithmetic, so test it:** WCAG AA asks 4.5:1 for text and 3:1 for icons. White on
  the old teal was 3.7:1. A unit test computes the ratios from the tokens, so a future brand change
  can't quietly break them.
- **48 dp must be real:** Android cuts `hitSlop` off at the parent's edge, so the size is in the
  layout now.
- **No button inside a button:** iOS VoiceOver treats a tappable card as one element, which hid
  Unlock and Withdraw. Only the text part of the card is tappable now.
- **Not by colour alone:** picked stars are filled, others are outlines; unread alerts say "New".
- **Limits of tests:** they prove sizes, roles and ratios, not how large text looks; that needs a phone.

## 58. F4.6 Admin: reports queue and police checks (6 Dec 2026)

What changed: a Police checks page in the console, decided reports and a user filter in the reports
queue, suspend/reinstate on the user page, and an inbox alert when a police check is decided.

Interview points:
- **Opening PII is a mutation, not a query:** React Query re-runs queries on window focus. Each open
  writes a `pii.view` audit row, so a query would log views nobody made. It is a click, and the
  link lives 60 seconds.
- **Two suspensions, one account:** 3 reporters in 24 h hide an account with no end date (BR-20). If
  staff then suspended it for 7 days, the open-ended hide stayed active, so the 7 days never ended.
  Now the staff decision replaces the automatic one, in the same transaction.
- **Dismissing a report is not reinstating a person:** other reports may still be open. So the API
  returns `user_suspended`, and the console says "still hidden" with a link to the user.
- **Who can do what:** reviewers read the reports and decide police checks; only admins act on
  accounts. The server enforces it; hiding the buttons is only politeness.
- **Events keep modules apart:** Trust publishes `PoliceCheckDecided`; Notifications subscribes in
  `composition.py`. Trust doesn't know that an inbox exists.
- **The audit note stays internal:** the reviewer's reason goes in the audit log, not in the alert.
- **Eventual consistency, said out loud:** the account badge changes after the worker delivers the
  event, so the console says so instead of pretending it is instant.
- **Look at the screen too:** all tests were green while the user page said "3920 posted jobs" for
  someone with none. The list was filtered by client, the count wasn't. Fixed, with a test.
- **Tests on a shared database:** the queue returns the oldest 200, and old runs had left 206 open
  reports. The test now filters by its own user instead of hoping to be in the first page.

## 59. F4.7 Admin: no-show disputes, deletion tracker, KPI page (9 Dec 2026)

What changed: admins can void a disputed no-show, staff can follow every DPDP deletion, the KPI
page shows all the queues, and the server now says plainly when the database is behind the code.

Interview points:
- **Void, don't delete:** the strike row stays with who/when/why. History survives, and the
  `UNIQUE(application_id)` guard still stops a redelivered event from adding it back.
- **Penalty vs record:** the job still says "no-show" (what the client reported); only the BR-15
  penalty is withdrawn. If fewer than 2 counted no-shows remain in 30 days, the apply ban ends in
  the same transaction, and an event tells the worker.
- **Module walls:** the no-show list reads only Safety's tables; the console links to the job and
  user instead of a cross-schema join. The KPI query is the one allowed exception (read-only ops).
- **A dashboard should point at work:** each number opens its queue and is coloured against a
  target (KYC < 2 h, zero dead letters, zero stuck deletions). "0 min" for an empty queue reads
  like an alarm, so it says "none waiting".
- **Schema drift is a deploy bug:** code that needs migration N on a database at N-1 fails deep in
  a query. `/readyz` now returns 503 with "run alembic upgrade head", so Cloud Run never routes
  traffic to it. Only "behind" blocks: a database *ahead* is normal in a rolling deploy (migrate
  first, old instances keep serving).
- **Fail fast in tests:** pytest checks the revision once and stops with the fix, instead of three
  unrelated-looking failures.
- **Test pyramid in the console:** pure logic (unit), real pages with only `fetch` faked (UI
  tests check what staff see AND the exact request), backend API tests on a real Postgres
  (integration).
- **Environment variables beat `.env`:** `setdefault` loads `.env` only for keys the window
  hasn't set. A leftover `$env:DATABASE_URL` sent "local" migrations to Supabase; the startup
  line and `/readyz` now make that visible.

## 60. F4.8 Store prep: permissions, privacy labels, listing (9 Dec 2026)

What changed: `app.json` asks only for what the app uses, declares its privacy facts, and
`app/store/STORE_LISTING.md` holds every store answer. The EAS build waits for the Expo account.

Interview points:
- **Libraries add permissions you never asked for:** `expo-image-picker` added `RECORD_AUDIO`,
  `expo-location` added "always" location and motion texts. Unused permissions cost trust and
  can fail review. `npx expo config --type introspect` shows the final list; each plugin's
  `false` switch removes them, and `blockedPermissions` strips the Android one.
- **Purpose strings must be specific:** Apple rejects "Allow $(PRODUCT_NAME) to access your camera".
  Ours name every use (KYC, profile photo, police certificate, 360° photo).
- **Privacy labels come from the code, not memory:** each Play/Apple answer points at a table or
  module. "Shared" in Play's sense excludes service providers acting for us (Razorpay, MSG91, GCS).
- **Privacy manifest:** iOS needs declared reasons for "required reason" APIs that React Native
  uses (UserDefaults, file timestamps, boot time, disk space), and `NSPrivacyTracking: false`.
- **Export compliance:** only standard HTTPS, so `ITSAppUsesNonExemptEncryption: false` skips the
  question on every upload.
- **Icons by the numbers:** App Store icons can't have transparency; Android adaptive icons get
  masked to a circle/squircle, so the logo must sit inside the 66% safe zone (ours: 50%).
- **Config is code, so test it:** `store-config.test.ts` reads PNG headers and `app.json`, so a
  later change that re-adds the microphone or an alpha icon fails CI, not review.
- **Honest blockers:** a privacy policy and an account-deletion web page are legal/product
  decisions; the code can't invent them.

## 61. F5.1 Boost / URGENT in the app (9 Dec 2026)

What changed: the job owner can see and buy the two boosts (URGENT, wider reach) from their
gig page. A new read endpoint tells the app what is possible; buying reuses the unlock money path.

Interview points:
- **The server owns the rules, the app only words them:** BR-18 (URGENT only within 24 h), the
  30-minute minimum runway and "already running" live in `boost_window` on the server. The app
  reads `boost-options` and shows a reason code's text, so a rule change needs no app release
  and the app never offers a button the server would refuse.
- **Reason codes, not messages, cross the API:** `starts_too_late`, `no_price`... are stable
  contract values; the wording (and later Kannada/Hindi) stays in the app (`src/lib/boost.ts`).
- **Idempotency per intent:** one key per tier per screen visit. A double tap or retry after a
  network error returns the same order (the backend also returns the live unpaid order), so
  a client can't be charged twice. A test presses twice and checks both keys match.
- **Payment truth comes only from the webhook:** the app polls `GET /v1/boosts/{id}` for up to
  30 s; then "payment pending" (the boost turns on by itself later), never "failed".
- **Resume after a restart:** `pending_order_id` lets the app show "Finish paying" for an order
  started before the app was closed.
- **Same 404 for "not yours":** the options endpoint can't be used to probe other people's jobs.
- **Honest until keys exist:** checkout throws `CheckoutUnavailable`; the screen says nothing was
  charged. No fake success.

## 62. F5.2 Admin prices page (9 Dec 2026)

What changed: `/admin/prices` in the console shows and changes unlock and boost prices, now or
scheduled, per category or all at once. The backend (B5) already did the work; the page is the UI.

Interview points:
- **Prices are a timeline, never edited in place:** a change ends the current row and adds a new
  one (`valid_from`/`valid_to`, a DB EXCLUDE stops overlaps). Every past order still points at the
  price it was charged, so the ledger and GST stay explainable for any date.
- **One scheduled change at a time:** simpler to reason about than a queue. The page disables
  "Change…" on that row and points to "Cancel…" instead of letting the server say 409.
- **Show the sentence before the button:** "Contact unlock for Tuition becomes ₹39, starting
  now." Money changes are where a confirm-by-reading summary prevents expensive mistakes.
- **Client validation mirrors, the server decides:** ₹1-₹1,000, not in the past, ≤90 days,
  reason 5-300 chars are checked in the form for fast feedback, and again on the server.
- **List every category, priced or not:** categories come from `/v1/meta`; a missing price shows
  "Not priced" instead of the row silently disappearing.
- **Typed contract:** `GET /admin/v1/prices` returned an untyped `list[dict]`; adding a
  `response_model` puts the shape in `openapi.json`, so the generated TS types and the server
  can't drift.
- **Roles in the UI and the API:** support staff see the page read-only; the API refuses
  non-admins anyway (the UI hides, the server enforces).

## 63. F5.3 Daily ops view + cohort export (9 Dec 2026)

What changed: the KPI page shows the money queues; a new Weekly metrics page shows the seed-round
numbers per week and signup cohorts, with CSV downloads for investor updates.

Interview points:
- **Metric definitions are product decisions, written down:** "no-show rate" could be per
  hire, per gig or per worker. We chose counted no-shows ÷ (completed + no-show) by the week
  the gig ended, and show the definitions on the page so investors and staff read it the same.
- **Time zones in SQL:** weeks are built with `date_trunc('week', now() AT TIME ZONE
  'Asia/Kolkata')` and converted back, so "this week" is Monday 00:00 India time, not UTC.
- **Cohort retention:** group people by signup week, then ask "were they active in week k?".
  A week that hasn't ended returns null, not 0: an unfinished week would look like churn.
- **Median, not mean, for response time:** one client answering after 3 days would drag a
  mean; `percentile_cont(0.5)` gives the typical experience.
- **Read-only reporting across schemas** is the one allowed exception to module boundaries:
  it never writes and no rule depends on it. At scale it would move to a read replica or a
  warehouse; the endpoint shape wouldn't change.
- **CSV safety:** values starting with `=`, `+`, `-`, `@` get a leading `'` (CSV formula
  injection); RFC 4180 quoting; a UTF-8 BOM so Excel shows ₹ correctly.
- **Aggregates only, admins only:** the export holds no names or phones (DPDP-friendly), but
  business numbers are confidential, so reviewers can't fetch it (403 at the API).
- **Testing on a shared DB:** plant rows in a past week and assert the *delta* before vs after,
  so other tests' data can't break it.

## 64. F5.4 Kannada and Hindi, part 1 (10 Dec 2026)

What changed: the app has a language setting (English, Kannada, Hindi) on the Profile tab. The
setup is done and the most-seen screens are translated; the rest follow in part 2.

Interview points:
- **No i18n library:** three typed dictionaries and a 10-line lookup. `Strings =
  Record<StringKey, string>` makes the compiler refuse a Kannada or Hindi file that misses a
  key, which catches more than a runtime library's "missing key" warning. Plurals/gender rules
  (where a library like i18next helps) aren't needed by our sentences yet.
- **Keys, not English sentences, as ids:** `feed.emptyTitle` stays stable when the English
  wording is edited, and translators see where a string is used.
- **Placeholders, not string concatenation:** `"{km} ಕಿ.ಮೀ ಒಳಗೆ"`. Word order differs between
  languages (the number comes first in Kannada and Hindi), so gluing pieces breaks.
  A test checks every translation has exactly the same `{placeholders}`.
- **Hooks for screens, a plain function for the rest:** `useT()` re-renders on change;
  `translate()` reads the last language set, for `friendlyMessage()` and screen-reader
  announcements that run outside React.
- **Scripts need room:** Kannada and Devanagari have vowel signs above and below the line;
  `Text` raises line height (1.3x / 1.25x) or they get clipped. Inter has no Indic glyphs, so
  the phone falls back to its system font (Noto) for them.
- **Show each language in its own script** ("ಕನ್ನಡ", not "Kannada"), so someone who can't read
  English can still find it, and give screen readers both names.
- **User content stays as written:** gig titles, chats and names aren't translated; only
  Gigssy's own words change.
- **Machine-quality text is a draft:** a native speaker must review before release. The
  status file says so instead of calling it finished.

## 65. F5.4 part 2: every screen, plus Telugu (10 Dec 2026)

What changed: every remaining screen, component and wording helper reads from `app/src/i18n`,
and Telugu (తెలుగు) is a fourth language. The F5.3 metrics query was also made faster.

Interview points:
- **Adding a language is one file:** `te.ts` is typed `Strings`, so `tsc` lists every missing
  key; register it in `LANGUAGES`/`DICTS` and give it a line height. Nothing else changes.
- **Helpers return keys, screens translate:** `jobStatusInfo()`, `applyGate`, `REPORT_REASONS`
  etc. hold `StringKey`s, not English. Code outside React calls `translate()` when the message is
  built, never at import time, or a constant would freeze the language the app started in.
- **Don't branch on displayed text:** the privacy screen used `message.startsWith("Deletion
  cancelled")` to pick a colour; that breaks the moment the text is translated. Compare against
  the translated key, or better, keep a state flag.
- **Plurals the cheap way:** two keys (`police.expiresIn1` / `police.expiresIn`) instead of a
  plural library; a test caught "1 days" style mistakes.
- **Legal text has a reference language:** the KYC consent is shown translated, but the recorded
  consent version refers to the English text, which is what lawyers reviewed.
- **Header titles need the provider:** `Stack.Screen` titles live in the root layout, which sits
  *outside* `LanguageProvider`; moving the `<Stack>` into a child `AppStack` lets it call `useT()`.
- **SQL: aggregate once, then join:** joining every metric table to every week multiplies rows
  (weeks x events). Grouping each table by week in its own CTE and LEFT JOINing the small results
  took the 52-week query from ~4.7 s (timeout) to under 1 s.

## 66. Audit fixes and a phone layout for the admin console (9-10 Dec 2026)

**Admin console on phones and narrow windows (9 Dec).** The staff shell was a fixed
`230px 1fr` grid, so on a 375 px phone the page got about 80 px. Now `Layout.tsx` uses CSS
classes from `global.css`: under 900 px the sidebar turns into a top bar with a **Menu** button
(`aria-expanded`, closes when you pick a page); wide tables scroll inside their `.card`; the
grid column has `min-width: 0` so a wide table can't stretch it past the window. Test:
`web/src/components/Layout.test.tsx`.

**Audit (10 Dec).** Ran every check, then read auth, SQL, secrets, uploads and the frontends.
Three fixes:

1. **Cohort query timed out because of JIT, not the SQL.** `EXPLAIN (ANALYZE)` showed 4.5 s of
   6.1 s in "JIT: Inlining / Optimization / Emission". Postgres can't size a
   `generate_series` with parameters (it assumes 1000 rows), so the joins were estimated at
   ~1.4 M rows for 13 k real ones. That cost crosses `jit_above_cost`, and Postgres compiles
   machine code for a query that needs 0.2 s. Fix: `SET LOCAL jit = off` at the start of the
   two report reads (`admin/infra/metrics.py`); `LOCAL` means it ends with the transaction, so
   no other query is affected.
2. **API docs only in local/test.** `FastAPI(docs_url=..., redoc_url=..., openapi_url=...)` come
   from `docs_urls(cfg)` in `main.py`. The contract export calls `app.openapi()` directly, so
   it is unaffected. Test: `tests/test_docs_exposure.py`.
3. `ruff format` on `composition.py`.

Left open (listed in DEVELOPMENT_STATUS): react-router v7 upgrade, a `CORS_ORIGINS=*` guard,
`%`/`_` escaping in admin search, `encodeURIComponent` on a few console route ids.

**How the routes were checked:** not by reading every router. `create_app().openapi()` lists
each operation's `security`; every `/admin/...` operation needs the bearer token, and the open
ones are only health checks, `/v1/meta`, the sign-in routes, the webhook and public profiles.
(Walking `app.routes` doesn't work: this FastAPI version nests routers as `_IncludedRouter`.)

**Interview points**
- *Why was a fast query slow?* Bad row estimates make the planner think a query is huge; JIT
  then costs more than the work. Read `EXPLAIN (ANALYZE)` to the end: the JIT timing line is
  at the bottom. Fix the estimate or turn JIT off for that query; many OLTP setups set
  `jit = off` globally.
- *Why `SET LOCAL` and not `SET`?* With a connection pool, a plain `SET` stays on the
  connection and leaks into the next request that borrows it. `SET LOCAL` ends at commit or
  rollback.
- *Why hide OpenAPI in production?* It isn't the security boundary (auth is), but it hands an
  attacker a full map, admin routes included. Defence in depth: publish the contract file to
  the team, not to the internet.
- *Why not `npm audit fix --force`?* It may "fix" by downgrading a major (here Expo 58 -> 52).
  Read each advisory: is the vulnerable code reachable in how we use the package?
- *Responsive admin with no CSS framework:* one breakpoint, `minmax(0, 1fr)` columns and
  `overflow-x: auto` containers handle most of it; test the toggle state, not pixels (jsdom has
  no layout).

## 67. F5.5 Referral codes: a free unlock for both sides (10 Dec 2026)

**What the owner chose:** reward = one free contact unlock each; trigger = the new person's
first finished gig (in either role).

**Backend** (payments module owns it, because the reward is spent at unlock):
- Migration `0014_referral_credits`: `payments.referral_codes` (one per user, 8 characters from
  `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`: no 0/O/1/I to misread), `payments.referrals` (one row per
  referee, `referee <> referrer`, `qualified_at`), `payments.unlock_credits` (`UNIQUE(user_id,
  referee_id)`, `order_id` set when spent, CHECK `(order_id IS NULL) = (used_at IS NULL)`).
- `application/referrals.py`: `Referrals.summary / enter_code / on_gig_completed` and
  `UnlockWithCredit`. Code rules: own code, unknown code, already set, older than 7 days, or a
  finished gig already -> clear 404/409 codes.
- `GigCompleted` -> `payments.referral_reward` subscriber: `qualify` is `UPDATE ... WHERE
  qualified_at IS NULL RETURNING`, then two `INSERT ... ON CONFLICT DO NOTHING`: a redelivered
  event grants nothing (outbox is at-least-once).
- `POST /v1/unlocks/credit`: same checks as a paid unlock, same idempotency key handling, a
  pending gateway order -> `409 PAYMENT_PENDING`, no credit -> `409 NO_UNLOCK_CREDIT`. Takes the
  oldest unused credit `FOR UPDATE SKIP LOCKED`.
- BR-12 cancel saga: `RefundCancelledJob` also calls `give_back_credit` (order -> `refunded`,
  credit unused again). Weekly revenue excludes `gateway='credit'`.
- Cross-module data through ports set in `composition.py`: `identity.joined_at`,
  `jobs.finished_gigs_any_role`.

**App:** Profile -> **Invite friends** (`app/invite.tsx`): your code + Share, free-unlock count,
enter a friend's code (only while allowed). Unlock screen: "Use a free unlock (n)" before paying.
24 new strings in en/kn/hi/te; six new error codes have friendly texts.

**Tests:** `tests/test_referrals.py` (code format, entry rules, reward once, credit unlock has no
payment/ledger rows, cancel returns the credit, pending order blocks), `invite.test.tsx` (5),
3 new unlock-screen tests.

### 67.1 Demo database (rewritten 26 Dec 2026)

`python -m gigssy.seed_demo --reset` empties and refills the **local** DB `gigssy_demo`: 41 invented
people and 60 gigs, with an open and a finished gig in all 21 categories, and something on every
app screen and console page. The content is in `seed_demo_data.py`. Everything goes through the
real API in-process (TestClient); direct SQL only moves rows back in time, so there is a history.
Emails end in `.test`; the password is new on every run, in `backend/.env.demo` (git-ignored).

`python -m gigssy.run_demo` (and `run_demo worker`) starts the normal code on that database with
texts, emails, pushes, payments and ID checks replaced by local stand-ins.

- *Why the API and not plain INSERTs?* The data then obeys every rule (a clash shows a bug), and
  events, chats, alerts and the audit log appear by themselves.
- *Why swap the senders?* An invented phone number may belong to a real person.
- *Why build the database address in code?* A forgotten `DB_TARGET=supabase` can't send demo data
  to the shared database: any host that isn't this PC is refused.

**Interview points**
- *Why a credit as an order, not a flag on the unlock?* One path to "unlocked": the same
  `ContactUnlocked` event, idempotency key, cancel saga and admin Orders page work unchanged;
  the ledger stays honest because no money moved (no ledger lines, excluded from revenue).
- *Why reward on the first finished gig, not on sign-up?* Sign-up rewards invite fake accounts;
  a finished gig needs KYC on both sides and a real counterpart.
- *Exactly-once over at-least-once delivery:* make the handler idempotent with a conditional
  update + unique constraint, instead of trying to deliver once.
- *Why a separate demo DB?* Test data (13 k users) is noise; the demo tool can't reach Supabase
  or the pytest DB because it checks the database name, not just a flag.

### 67.2 Audit after F5.5 (10 Dec 2026)

Checked: a credit order can't be refunded (manual refunds need a captured `payments.payments`
row; the console's Refund button needs `payment_id`); two parallel credit unlocks can't both
win (`orders_one_live_unlock` unique index, the loser rolls back with its credit untouched);
the credit unlock emits the same `ContactUnlocked` payload as a paid one; the "paid, not
unlocked" KPI and the ledger balance check are unaffected (credit orders have an unlock row and
no ledger lines).

Fixed:
- Console Orders page "paid in this list" added free credit unlocks to real money:
  `paidTotalPaise` now skips `gateway === "credit"` (test added).
- `test_db_integration.test_schema_matches_doc_4` failed with `45 == 42` after `0014`: it now
  compares table NAMES (`DOC_4_TABLES` + `ADDED_BY_MIGRATIONS`), so a failure prints "missing:
  [...] / not listed here: [...]". A migration that adds a table adds one line there.
- `test_schema_version.test_the_real_head_is_the_newest_migration` pinned `"0013..."`: it now
  reads the migrations folder (head = highest-numbered file; every file in one chain), so new
  migrations need no edit, and a wrong `down_revision` still fails.

**Interview point:** a guard test should fail with the *reason* ("table X not listed"), not a
magic number; and derive what can be derived (the newest file) while pinning what is a real
decision (which tables exist).

## 68. F5.6 Release: staged rollout, App Store release, OTA fixes (10 Dec 2026)

Everything that can live in code and config is done; the release itself needs the Expo,
Google Play and Apple accounts. The step-by-step commands are in `app/store/RELEASE_RUNBOOK.md`.

**Two ways a change reaches phones**
- *Store build* (native code, permissions, app config, icon, version): `eas build` with the
  `production` profile, then `eas submit`. Submit profiles in `app/eas.json`:
  `beta` = Play internal track (released at once to testers) + TestFlight;
  `production` = Play production track, `releaseStatus: inProgress`, `rollout: 0.1` (10%).
- *OTA update* (JS and images only): `expo-updates` downloads a new JS bundle from Expo's
  server. Each build listens on one channel (`development`, `preview`, `production`, set per
  build profile) and only takes bundles with the same `runtimeVersion` (policy `fingerprint`:
  a hash of everything native). `app.config.ts` sets `checkAutomatically: ON_LOAD` and
  `fallbackToCacheTimeout: 0`: the app never waits for the network on start; a new bundle runs
  on the next cold start.

**The bug found while preparing this:** the `env` block of an `eas.json` build profile is only
used by `eas build`. `eas update` bundles on the PC or in CI, so `EXPO_PUBLIC_API_URL` came from
`app/.env` (`http://localhost:8080`) or, in CI, from the code default (production API even on
the preview channel). A release app refuses a non-https URL on launch (`src/config/env.ts`), so
one bare `eas update` to production would have crashed the app for everyone. Second trap:
`APP_ENV` changes the app name and package id, which are part of the fingerprint (checked:
production `def43253...`, preview `b8783898...`), so an update published without the right
`APP_ENV` matches no build and silently reaches nobody.

Fix: `app/scripts/ota-update.js` (`npm run update:preview` / `npm run update:production`). It
copies the matching build profile's `env` into the process before calling `eas update` (Expo
never overwrites a variable that is already set, so `.env` can't win; checked in `@expo/env`),
refuses http, ws or `supabase.co` URLs, needs a `--message`, and starts production at 10%
(`--rollout-percentage n` or `--full` to change; `--dry-run` to only print). Plain CommonJS so
it runs with just `node` in CI. CI (`mobile.yml`): push to `master` -> OTA to `preview` through
the script; tag `app-v*` -> `eas build --profile production --auto-submit-with-profile beta`,
so a tag only reaches testers. Real users get a version when the owner promotes it in Play
Console (10% -> 25% -> 50% -> 100% while crash/ANR rates stay normal) and releases it in App
Store Connect with Phased Release (Apple's 7-day 1%...100%).

No secrets in the repo: the Play service-account key is uploaded once with `eas credentials`
(stored on EAS, used by CI and the PC); the App Store Connect API key the same way. The only
iOS value left for `eas.json` is the public `ascAppId` once the app exists.

**Tests:** `app/__tests__/release-config.test.ts` (15): submit profiles and the 10% rollout,
no store secret in `eas.json`, channel per profile, fingerprint policy, updates off until a
project id exists and on with the right settings after, `otaPlan()` pins staging/production
URLs over a localhost shell, the 10% default, `--full`, refusals (development channel, no
message, bad percentage, unknown flag, http or Supabase URL), Windows quoting.

**Interview points**
- *Staged rollout vs. OTA rollout:* a store rollout limits who can *install* a new binary and
  can only be halted, never rolled back; an OTA rollout can be raised, lowered, republished
  (`eas update:republish`) or rolled back to the embedded bundle in minutes. So risky JS goes
  OTA at 10%, and the binary changes as rarely as possible.
- *Why `fingerprint` and not `appVersion` as runtime policy?* With `appVersion` you must
  remember to bump the version after every native change; forget once and an OTA with JS that
  calls a missing native module crashes old builds. The fingerprint changes on its own.
- *Why a tag only goes to testers:* CI can't judge a release; a human promotes the exact
  bundle that was tested (a Play version code can't be uploaded twice anyway).
- *Config that differs per environment must be fixed at build time and at OTA time.* Anything
  inlined into the JS bundle (`EXPO_PUBLIC_*`) belongs to whoever runs the bundler, so the
  publish path needs the same guard as the build path.
- *Backward compatibility:* old app versions stay on phones for weeks, so the backend ships
  first and keeps old fields; the app is the last to change.

### 68.1 Audit leftover: admin user and job search escape `%` and `_` (10 Dec 2026)

**Bug:** the console's user search by name built `display_name ILIKE '%' || :q || '%'`.
The value was a bound parameter (no SQL injection), but `%` and `_` inside it still act as
LIKE wildcards: a search for `__` listed every user with a name of 2+ characters, and `a_b`
also found `axb`. Staff saw the wrong people, and a search like `%` became a full table scan.

**Fix:** `gigssy/shared/db.py` `like_contains(term)` escapes `\` first, then `%` and `_`, and
wraps the result in `%...%`; the query is now `ILIKE :pattern ESCAPE '\'`
(`identity/infra/account_extras.py`). The escape character is written out even though `\` is
Postgres's default, so the SQL says what it relies on.

**Tests** (`tests/test_leftovers.py`): `test_like_contains_escapes_wildcards` (no DB) and
`test_staff_user_search_treats_percent_and_underscore_literally` (`Wild_<tag>` finds only
itself, not `WildX<tag>`; `Wild%<tag>` finds nothing; every `__` hit really contains `__`).

**A test failure that wasn't the code:** the first run of these tests failed with
`QueryCanceled: canceling statement due to statement timeout` (3 s). `EXPLAIN ANALYZE` on the
14,022-user local DB: old and new query both ~40 ms, same plan. No lock was held afterwards and
the same tests passed when run alone. Most likely cause: a second pytest run (the owner ran
the same command around then) on the same database; not proven. Run one pytest at a time.

**Same fix in the admin jobs search** (`jobs/infra/postgres.py`, title and area):
`ILIKE :q ESCAPE '\'` with `q = like_contains(...)`, so `CAST(:q AS text) IS NULL` still means
"no search". Test `test_admin_jobs.test_search_treats_percent_and_underscore_literally`
(`Crates_<tag>` vs `CratesX<tag>`, `Crates%<tag>` finds nothing). These were the only two
`LIKE`/`ILIKE` queries in the backend (checked with a search).

**Interview points**
- *Parameter binding stops injection, not wildcards.* LIKE has its own little language
  inside the value; escape it in the value and name the escape character in the SQL.
- *Escape order matters:* the escape character itself first, otherwise the backslashes you
  add for `%` get doubled.
- *A timeout in a test isn't proof of a slow query:* compare the plan and time it on the same
  data before "optimising"; look for a second client on the same database.

### 68.2 Audit leftover: production refuses `CORS_ORIGINS=*` and http origins (10 Dec 2026)

**Risk:** `main.py` adds `CORSMiddleware(allow_origins=cfg.cors_origins, allow_credentials=True)`.
With `*` plus credentials, Starlette answers every request with that request's own origin, so any
web page a signed-in staff member opens could call `/admin/v1` with their credentials. Nothing
stopped someone setting `CORS_ORIGINS=*` on Cloud Run to "make the console work".

**Fix:** `Settings.assert_safe_for_environment()` (`config.py`) now lists
`CORS_ORIGINS (<bad ones>: https origins only)` among the refused dev values outside local/test:
`*` and any origin that isn't `https://` (e.g. the `http://localhost:5173` default) stop the
server at start. Empty stays allowed (Terraform's default): no browser origin at all is safe;
the native app doesn't use CORS. Local and test still accept anything.

**Tests** (`tests/test_b5_adapters.py`): `test_production_refuses_wildcard_or_http_cors_origins`
(https passes, empty passes, `*` and a mixed list with an http origin fail and name the origin,
local still accepts `*`); the existing console/storage guard test now sets an https origin.

**Interview points**
- *CORS isn't authentication:* it only tells browsers which other sites may read responses.
  `*` with credentials is the dangerous mix; the spec forbids it literally, and frameworks
  work around that by echoing the origin, which is the same thing.
- *Fail at start, not at request time:* a misconfigured production server that refuses to boot
  is noticed in the deploy; a permissive one is noticed after an incident.

### 68.3 Audit leftover: the console encodes every id it puts in a URL (10 Dec 2026)

**Risk:** `web/src/api/client.ts` built paths like `/admin/v1/refunds/${refundId}/approve`.
Ids come from the API (UUIDs today), but an id containing `/`, `?`, `#` or `..` would change
which endpoint is called, e.g. turn "approve this refund" into a call on another route. Ten
calls used the raw value (KYC open/decide, police check open/decide, refund approve/reject and
retry, report resolve, suspend, unsuspend, public profile) plus the refunds `status` filter.

**Fix:** `encodeURIComponent()` on every one of them, and on the in-console links that carry a
user id (`NoShowsPage`, `ReportsModerationPage`, `UserDetailPage`). The rest already did it.
Dead-letter ids are numbers, so they stay as they are.

**Test:** `client.test.ts` "ids are encoded in request paths": an id `x/../../refunds?all=1#` sent
through all ten calls never produces `/../` or `#` in the URL, and `status=a&b` becomes `a%26b`.

**Interview point:** *encode at the boundary where text becomes a URL.* Server-side checks
(UUID path parameters, staff auth) still hold, but the client shouldn't rely on every id being
a UUID forever; one helper call per interpolation makes the URL mean exactly what the code says.

### 68.4 Audit leftover: Jest no longer hangs on React Query timers (10 Dec 2026)

**Symptom:** a full `npx jest` ended with "A worker process has failed to exit gracefully";
`--detectOpenHandles` (which runs in-band) found nothing. Running each file alone with a time
limit found three that never exit: `invite`, `job-detail-screen`, `pano` (`invite` passed in
11 s and then hung until killed at 200 s, "Jest did not exit one second after the test run").

**Cause:** the same one guide 53 fixed once: those tests build a real `QueryClient` without
`gcTime: Infinity`, so every finished query or mutation schedules React Query's 5-minute
garbage-collection timer and keeps the process alive.

**Fix:** `gcTime: Infinity` for queries and mutations in those three test clients and in
`polish.test.tsx`. New guard `__tests__/test-hygiene.test.ts` reads every test file and fails
if a `new QueryClient(...)` lacks it, so the next new test can't bring it back.
Result: each file exits on its own (21-24 s), full run 350 passed with no worker warning.

**Interview points**
- *Find a leak by bisecting, not by reading code:* run each file alone with a time limit;
  the one that hangs names the leak. `--detectOpenHandles` misses timers that the library
  creates inside its own scheduler.
- *Fix a repeated mistake with a check, not a reminder:* the first fix was a sentence in the
  guide; the second is a test that reads the test files.

### 68.5 Audit leftover: map links use https (10 Dec 2026)

**Found:** "Open in Maps" on iPhone used `http://maps.apple.com/?ll=lat,lng`, in two places
(`LocationBlock.tsx` on an unlocked gig, `jobs/new.tsx` for the poster's pin). Android already
used `https://maps.google.com`.

**Fix:** one helper `src/lib/maps.ts` `mapsUrl(lat, lng, os)` returns the https link for both
platforms; both screens call it. Tests `__tests__/maps.test.ts`: the two exact links, plus a
guard that walks `src/` and `app/` and fails on any `http://` link to an outside host
(localhost / emulator / LAN addresses allowed for dev). Checked that the guard fails when the
helper is put back to http. App jest **353 passed** (39 suites), tsc + lint clean, Android
export OK. No backend, contract or web change.

**Interview points**
- *Why does http matter for a link the phone opens itself?* The exact location is private
  (BR-06: only after a paid, verified unlock). Over http the coordinates travel in clear text
  until the redirect, readable on shared Wi-Fi. Apple documents only the https form.
- *Why a helper for two lines?* The same rule lived in two screens, and one had already drifted
  from the docs. One function means one place to fix and one place to test.

**Maps API key (owner asked, 10 Dec 2026):** none is needed today. "Open in Maps" is a plain
link handed to the phone's maps app, the app draws no map itself (`react-native-maps` isn't
installed), and area names come from `Location.reverseGeocodeAsync`, which uses the phone's
own geocoder. A Google Maps key only becomes necessary if an in-app map is added on Android.

### 68.6 Audit leftover: admin console on React Router 7 (10 Dec 2026)

**Found:** `react-router-dom` 6.30.6 had a high npm advisory (open redirect through a backslash
or tab in a link, ReDoS in path matching). The audit judged it not exploitable in how the
console navigates, but the only fix was v7, a major upgrade.

**What changed:** `npm uninstall react-router-dom` and `npm install react-router@^7.18.7`.
In v7 everything (`BrowserRouter`, `Routes`, `Link`, `useSearchParams`, `MemoryRouter`, ...)
comes from the one `react-router` package, so 22 files under `web/src` changed only their import
path. The console uses declarative routing (`<BrowserRouter>` + `<Routes>`), React 18.3 and
Node 22, which v7 supports as is: no route, hook or test needed a change.

**Checks:** vitest **117 passed**, `tsc -b` + lint clean, `npm run build` OK, npm audit no longer
lists react-router. Browser (dev server, signed out): public links, `/admin` and a deep link
`/admin/users?q=asha` redirect to `/admin/login`, an unknown path goes to `/`; no console
warnings. Staff pages after sign-in are covered by the tests only.

**Still in npm audit (web):** vite / vitest / esbuild / tinypool. All are dev-server and test
tools that never ship in `dist/`; the fix is vite 8 + vitest 5, a separate major upgrade.

**Interview points**
- *How do you do a major-version upgrade safely?* Read what the new version requires (React
  18+, Node 20+), change one thing (the package), let the type checker list every break, then
  run tests, build, and click through the routes that matter (guards, deep links, catch-all).
- *Why upgrade if the advisory wasn't exploitable here?* "Not exploitable" was a judgement about
  today's code; the next link built from user input could change it. And a high advisory left
  open hides the next real one in audit noise.
- *Why does "critical" in npm audit not always mean urgent?* Severity is about the package, not
  your use of it. A test runner's bug that needs a hostile worker option never reaches users;
  a router bug ships in the bundle. Triage by where the code runs.

### 68.7 The public area label can't carry an address (10 Dec 2026)

**Found (while asking what a missing maps key would mean in production):** a gig's
`area_label` is free text that every nearby worker sees before any unlock, and the server only
checked its length. A poster could type "12, 5th Cross, Indiranagar" or a phone number there and
defeat BR-06 (exact address only after a paid, verified unlock), and the unlock fee with it.

**Fix:**
- Backend: `jobs.domain.models.area_label_too_exact(label)` and error `AreaTooExact`
  (`AREA_TOO_EXACT`, 422). `PostJob` checks it after the urgency rule, before building the
  `Job`. It is not in `Job.__post_init__`, because that also runs when loading old rows and must
  never fail on data already saved.
- Rejected: 6+ digits in a row after removing spaces/dots/dashes (PIN code, phone number),
  "5th Cross" / "8th Main", flat / door / plot / apt / apartment / floor, "House no" / "H.No",
  "#42" / "No. 7", a leading door number ("12, ...", "12A/..."), "12/3". Allowed on purpose:
  Bengaluru area names with numbers ("Koramangala 5th Block", "JP Nagar 7th Phase",
  "HSR Layout Sector 7", "100 Feet Road") and road-named areas ("Old Airport Road").
- App: the same rules in `src/lib/postJob.ts` `areaLabelTooExact`, so the message shows on the
  area field before sending (`v.areaExact`); the server answer has `err.AREA_TOO_EXACT`. Both in
  en / kn / hi / te (kn/hi/te still need the native review before release).
- One list of cases, `contracts/area_label_cases.json` (13 allowed, 13 rejected), read by
  `backend/tests/test_area_label.py` and `app/__tests__/post-job.test.ts`, so the two rule sets
  can't drift apart. API test `test_jobs.test_area_label_that_looks_like_an_address_is_rejected`.
- No migration, no contract change (the error code is in the problem+json body, not the schema).
  Gigs already posted are left as they are.

**Limits:** a pattern check catches the usual ways, not every way ("twelve fifth cross" gets
through). The report flow and admin moderation stay the backstop; a fixed list of Bengaluru areas
would close it fully and is the option if abuse shows up in the pilot.

**Interview points**
- *Why validate on the server when the app already checks?* The app check is for a good
  message; the server is the gate. Anyone can call the API without the app.
- *Why not put the rule in the aggregate's constructor?* The constructor also rebuilds rows
  from the database. A new rule there would make old gigs fail to load; a create-time rule in the
  use case applies only to new data.
- *How do you keep the same rule in Python and TypeScript in step?* One shared file of example
  inputs that both test suites run. The code is duplicated; the behaviour is pinned once.
- *Why allow numbers at all?* Real Bengaluru area names have them (blocks, phases, sectors). A
  rule that blocks "Koramangala 5th Block" would push posters to type something vaguer or give up.

## 69. F2.6 finished: push on Android phones (10 Dec 2026)

Guide 42 left push blocked. Everything that can live in code is now done; real delivery
still needs a Firebase project and an EAS build (the owner's accounts).

**Backend**
- `DELETE /v1/me/devices` (body `{push_token}`, 204): the app calls it just before sign-out.
  `SqlDevices.unregister` deletes only `WHERE push_token = :t AND user_id = :u`, so nobody can
  remove someone else's phone, and the answer is 204 either way (nothing to learn).
  Before this, a signed-out phone kept getting the old account's alerts until someone else
  signed in on it. Test `test_leftovers.test_sign_out_removes_only_your_own_device_token`.
- Contract re-exported; `schema.d.ts` regenerated in `app/` and `web/`.

**App**
- `expo-notifications` ~58.1.11 (`npx expo install`), plugin in `app.json` with the brand
  colour and `defaultChannel: "default"`.
- `src/lib/push.ts`: `createPush(deps)` holds the rules, with expo-notifications and the API
  injected (unit-tested with fakes); `push` is the real instance.
  - Android only: the server sends with FCM HTTP v1 and the raw device token. An iPhone's
    token is an APNs token, which FCM's `token` field refuses, so iOS shows "coming soon"
    until the server gets an APNs sender (or the Firebase iOS SDK).
  - Not in Expo Go (it can't receive remote push on Android since SDK 53): it says so.
  - Asks for permission only when the person taps "Turn on phone notifications"
    (Notification settings), never on first launch. Refused for good -> "Open phone settings".
  - Every signed-in start registers quietly if already allowed (tokens rotate); a token
    listener re-sends a rotated token; sign-out unregisters first (best effort: offline
    sign-out still works).
  - A build without Firebase fails the token call with a "FirebaseApp" error -> the screen
    says "no Firebase setup yet" instead of a stack trace.
- `usePushRegistration` in `app/_layout.tsx`: also shows the banner while the app is open
  (Android only shows it with sound allowed) and opens the **inbox** on a tap. The server's
  push has only a title and text; the inbox item knows where to go (`inboxTarget`).
- `app.config.ts`: `android.googleServicesFile` only when `app/google-services.json` exists
  or EAS sets `GOOGLE_SERVICES_JSON` (a file variable). The file holds an API key, so it is
  in `.gitignore` (with `GoogleService-Info.plist`).
- Notification settings: the old "not switched on yet" text is now a live card. 11 new
  strings in en/kn/hi/te (the kn/hi/te text is a draft for the native-speaker review).

**Tests:** `__tests__/push.test.ts` (15: where push can work, no prompt at start, ask once,
blocked, no Firebase, network failure, token rotation, sign-out once and never failing, texts),
settings screen (3 new), `release-config.test.ts` (3: plugin, file not in git, EAS variable).

**Owner steps (blocked: Firebase + EAS):**
1. Firebase console: create a project, add an Android app with package `com.gigssy.app` (and
   `com.gigssy.app.staging` / `.dev` for the test builds), download `google-services.json`.
2. Upload it to EAS (from `app/`): `eas env:create --name GOOGLE_SERVICES_JSON --type file
   --value ./google-services.json --environment production --environment preview
   --environment development --visibility secret`, then delete the local copy or keep it in
   `app/` (git ignores it).
3. Backend: a service account with "Firebase Cloud Messaging API Admin" for Cloud Run,
   `PUSH_PROVIDER=fcm`, `FCM_PROJECT_ID=<project id>` (adapter written in B5).
4. Build a dev or preview build (`eas build --profile development --platform android`), open
   Profile -> Notification settings -> Turn on, then post a gig nearby from another account.

**Not done:** a white notification icon (Android tints the app icon; a proper monochrome
`notification-icon.png` is a design task), iPhone push (server APNs sender).

**Interview points**
- *Why ask in context, not at launch?* Android 13+ and iOS show the system prompt once or
  twice; a "no" at first launch is nearly permanent. Asking after the person chose to get
  alerts gets far more yeses, and "blocked" sends them to the one place that can fix it.
- *Why unregister before signing out (and only your own token)?* Shared phones are common;
  the old account's job alerts must stop at sign-out, but one user must never be able to
  remove another's device, so the delete is scoped to the caller and always answers 204.
- *Why inject the platform API?* The rules (when to ask, what to send, what to say) are the
  risky part and run in plain Jest; the native calls are thin and checked on a real phone.
- *Push is a doorbell:* the payload carries no personal data and the tap opens the inbox,
  the durable record that also works when push is off or dropped.

## 70. UI redesign, part 1: role-aware tabs, feed header, job ticket (10 Dec 2026)

Source: the owner's design canvas "Gigssy UI/UX audit and redesign" (claude.ai artifact,
page "Phone app", 19 phone screens + an audit note). The colours and fonts in it are already
`src/theme/tokens.ts`, so the work is layout. It is split into parts (U1 ... U6, listed in
`docs/DEVELOPMENT_STATUS.md`); this is U1, the core flow every user sees first.

**What changed**
- **Tabs change with the side the user is on** (`app/(tabs)/_layout.tsx`). Worker: Jobs,
  Applications, Chat, Profile. Client: My gigs, Post a gig, Chat, Profile. Before, five tabs
  for everyone, and "Post" meant "My Posts" for a worker. Hidden tabs use `href: null`, so a
  link (a notification, `jobs/posted` "Back") still opens them.
- **"Post a gig" tab** (`app/(tabs)/post-gig.tsx` + a `tabPress` listener): pressing it pushes
  `/jobs/new` on the stack (the form keeps its back button and header) instead of turning the
  form into a tab. The file itself only redirects, for a deep link. Amber icon box, as drawn.
- **Role switch at the top of both home tabs** (`src/components/RoleSwitch.tsx`): "Find work /
  Need help" as a two-option radio group; switching saves the mode and `replace`s to that
  side's home tab (`HOME_TAB`). The Profile card still works (no feature removed).
- **Feed header** (`app/(tabs)/feed.tsx`): the stack header is gone (`headerShown: false`);
  the screen draws a location button ("Gigs within / 10 km of you", opens a bottom sheet with
  the four distances), the alerts bell, the role switch, then ONE category row. The second chip
  row (distances) took ~60 px before the first gig. Then "Starting soon near you" with "N open"
  ("N+ open" while more pages wait). A client who lands on the feed is redirected to My gigs.
- **Alerts bell** (`src/components/AlertsButton.tsx`): opens the inbox, coral dot when
  `GET /v1/inbox` has unread items (`unreadAlerts`). Before, the inbox was only in Profile.
- **Job ticket** (`src/components/JobTicketCard.tsx`): pay is the biggest text (`moneyLarge`,
  22 px mono), spots left has a meter (filled share, amber), urgency + category badges at the
  top with the distance on the right, area and time with icons, poster row last.
  `JobTicketItem` gets `distanceKm` (area and distance were one joined string before).
- Tokens: `type.moneyLarge`, `colors.scrim` (sheet backdrop). Icons: Bell, ChevronDown, Clock,
  Plus. Strings: 14 new keys in en/kn/hi/te (kn/hi/te drafts), `ticket.km` removed.

**Not drawn the same, on purpose (no dummy data):** the design shows an area name
("Indiranagar") and a search box. The app has no reverse geocoding (no maps key) and the feed
API has no text search, so the button says "10 km of you" and there is no search box. Both
are easy to add once the API has them.

**Interview points**
- *Why role-aware tabs instead of one bar?* A tab that means different things per role
  ("Post" = My Posts for a worker) breaks the user's map of the app. Four tabs per role, each
  with one meaning, and a one-tap switch, matches "one account, two jobs".
- *Why push the post form instead of making it a tab?* A form needs a back button, a header
  and to be dismissed after posting; a tab can't be "finished". The tab is a shortcut to a
  stack screen.
- *Why a bottom sheet for distance?* It's a rare setting; a permanent chip row costs screen
  height on every visit. The current value stays visible in the button, so nothing is hidden.
- *Why not draw the area name / search from the design?* Showing UI the backend can't fill is
  a dummy feature; it waits for the API.

## 71. Visual system v2, step V1: colours and the UI kit (11 Dec 2026)

Source: board "Visual system v2" on the design canvas ("Navy chrome, amber action,
colour-coded work"). Applied in layers so each step is small and testable: V1 colours + UI
kit (this), V2 floating tab dock, V3 category icons, V4 remaining screen details.

**What changed**
- `src/theme/tokens.ts`: page `paper` `#FAF7F2` (warm beige) -> `#F3F4F8` (cool grey); muted
  text, borders and the soft tints moved to the cool palette; new `navy` (#0E1630),
  `surfaceMuted`, `coralBorder`, `onDarkMuted`; `coralInk` -> `#B4123A`. New `shadows.card`
  / `shadows.accent` (iOS shadow props + Android `elevation`) and radii `button` 16, `card` 20.
- `Card`: white, radius 20, soft shadow, no border.
- `Button`: `accent` = amber + navy bold text + amber glow (the one action per screen that
  moves a gig forward; it was already used only for those: Post, Accept, Unlock, Send rating);
  `primary` = dark navy; `secondary` = white with a grey outline; `danger` = white with a coral
  outline. Radius 16, 52 px tall (accent 54).
- `Badge`: rounded pill with a 6 px dot in the text colour, so state never relies on colour
  alone (the word is always there).
- Small follow-ups: chip text on the selected (navy) chip uses `onDark`; ticket meter and role
  switch track use `surfaceMuted`; the ticket takes the card radius from `Card`.

**Why grey and not pure white for the page:** white cards need something to stand on; on a
white page they only separate by border or shadow, which cheap phone screens wash out. The
page colour is one token if the owner wants pure white later.

**Tests:** `__tests__/visual-system.test.tsx` (18): every text/background pair the app uses
is >= 4.5:1 (WCAG AA) and the test names the pair that fails; accent is amber with navy text;
default is navy; a pill has its dot and keeps its word.

**Interview points**
- *Why change tokens and the kit, not screens?* Screens never hard-code colours (only
  `tokens.ts` has hex values), so a re-skin is a handful of files and every screen follows.
  That is the payoff of a design-token layer.
- *Why a contrast test?* A designer's palette can look fine and still fail AA (the old web
  teal was 3.7:1). The test makes accessibility a build failure, not a review comment.
- *Why one amber button per screen?* The eye goes to the warmest, brightest thing; if two
  buttons are amber, neither is the obvious next step.
- *Shadows on Android:* RN's `shadow*` props are iOS-only; Android needs `elevation`. Both
  live in one token so a card looks the same on both.

## 72. Visual system v2, step V2: floating navy tab dock (11 Dec 2026)

**What changed**
- New `src/components/FloatingDock.tsx`, passed as `tabBar` to `<Tabs>` in
  `app/(tabs)/_layout.tsx`. A navy (`colors.navy`) rounded bar (radius 26, deep shadow) inset
  12 px from the edges over the page colour, so it reads as floating. Active tab: amber fill,
  navy bold label and icon. Inactive: `onDarkMuted` (9.8:1 on navy). Badges: amber pill with a
  navy ring, number in navy. 56 px tall items, label capped at 1.3x font scale so a big system
  font doesn't break the bar.
- The layout drops the stock tab-bar colours and the coral badge style (the dock draws both).
  New token `dockPressed`.

**How a custom tab bar works here (expo-router 58):** the navigator hands the bar
`{ state, descriptors, emitter, navigateToTab, insets }`. The dock copies the stock bar's
contract: `emitter.emit({ type: "tabPress", canPreventDefault: true })` first, and only if
nothing called `preventDefault()` and the tab isn't already active, `navigateToTab(key)`.
That keeps the "Post a gig" listener (guide 70) working: it cancels the press and pushes
`/jobs/new`. `href: null` becomes `options.hidden`, which the dock skips. The prop type comes
from the public `expo-router/js-tabs` entry, not an internal `build/` path (the package's
`exports` map would refuse that in some tools).

**Tests:** `__tests__/floating-dock.test.tsx` (6): only visible tabs, active state and icon
colours, badge text + screen-reader label ("Chat, 3"), press -> tabPress -> navigate,
cancelled press doesn't navigate, pressing the active tab doesn't re-navigate.

**Interview points**
- *Why a custom tab bar instead of styling the stock one?* The floating shape (inset,
  rounded, pill-filled active item) isn't reachable with `tabBarStyle` alone; a custom bar is
  ~100 lines and fully testable with fake navigator props.
- *Why keep the event contract?* Other code relies on `tabPress` (cancel-to-push, scroll to
  top on re-press in future). A custom bar that only calls `navigate` would silently break it.
- *Accessibility:* each item is `role="tab"` with `selected`, the badge count is in the label,
  and the bar is a `tablist`, so TalkBack reads "Chat, 3, tab, selected".

## 73. Visual system v2, step V3: colour-coded categories (11 Dec 2026)

**What changed**
- `src/theme/tokens.ts`: `categoryColors`, keyed by the seven `kernel.categories` codes
  (`backend/sql/gigssy_schema.sql`): event_staff violet, delivery orange, tuition blue,
  dog_walking green, driving sky, senior_tech pink, other grey. Each is a soft tile colour plus
  a dark icon colour; every pair is 7:1 or more.
- New `src/components/CategoryIcon.tsx`: a rounded tile with the category's Lucide icon (Mic,
  Truck, Book, PawPrint, Car, Monitor, LayoutGrid), sizes sm 24 / md 32 / lg 52.
  `categoryStyle(code)` falls back to Other for a code the app doesn't know yet, so a category
  added on the server later still renders.
- `Chip` takes an optional `icon`. Used on the feed's category chips, at the start of the job
  ticket (tile + category name, then the urgency pill) and in the job detail badges row.
- 7 icon imports added to `src/ui/icons.ts` (per-file imports, so the bundle doesn't pull all
  of Lucide).

**Accessibility:** the tile is decorative (`importantForAccessibility="no-hide-descendants"`):
the category name is always written next to it, so a colour-blind user or a screen reader
loses nothing.

**Tests:** in `visual-system.test.tsx`: the colour map has exactly the server's seven codes;
each icon/tile pair is >= 4.5:1; an unknown code draws as Other; the tile is hidden from screen
readers (React Native Testing Library leaves hidden elements out of queries by default, so
the tests ask with `includeHiddenElements: true`, and the plain query returning nothing proves
the hiding). Feed test: tiles on the chips and the ticket.

**Interview points**
- *Why colour-code categories?* Workers scan a feed in seconds; a colour + shape per category
  is recognised before the text is read (pre-attentive processing).
- *Why never colour alone?* About 1 in 12 men has a colour-vision deficiency; the name stays.
- *Why a fallback instead of a crash for unknown codes?* The server owns the category list;
  an old app version must keep working when ops adds a category (forward compatibility).

## 74. Visual system v2, step V4: inputs, headers, the last bordered boxes (11 Dec 2026)

Last layer of the v2 re-skin (V1 colours + kit, V2 dock, V3 category icons, V4 this).

**What changed**
- `src/ui/TextField.tsx`: 52 px tall, radius 14, `borderStrong` 1.5 px outline at rest, 2 px
  teal while focused, 2 px `coralInk` with the message under it on error. Padding shrinks by
  0.5 px when the edge thickens so the text doesn't jump. The show/hide-password slot grew
  with the field.
- `app/_layout.tsx`: stack header titles in Space Grotesk 19 (the display font), on the grey
  page with no divider.
- Bordered boxes -> white shadow cards: Profile link rows (`(tabs)/profile.tsx`), the photo box
  in `edit-profile.tsx`, the sign-in card in `(auth)/login.tsx` (it already had a shadow), the
  other person's bubbles in `chat/[conversationId].tsx`. System messages use `surfaceMuted`.
  A failed chat message keeps a coral outline: an outline there is a state, not decoration.
- `app/inbox.tsx`: **regression fix.** Unread alerts were marked by a teal card *border*; V1
  removed card borders, so only the "New" pill was left. Unread cards now get a `tealSoft`
  fill, plus the pill (two signals, not colour alone).

**Lesson:** a global restyle can remove a signal a screen relied on (a border that meant
"unread"). Before changing a shared component, grep for screens that override the property
you change (`borderColor` on a `Card` here) and give each a new signal.

**Tests:** `__tests__/inbox-screen.test.tsx` (new, 2: unread fill + pill, and the seen alerts
are reported to `/v1/inbox/read`); `visual-system.test.tsx` +2 (field outline at rest,
focused, blurred, and on error).

**Interview points**
- *Why a thicker border on focus instead of only a colour change?* Colour alone fails for
  colour-blind users; the 2 px edge is visible in grey too.
- *Why keep the outline on a failed chat message?* In a borderless system, an outline becomes
  meaningful again; reserving it for states keeps it noticeable.

## 75. UI redesign U2: the client's "My gigs" home (11 Dec 2026)

Design board "Phone · My gigs (client)". Goal: when a client opens the app, the first thing
they see is what needs them (applicants waiting), not a flat list.

**Backend (additive API change)**
- `GET /v1/me/jobs` (`modules/jobs/api/router.py` `MyJobOut`, `infra/postgres.py` `my_jobs`)
  now also returns `area_label`, `pending` (applications with status `pending`) and `unlocked`
  (applications with `unlocked_at` set), each via a correlated `count(*)` subquery per job.
  New fields have defaults, so an older app ignores them and an older server just reads as 0.
  The list is capped at 50 rows and index `applications_by_job (job_id, status)` answers the
  `status = 'pending'` count straight from the index, so the subqueries stay cheap.
- `interested` (= `applications_count`, everyone who ever applied) is NOT "to review":
  accepted / declined / withdrawn applications are in it. Hence a separate `pending`.
- Tests: `test_jobs.py` new `test_my_jobs_counts_what_still_needs_a_decision` (3 apply, 1
  accepted -> pending 2; marking one unlocked -> unlocked 1) and two asserts in the
  accept/decline test (pending 0 after deciding; `area_label` present, no `address`).
- `python -m gigssy.openapi_export`, then `npm run gen:api` in `app/` and `web/`.

**App (`app/(tabs)/post.tsx`)**
- `needsDecision(jobs)` in `src/lib/postJob.ts` (pure, unit-tested): open gigs with
  `pending > 0`, most waiting first, ties -> starts soonest. The top one gets an amber-soft
  card "3 people want "Stage crew"" with the screen's one amber button, "Review applicants"
  (opens the gig page, where the owner sees the applicants). "+ n more gigs have people
  waiting" when there are others.
- Gig cards: status pill, "time · area", then three numbers (filled x/y, to review in amber
  when > 0, unlocked); the old sentence stays as the accessibility label. An open gig nobody
  has applied to shows "No applicants yet" + "Boost this gig" (secondary) -> `/boost/{id}`.
- "Post a new gig" left the top of the screen (posting is the amber dock tab since U1) and is
  now the empty state's action for a client with no gigs. Nothing removed: same route, two
  ways in.
- Not drawn from the design: the applicant avatars (the list has no names; fetching every
  gig's applicants for initials isn't worth N extra requests). 13 new strings in en/kn/hi/te.

**Tests:** app `my-posts-screen.test.tsx` (decision card order + plural + "more", no card when
nobody waits or the gig is filled, boost on a gig without applicants, gig count, the post
button in the empty state), `post-job.test.ts` (+2 for `needsDecision`, incl. an older server
without `pending`).

**Interview points**
- *Why add fields to the API instead of computing in the app?* The app would need every
  gig's applicant list (N+1 requests on a phone network). The database counts in one query.
- *Why additive and defaulted?* Mobile apps can't be force-updated; old builds must keep
  working against the new server and the new build against an old one.
- *"Interested" vs "pending":* naming a count after what the user must do (review) avoids a
  card that nags about people already accepted.
- *Prioritisation rule:* most waiting first (more people blocked), ties by start time (the
  sooner gig is more urgent): a small, explainable rule tested in isolation.

## 76. UI redesign U3: job detail with a sticky action, and the unlock screen (11 Dec 2026)

Design boards "Phone · Job detail" and "Phone · Unlock". App only; no API change.

**Job page (`app/jobs/[id].tsx`)**
- Pay in `moneyLarge` (the biggest number, same as the feed ticket), then three fact tiles
  (When + "until", Where = area label, Spots "1 of 2 left" + "3 applied"). The old sentence
  is kept as the tiles' accessibility label, so screen readers hear one clear line.
- `HowItWorks`: four numbered steps, shown to a worker only before applying. Step 3 names
  the real unlock price (`unlockPriceFor(meta.categories, category)`); without a price it
  says the same thing without a number. No invented figure.
- Sticky bottom bar outside the `ScrollView`, padded by `useSafeAreaInsets().bottom`. It
  holds the one main action for the worker's state: "I'm interested" (with the lock note
  "exact address stays hidden...") before applying; "Unlock contact" once accepted; none on
  your own gig, when a block card explains why you can't apply, or while pending (the
  status card's Withdraw is a secondary action and stays in the page).
  The apply note field stays in the page; the bar's button sends it.
- Design's "Report or block" in the top bar: not moved; it stays in the "Posted by" card.

**Unlock (`app/unlock/[applicationId].tsx`)**
- Leads with "<client> accepted you" (teal check) and "title · time. Unlock to see where to
  go...", then a card: what you get (address, chat, entrance photo) with icons, the refund
  promise in its own teal strip, and "One-time fee ₹29" on a ruled row above the pay button.
  Payment logic (order key, polling, free unlock) is untouched.
- Fix found while testing: `formatUtcToIst(undefined)` throws, so the subtitle shows the
  time only when `starts_at` is present. A payment screen must never crash on a missing field.

**Tests:** `job-detail-screen.test.tsx` (fact tiles + label, steps with ₹29, one "I'm
interested" in the bar with the address note, unlock button once accepted, no steps after
applying; added the safe-area mock the bar needs), `unlock-screen.test.tsx` (accepted
header, refund line, fee row). App jest 437 passed.

**Interview points**
- *Why a sticky CTA?* On long pages the main action scrolls off; a fixed bar in the thumb
  zone keeps one obvious next step. One state -> one primary button.
- *Why show the fee before applying?* Price transparency: a surprise charge after being
  accepted feels like a bait-and-switch and hurts trust in a two-sided marketplace.
- *Safe-area insets:* the bar must clear the gesture bar / home indicator on every phone;
  hard-coded padding breaks on some devices.
- *Defensive rendering:* UI code should survive missing optional data instead of throwing.

## 77. UI redesign U4: code-first sign-in, onboarding, post a gig in steps (11 Dec 2026)

Design boards "Sign in", "OTP", "Onboarding" and "Post a gig". App only; no API change.

**Sign-in (`app/(auth)/login.tsx`)**
- Opens in `mode = "otp"`: "Mobile number" with a fixed "+91" (new `prefix` prop on
  `TextField`) and an amber "Send OTP". It validates with `toIndianE164`, calls
  `requestOtp`, then pushes `/(auth)/otp-login` with `{ phone, last4 }`. Errors stay on the
  sign-in screen. "Use password or email instead" switches to the old form (same fields,
  Forgot password, same tests), and "Sign in with OTP" switches back. Nothing removed.
- Why code first: most pilot users sign up with a phone and never set a password.

**Code step (`app/(auth)/otp-login.tsx`, new `src/components/CodeBoxes.tsx`)**
- Six boxes drawn over ONE invisible `TextInput` (`autoComplete="sms-otp"`,
  `textContentType="oneTimeCode"`), so paste, the keyboard's SMS suggestion and screen
  readers (one field labelled "6-digit code") all work. It strips non-digits and verifies
  automatically on the sixth digit; Verify also sits in a bottom bar.
- "Send a new code in 0:30" (`RESEND_AFTER_S`) is a client-side courtesy; the real abuse
  limit is the server's per-phone / per-IP cap (`OTP_LIMIT_PER_PHONE`), whose refusal is shown
  as is. "Valid for 5 minutes" matches `OTP_TTL` in identity use_cases.
- With params it starts at the code and "Change number" goes back; opened directly
  (old links) it asks for the number first.

**Onboarding (`app/onboarding.tsx`)**: the three intents are radio cards with a one-line
meaning (amber when chosen), a language row (`LANGUAGES`, `setLang`, saved like the
profile's switch), Continue in a bottom bar. The design's "Step 2 of 3" was left out: no real
third step follows, and a counter that lies is worse than none.

**Post a gig (`app/jobs/new.tsx`, helpers in `src/lib/postJob.ts`)**
- Steps: 1 what (category, title, description, pay + unit + note, people), 2 when and where
  (day, time, hours, map pin, area, address), 3 check and post (summary cards with Edit).
- `stepErrors(errors, step)` filters the one `validatePostJob` result to a step's fields,
  so the steps and the final check can never disagree. Publishing validates everything
  again and jumps to `firstStepWithError` (e.g. the start time passed while reviewing).
- `stepSlots` drives the − / + stepper (1..`MAX_SLOTS`). Android hardware back moves to the
  previous step (`BackHandler`) instead of losing the form. Same idempotency key logic.

**Tests:** `login-screen` (+4 code-first; password tests now open the password form
first), new `otp-login-screen` (6 boxes, auto-verify with pasted junk, wrong code clears,
resend after the timer with fake timers, change number, direct open), `onboarding-screen`
(radio cards, languages), new `post-gig-screen` (step 1 only checks its fields, stepper,
full walk to review + publish, Back keeps values, Edit returns), `post-job` (+3 helpers).
App jest 455 passed.

**Interview points**
- *One hidden input vs six inputs:* six inputs break paste, OS SMS autofill and screen
  readers; one input drawn as boxes keeps all three.
- *Client timer vs server limit:* the timer is UX; security lives on the server.
- *Multi-step forms:* fewer fields per screen lowers drop-off; validate per step but keep one
  source of truth for the rules.
- *Honest UI:* no fake progress ("Step 2 of 3") when there's no step 3.

## 78. UI redesign U5: applicants, rating, applications, chat, profile, inbox (11 Dec 2026)

Design boards "Applicants", "Rate", "Applications", "Chats", "Chat thread", "Profile" and
"Notifications". App only; no API change.

- **`ApplicantCard`**: the status pill shows only once decided (a waiting card's buttons say
  it). The note sits in a grey bubble. Decline (secondary) | Accept (amber), equal width,
  Accept on the thumb side; Accept still hides when the gig is full.
- **Rate (`app/rate/[jobId].tsx`)**: 64 px avatar, "Rate <name>", lucide `Star` icons
  (filled vs outline, so not colour alone), label under; still one card per person, because a
  client may rate several workers.
- **Applications**: chips with counts ("Active · 2"), title + status pill on one row,
  "area · start", "Applied <when>". An accepted application's hint + "Unlock contact" sit in
  an amber box: the one thing to do next.
- **Chats list**: one tight row per chat; `shortWhen` gives "3:02 pm" today, "Yesterday", else
  "3 Dec" (IST); unread as an amber count (screen readers get it in the row label); a footer
  explains when chats open and that numbers stay hidden.
- **Chat thread**: header card (avatar, name, role, "Gig" button to the job page); Report or
  block kept as a link; a round amber send button with an accessible "Send" label; bubbles
  with a small tail corner.
- **Profile**: KYC pill under the name, three stats (gigs done, rating or "–", ratings), and
  icon rows in a new order (verification first) with subtitles from real data (KYC state,
  skills). Every old link stays.
- **Inbox**: `SectionList` grouped by `inboxSections` (IST "Today" / "Earlier"), an icon and
  tint per `inboxKind` mapped from the alert types the server really sends, settings at the
  bottom.

**Left out, on purpose (no dummy data):** pay on application rows and the gig title in chat
rows (not in those API responses), applicant distance, the no-shows count (not exposed), and
"Mark all read" (opening the inbox already marks what's on screen as read).

**Tests:** `notifications` (+3: IST day split at midnight, alert kinds, short times),
`applicants` (no pill while waiting, note bubble, Decline before Accept), `applications-screen`
(counts, one unlock box), `inbox-screen` (Today/Earlier); updated `chat` (header, Send by
role, avatar mock), `finish-gig`, `i18n`. App jest 461 passed.

**Interview points**
- *Status vs action:* show a status pill only when there's no action; buttons already say
  "this needs you".
- *Time zones:* group by the user's calendar day (IST), not UTC; 00:15 IST is "today" even
  though it's the previous UTC day. Tested at the boundary.
- *Design vs data:* when a design shows a field the API doesn't return, leave it out or add it
  to the API deliberately; never fake it in the client.
- *Accessible icon buttons:* an icon-only send button needs `accessibilityLabel`.

## 79. UI redesign U6: ID check, police check, report, privacy (11 Dec 2026)

Design boards "Verify your ID", "Police verification", "Report" and "Privacy and your
data". App only; no API change. Last part of the redesign.

- **`src/components/PhotoTile.tsx` (new)**: one photo slot for KYC and police. Empty: a dashed
  box ("Take photo: <label>" button) plus "From gallery" (left out for the selfie, which must
  be live). Filled: preview, "Added", Retake. The caller still does `pickPhoto`, so
  permissions, EXIF stripping and upload stay where they were. `previewLabel` lets a screen
  keep its own screen-reader name (police: "Your certificate photo").
- **KYC (`app/(auth)/kyc.tsx`)**: shield hero; ID / selfie / proof icons per slot; the privacy
  promise moved next to the consent checkbox in a teal strip (where the decision is made);
  approved / in-review shown as a `StatusHero` with a big icon; Submit and the "still
  missing" hint in a bottom bar. Upload order, consent-first rule and ID types unchanged.
- **Police check**: status icon + pill, "How to take the photo" as three icon tips (same
  advice as before, split up), the photo tile, and the review time ("usually within 2
  working days", matching the existing gate copy).
- **Report**: a coral "In danger right now? Call 112." strip first that dials 112
  (`Linking.openURL("tel:112")`, the user still presses call); "they won't know who reported
  them" under it; reasons as a radio list (one choice, big rows) instead of chips. Block flow
  unchanged.
- **Privacy**: Download my data -> What you agreed to -> Delete my account, each with an icon
  header; delete uses the coral danger button (still needs the typed word).

**Tests:** new `photo-tile.test.tsx` (empty / selfie / filled), `safety` (112 dials, reasons
are radios), `police-check` (tips; preview label kept), `privacy` (card order). App jest 466.

**Interview points**
- *Shared component, caller owns side effects:* the tile only draws and calls back;
  permission prompts and uploads stay in the screen, so behaviour didn't change.
- *Safety UX:* the emergency action comes before any form; one tap reaches the dialler.
- *Consent placement:* the privacy promise sits next to the consent checkbox, where the user
  decides, not at the top where it's skipped.
- *Destructive actions:* red, separated, last, and gated by typing a word.

## 80. Backend audit Day 1: money safety (11 Dec 2026)

Source: `docs/BACKEND_AUDIT_2026-12-11.md` (items P1-P4, P6). Backend only, plus one new optional
webhook header in the contract.

**What changed**
- **Razorpay event id (P1).** Razorpay's webhook body has no top-level `id`; the delivery id is
  the `X-Razorpay-Event-Id` header. `POST /v1/webhooks/{provider}` now reads that header and passes
  it to `parse_webhook(body, signature, event_id)`. With no header the id is
  `payment.captured:<payment id>`, so a redelivery is still a duplicate. Before this, every real
  webhook would have crashed with `KeyError` (the old test invented an `id` in the body).
- **Automatic capture (P6).** Razorpay orders are created with `payment_capture: 1`, so a payment
  can't sit "authorized" (no `payment.captured`, no unlock, auto-refund days later).
- **Never keep money for nothing (P2, P3).** `_grant` now records every captured payment it can tie
  to an order (payment row + sale ledger), then refunds THAT payment in full (new
  `schedule_payment_refund`, by payment id) when it can't buy anything:
  `amount_mismatch` (order set to `failed`, so reconciliation stops and a new order can be made),
  `duplicate_paid` (late capture on an expired order after another order paid, or the contact is
  already unlocked; refund reason `duplicate`), `paid_application_missing`, and the old
  `refund_scheduled` (application or gig closed). Each logs `payment_refund_scheduled` as an error.
  A late capture on an expired order while the newer order is still unpaid wins: the newer order
  is expired. The cancel refund (BR-12) now refunds the payment of the order that bought the
  unlock, not simply the first payment of the application.
- **No unlock on a finished gig (P4).** `Job.complete()` now cancels pending and accepted-unpaid
  applications. `ApplicationFacts` carries `job_status`; `POST /v1/unlocks` and
  `/v1/unlocks/credit` return 409 `JOB_CLOSED` unless the gig is open, filled or in progress, and
  money that lands for a closed gig is refunded.

**Interview points**
- *Why refund by payment id, not by order or application?* One order or application can hold two
  payments (retry, late capture). Picking "the first payment" can refund the wrong one, or find it
  already refunded and refund nothing. The payment id is the exact money to return.
- *Why record the payment before deciding?* Money that reached the gateway is a fact. Recording it
  (and the sale ledger) and then posting a refund keeps the ledger true and gives admins one place
  to see it. Dropping it silently means money nobody can account for.
- *Why read the event id from the header?* Dedupe must use the gateway's own delivery id; test
  fixtures must match the vendor's real payload, or tests pass while production fails.
- *Why check the job status in Payments and not only close applications?* Defence in depth: old
  rows and in-flight payments still exist after a domain fix.

**Checks:** ruff + format + mypy clean; `pytest` on the local Docker DB **403 passed, 0 skipped**;
contract test passes after re-export; app and web `tsc` clean. If a run right after
`docker compose up -d db` shows many skips, the DB was still starting: run it again.

## 81. Categories: 21 pilot categories, managed by admins (11 Dec 2026)

Owner's request: more one-day and short jobs (catering, pool lifeguards, security guards...),
added by admins, no baby care.

**What changed**
- **Migration `0015_more_categories`:** 14 new categories (catering, lifeguard, security_guard,
  house_cleaning, home_cook, movers_helper, warehouse, promoter, retail_staff, office_help,
  photo_video, decoration, handyman, gardening), each with unlock + URGENT + WIDE prices.
  Police check for lifeguard, security guard, house cleaning, home cook, handyman (they enter
  homes or guard people/property). Unlock ₹49 with a police check, ₹29 without; boosts ₹49/₹29.
  Baby care is left out on purpose.
- **`GET /v1/meta` reads the database** (audit C1): active categories that have an unlock price
  in force, in the admin's order, with that price. Before, it was a hard-coded Python list, so an
  admin price change never reached the app's unlock screen.
- **Admin API** (Payments' admin router, next to prices): `GET /admin/v1/categories` (staff),
  `POST` and `PATCH /admin/v1/categories/{code}` (admins, audited `category.create` /
  `category.update` with a reason). A new category is created WITH its three prices in one
  transaction. The code never changes and nothing is deleted, only turned off. `other` stays on.
- **Posting checks the category is on** (audit C3): `CATEGORY_CLOSED` (422). The category cache
  refreshes on a miss, so a new category works at once. Police rule fails closed (audit C4).
- **Console:** new Categories page (`/admin/categories`): list with police rule, on/off, prices,
  running gigs; Add (code suggested from the name, empty prices = the usual ones); Edit.
- **App:** icon and colour for every new code; an unknown code still looks like Other.

**Interview points**
- *Why do categories live with prices in Payments?* A category without a price is a trap: gigs
  get posted and accepted, then nobody can pay to unlock. Creating both in one transaction
  makes that state impossible instead of "checked later".
- *Why never delete a category?* Gigs, worker skills and the price book point at its code;
  history must stay explainable. Turning it off is reversible and keeps the past intact.
- *Why server-driven lists?* The app reads `/v1/meta`, so a new category needs no app release;
  only its icon waits for one (unknown codes fall back to Other).
- *Cache trade-off:* the apply check caches categories for 5 minutes; a miss forces a refresh so
  new categories work at once, but a police-rule change can take up to 5 minutes to apply.

**Owner runs:** `alembic upgrade head` on the local DB (and later on Supabase with
`DB_TARGET=supabase`), because the code now expects revision `0015_more_categories`.

## 82. Google Play rules: terms, deletion without the app, sign out everywhere (11 Dec 2026)

**Why.** Play rejects apps with user-generated content unless users accept terms that ban
objectionable content, apps with accounts unless deletion works in the app AND on a web page,
and apps whose privacy policy can't be opened. The checklist is in
`docs/PLAY_STORE_READINESS_2026-12-11.md`.

**What changed.**
- Identity: `LEGAL_VERSION`, `ManageConsents.accept_legal / has_accepted_legal`, `POST
  /v1/me/legal`, `MeResponse.terms_accepted`, `LogoutEverywhere` (`POST /v1/auth/logout-all`),
  `RequestDeletionWithOtp` (`POST /v1/account/deletion-request`, public).
- Jobs: `ApplicantProfile.terms_accepted`, rule `AcceptedTerms` (first apply rule) and the same
  check in `PostJob` -> 403 `TERMS_REQUIRED`. The composition root answers it from Identity.
- `shared/auth.client_ip`: n-th address from the right of `X-Forwarded-For`
  (`TRUSTED_PROXY_HOPS`).
- Web: `/terms`, `/privacy`, `/delete-account` + footer links. App: `app/terms.tsx` gate,
  Privacy screen links and "Sign out on all phones"; `blockedPermissions`.

**Interview points.**
- *Why check terms on the server too, not only show a screen?* An old app version, a script or
  a bug could skip the screen. The rule lives where the data is written, like KYC.
- *Why store the version with the acceptance?* It is the proof of what the person agreed to.
  Changing `LEGAL_VERSION` makes everyone accept again; old rows stay as history (DPDP).
- *Why not trust the leftmost `X-Forwarded-For` entry?* The client writes it and can fake it.
  Each proxy appends what it saw, so only the entries added by our own proxies are trusted;
  count them from the right.
- *How can a website delete an account safely without a login?* The texted code proves the
  person owns the number (same attempt limits as sign-in), and it only opens the same 7-day
  request as the app, so a mistake can be undone. It never creates an account.
- *Deleted, but admins still see the gig?* Erasure removes who the person is (name, phone,
  address, photos), not what happened. Gigs, applications and status history stay with
  "Deleted user", so the other side's history, disputes and fraud checks still work. The
  privacy policy says this.

## 83. Worker plan: ₹49 + GST a month, free month, referral month (12 Dec 2026)

**What:** workers pay one monthly plan instead of paying per contact unlock. The admin sets the
price, the GST rate, the period, the free days and the referral days in the console. Code:
`payments/application/plan.py`, `payments/infra/postgres.py` (`SqlPlan`), migration
`0016_worker_plan`, console `web/src/pages/PlanPage.tsx`, app `app/plan.tsx`.

**Design points (interview):**
- **Access is a timeline, not a flag.** `plan_access.access_until` plus a `plan_grants` row for
  every day added (welcome, referral, purchase, autopay, admin). A new grant starts at
  `max(access_until, now)`, so paying early or getting a referral stacks instead of being lost.
  The grant runs under `SELECT ... FOR UPDATE` on the access row, so two webhooks can't both
  read the old date.
- **Idempotency by unique keys.** One welcome grant per user, one referral grant per
  (user, friend), one grant per order, auto-pay orders keyed by the gateway payment id. A
  repeated webhook hits `ON CONFLICT DO NOTHING` and changes nothing.
- **GST is stored, not guessed.** Order keeps `tax_paise`; the ledger books exact revenue and
  GST. Integer paise and rounding half-up: `(base * bps + 5000) // 10000` (₹49 at 18% = ₹8.82).
- **Price is copied into the order.** Changing the price later never changes what a past order
  cost or a running auto-pay amount; the admin change is audited with before/after.
- **No money asked during free days.** Paying opens 5 days before the end; auto-pay's first
  charge is `start_at = max(access_until, now + 30 min)`.
- **Ports.** `AutopayGateway` is a separate `runtime_checkable` Protocol (interface
  segregation): gateways without subscriptions (Cashfree) simply don't offer auto-pay -> 503
  `AUTOPAY_UNAVAILABLE`, an honest error instead of a fake.
- **Switchable model.** `unlock_model` = `plan` | `per_unlock`, so the business can go back
  without a deploy; the old per-unlock code path is untouched.

**Q: Why not just a `plan_active_until` column on users?** No history, no idempotency, and
no way to explain to support why a user has access. The grants table is the audit trail.

## 84. Email one-time codes through MSG91 while SMS waits for DLT (12 Dec 2026)

**What:** India's SMS rules (DLT) block texted codes until the sender and template are
registered. Until then codes go by email: `OTP_CHANNEL=email`, MSG91 Email
(`Msg91EmailCodeSender`). Sign-up proves the email; the phone is typed and stored, not checked.
Code: `identity/application/passwords.py` (`RequestEmailCode`, `SignInWithEmailCode`,
`SignUp._by_email`), `use_cases.py` (`issue_code`, `consume_code`), migration `0017_email_codes`.

**Design points (interview):**
- **One challenge table for both channels.** `otp_challenges.phone_hash` holds the target's
  lookup hash: HMAC(phone) or HMAC("email:" + address). The prefix makes the two key spaces
  disjoint, so a phone code can never satisfy an email check. Rate limits, 5 tries, 5-minute
  expiry and "store only an HMAC of the code" work unchanged.
- **A switch, not a fork.** `OTP_CHANNEL` picks the channel; the use cases take it as a value.
  Going back to SMS after DLT is a config change, and `/v1/meta.auth.code_channel` tells the app.
- **Unverified data is marked, never trusted.** `users.phone_verified = false` for typed numbers.
  A texted code must not open an account whose number was only typed (else anyone could type
  someone's number at sign-up, and the real owner would be signed into a stranger's account).
- **No account enumeration.** "Forgot password" is always 202; code sign-in for an unknown email
  is the same 401 as a wrong code; conflicts (phone/email taken) are checked BEFORE the code is
  used up, so fixing a typo needs no new code.
- **Vendor calls after commit**, short timeouts, one retry on 5xx, never log the address or code
  (only the domain). Production refuses `EMAIL_PROVIDER=console` when codes go by email.
- **Log why the vendor refused (23 Dec 2026).** `email_rejected` carries MSG91's `apiError` as
  `msg91_error`, plus a plain `reason` for known codes. *Why only the number?* The vendor's free
  text could repeat the address we sent, and logs must hold no personal data.
- **IPv4 only for MSG91 email (23 Dec 2026).** The PC reached MSG91 over IPv6, whose address Windows
  changes about daily, so whitelisting it would not last. `HTTPTransport(local_address="0.0.0.0")`
  forces IPv4. The SMS sender is unchanged. On a server, whitelist its fixed outgoing IP.
- **JWT + roles (tests in `tests/test_auth_security.py`):** HS256 pinned (alg `none` and other
  algorithms refused), `sub`/`exp`/`aud` required, 15-minute life, unique `jti`, app and console
  audiences separate. Roles: `freelancer`/`client` (user may switch), `reviewer`/`admin` (staff,
  granted by an admin only); staff pages 403 for app users, money changes need `admin`.

**Q: Why not keep one "verify phone or email" endpoint?** Different proofs, different risks:
an email code proves the inbox, not the phone. Keeping them separate keeps every rule explicit.

## 85. Staff console redesign: one scoped theme (15 Dec 2026)

**What:** every `/admin` page follows the "Staff console" design: cream background, white shadow
cards, amber main button, navy text, teal for "approve / save", grouped sidebar with live counts.

**How it works**
- `styles/staff.css` sets the colour variables again inside `.staff-theme`. Pages already read
  `var(--color-...)`, so most of them changed look without changing code; the public site, outside
  that class, keeps its own look.
- `components/PageTitle.tsx` is the one page heading (icon + title + what the page is for).
- `needsAttention()` in `pages/ops/logic.ts` is a pure function: numbers in, sorted list out. Late
  queues come first, then the longest wait. It is tested without rendering anything.
- The sidebar counts and the Overview use the same TanStack Query key (`admin-kpis`), so the two
  share one request a minute.

**Interview points**
- *Why CSS variables and not editing each page?* One place to change, and the cascade limits it to
  the console. The risk of a redesign is breaking behaviour, so logic stays untouched.
- *What if the numbers can't load?* The page shows dashes and no "All clear" line. An error must
  never look like "nothing is waiting".
- *Why the India time zone in the greeting?* `Intl.DateTimeFormat` with `Asia/Kolkata` gives the
  same answer on any laptop, the same rule as "today" in the KPIs.

## 86. Sign-up flow: from the form to the app (17 Dec 2026)

**Flow:** form (password typed twice) -> emailed code -> terms -> profile step (photo, city, role)
-> ID check (or "Do this later") -> app. Forgot password: email or mobile -> code -> new password
twice -> signed in, every other device signed out.

**The bug:** the app opens the profile step while `/v1/me` says `profile_complete = false` (no real
name or no city). Sign-up sent a real name and the API filled in the city `BLR` by default, so every
new account looked complete and skipped the step. Fix: `SignUpBody.city_code` has no default.

**Interview points**
- *Why was a default value a bug?* It turned "not asked yet" into "answered". Keep unknown as NULL,
  so the rule that depends on it still works.
- *Why does the server decide which step comes next?* If the app is closed half-way, the next launch
  asks `/v1/me` and returns to the right step. A flag kept only on the phone would be lost.
- *Why may the ID check be postponed?* Browsing is harmless; posting and applying are refused by the
  server (`KYC_REQUIRED`). The gate sits where the risk is, not at the front door.
- *Why check "confirm password" only in the app?* It catches typing mistakes. The API needs one value.
- *Why does forgot password never say "no such account"?* It would reveal who uses Gigssy. So the
  screen offers "Change details" to correct a typo.

## 87. Photo upload 422 and the optional address (17 Dec 2026)

**The bug:** every photo from the phone was refused at `/complete` with 422. The PUT itself answered
204, so the network was fine and the *content* was wrong. Expo's `fetch("file://...")` doesn't decode
encoded characters in the path (Expo Go's cache folder has them) and answers a missing file with a 404
response, not an exception. The app never checked `ok`, so it uploaded the words "File not found".

**Interview points**
- *How did you find it?* Each log line rules something out: 201 (link made), 204 (bytes arrived), 422
  (content refused). The server check passed real JPEGs, so the fault was on the phone's side.
- *What did the server check buy us?* Magic bytes are compared with the declared type, so a text file
  never became somebody's profile photo. Never trust the client's content type.
- *Why does `fetch` not throw on 404?* It rejects only when no response arrives. Always check `ok`.
- *Why encrypt the address?* It is PII. AES-GCM with the purpose bound in, so an address ciphertext
  can't be read as a phone. It stays out of the public profile and goes when the account is erased.
- *Why one encrypted JSON value, not four columns?* We never search by address. One value, one nonce.

## 88. Side-by-side KYC and Reports review (17 Dec 2026)

**What:** `KycQueuePage.tsx` and `ReportsModerationPage.tsx` show the queue on the left and one
person on the right, so a reviewer never loses their place. After a decision the page moves to the
next person. KYC has one-key shortcuts (`components/shortcuts.ts`): J, K, O, A, R.

**Decisions**

- **J / K select, O opens.** Opening a submission shows ID images and writes a `pii.view` audit row.
  If moving through the list opened each one, the audit log would fill with views nobody meant.
- **A needs four ticks.** One key must not be able to verify an identity by accident. The checks
  reset for every person. This is a console rule only; the API still accepts an approval without them.
- **A poll never swaps the person on screen.** The list refreshes every 30 s (reports: 60 s). If
  someone else decides the open one, it leaves the list but stays in the right pane; deciding it
  answers 409 and the page explains why. Otherwise a click could land on a different person.
- **A slow answer is dropped.** Press O, then J before the images arrive: the late answer belongs to
  the previous person, so the page ignores it.
- **Shortcuts ignore** text fields, Ctrl / Alt / Cmd combinations and held keys.

**Interview points**

- *Why is opening a mutation and not a query?* It has a side effect (the audit row). React Query may
  re-run a query on focus or re-mount; a mutation runs only when asked.
- *What is the race here?* Two requests in flight, answers in any order. Keep the id of the last one
  asked for in a ref and ignore any other answer.
- *Is hiding the button enough for security?* No. Roles are checked by the API; the console only
  avoids offering what would be refused.

**Tests:** `pages/kyc/KycQueuePage.test.tsx` (9), `pages/safety/ReportsModerationPage.test.tsx` (6).

## 89. Console shell: scrolling, page width, small sidebar, search (17 Dec 2026)

**What:** every console page has the same content width (1376 px at most, centred on big monitors);
long or wide tables scroll inside their card with the headings pinned; the sidebar shrinks to icons
(the choice is saved on that computer); a search bar (Ctrl K) sits on top of every page.
Files: `components/Layout.tsx`, `SearchBar.tsx`, `navigation.ts` (one page list for the sidebar and
the search), `styles/staff.css`.

**Decisions**

- **`scrollbar-gutter: stable`.** Before, a long page had a scrollbar and a short one didn't, so the
  content jumped 15 px when moving between pages.
- **The table's card is the scroll area (screens over 900 px).** On a long table the sideways
  scrollbar used to be below the last row, out of sight. Phones keep normal page scrolling.
- **The search bar asks the server nothing.** It opens a page, or sends the text to the Users or Jobs
  page, which already have the search, its rules and its errors. Part of a phone number is never
  offered, because the server can only match a full number (it stores a hash).
- **A new page starts at its top; Back keeps its place** (`useNavigationType() !== "POP"`).

**Interview points**

- *How do you keep an icon-only menu accessible?* The words are hidden visually (1 px, clipped), not
  with `display: none`, so a screen reader still reads them; sighted users get a tooltip.
- *Why is `position: sticky` not working?* It sticks to the nearest scrolling parent. The headings
  can only stay in view if the card, not the page, is what scrolls.

## 90. All India: the home city from the phone's location (17 Dec 2026)

**What:** `kernel.cities` holds 136 cities with their centre point (migration `0019_all_india_cities`).
The app suggests the nearest one (`app/src/lib/cities.ts`, `CityPicker.tsx`); the server labels each gig
with the city nearest its pin (`shared/cities.py`, used by `PostJob`).

**Interview points**
- *Why find the city on the phone?* The server sends the city list, the phone compares. The exact
  location never leaves the phone just to choose a city: data minimisation.
- *Why does the server choose a gig's city, not the app?* The pin is already there, and two sources of
  the same fact can disagree. One source: the pin.
- *Why no index for "nearest city"?* 136 rows. A scan is fast, and an index would be extra work to keep.
  The gig feed is different: many rows, so it has a partial GiST index.
- *What if location is refused?* Search always works. A permission must never block sign-up.
- *What is the race in the picker?* The person may tap a city while GPS is still looking. A request
  number makes the late answer lose to the tap.
- *Why did sign-in break when only an address was added?* Code was ahead of the schema: every account
  read selects `address_enc`. Order for adding a column: **migrate first, then run the new code**.
  Adding a nullable column is safe for the old code, so that order has no downtime.

## 91. Visual system v3: logo header, peach pill buttons (17 Dec 2026)

**What changed.** `app/src/theme/tokens.ts` holds the new colours, so most screens changed without being
edited. New shared parts: `components/AppHeader.tsx` (`AppHeader`, `HomeHeader`), `ui/HeroGradient.tsx`
(drawn with `react-native-svg`, no new package) and `ui/Segmented.tsx`.

**The bug behind "the title is under the clock".** Android draws apps edge to edge, so every page must
leave room for the status bar. Pages with a native header got that for free; "Before you start" had
`headerShown: false` and asked only for the bottom inset. The opposite bug was on pages with a bottom bar:
both the page and the bar added the bottom inset, which left an empty strip.

**Interview points**
- *Why design tokens?* One file changes the look of 30 screens, and a test checks the contrast of each
  text/background pair (WCAG AA, 4.5:1), so a pretty but unreadable colour fails the build.
- *Why one header component?* The safe-area rule lives in one place, so a new page can't forget it.
- *Why load `expo-notifications` on first use?* Importing a module runs its code. In Expo Go that code
  only prints warnings. `require()` inside a function delays it until push can really work; a test
  checks that Expo Go never loads it.

## 92. Four tabs, search everything, one category box (17 Dec 2026)

**What changed.** The bottom bar is Find work, Need help, Chat, Profile. Pressing one of the first two also
sets the side (`RoleContext`), so the switch at the top and in Profile went away. `GET /v1/jobs?q=` searches
title, description, area and category name; every word must match. `GigSearch` is the bar on Find work,
`CategorySelect` the box in forms, and both share `CategoryList`. `TabHeader` gives Chat and Profile a back.

**Interview points**
- *Why search on the server?* The phone only holds the pages it has loaded; filtering those would say
  "no gigs" while page 2 has one. The keyset cursor still works because the filter runs before paging.
- *Why `ILIKE '%word%'` without an index?* `ST_DWithin` uses the GiST index first, so only the gigs of one
  area are scanned. If one area ever holds many thousands: `pg_trgm` GIN index or `tsvector`.
- *Injection?* Words are bound parameters, and `%`, `_`, `\` are escaped so they are not wildcards.
- *Why wait 400 ms after typing (debounce)?* One request per word, not per letter. TanStack Query puts the
  words in the cache key, so a late answer for old words can't replace the new list.
- *How did the six-tab bug pass its test?* The test gave the dock a made-up `hidden` flag. A fake is only as
  good as its match with the real thing; `tabs-layout.test.tsx` now runs the real Expo Router tabs.

## 93. Post a gig: choose the time and the place (17 Dec 2026)

**What changed.** `WhenFields.tsx` (time sheet, hours stepper) and `PlacePicker.tsx` (map card, full-screen
picker) replace typing. `placeFor(pin)` asks the phone for the area and the address; `fullAddress()` joins
"Flat 302" with it and that is what the API encrypts. The API contract did not change.

**Interview points**
- *Why still send an address when there is a pin?* A pin is a few metres wide. It can't say flat, floor or
  gate, so those stay as an optional field.
- *Fixed pin, moving map?* The finger never covers the pin, and only the final centre is looked up, not
  every frame (the phone's geocoder is rate limited).
- *Race condition:* the pin can move while the old address is loading. The effect's cleanup marks the old
  answer stale, so it can't overwrite the new one.
- *Why `googleMaps` in `extra`?* On Android a map without an API key closes the app. The config only says
  whether a key exists, and the screen falls back to GPS and search.
- *Is the Maps key a secret?* It ships inside the app, so it can be read. Restrict it to our package name
  and SHA-1 in Google Cloud; still keep it out of git.

## 94. Production and scale audit for Railway (17 Dec 2026)

The 18 concepts of a system design guide were checked against our code. Result and steps S1-S11:
`docs/SCALE_AND_RAILWAY_PLAN.md`. No code changed in this step.

**Interview points**
- *How would you scale Gigssy?* In order: indexes, connection limits, caching, more API copies, read
  replica. Sharding and microservices come last, because each adds new ways to fail.
- *Why can't you just add API copies?* Every copy opens database connections. Copies x processes x pool
  size must stay under the database limit, and a deploy runs old and new copies together.
- *Why no network calls inside a transaction?* The connection and its locks stay held while we wait for
  someone else's server. Save the work, commit, then call.
- *CP or AP?* Both, by data: payments and job slots need strong consistency (row locks); alerts and rating
  averages may be a few seconds old (outbox events).
- *Why must the app refuse to start with bad settings?* A crash at deploy is seen at once and the old version
  keeps serving. A server running on public secrets looks healthy.
- *Why database and API in one region?* One request makes several queries, and each pays the distance.
- *If Redis is down, block or allow?* Allow normal requests (a limiter must not cause an outage), but keep
  the one-time code and login limits in Postgres, where they always hold.

## 95. S1: the server refuses unsafe settings (17 Dec 2026)

`gigssy/config.py` now checks settings at start-up, for the API and the worker:
- `resolve_app_env`: on Railway `APP_ENV` must be `staging` or `production`; a misspelt value is refused anywhere.
- `assert_safe_for_environment`: short or missing secrets, missing Razorpay keys, test keys in production.
- `normalize_database_url`: `postgresql://` becomes `postgresql+asyncpg://`, `sslmode` becomes `ssl`.
- `resolve_client_ip_header` + `shared/auth.py`: the caller's address from `X-Real-IP` on Railway.

**Never change `PHONE_PEPPER` or `PII_KEY` once real users exist:** the pepper finds accounts by phone and email,
and the key decrypts them. Keep a copy of both in a password manager.

**Interview points**
- *Fail fast:* a bad setting stops the new version at deploy, so the old one keeps serving.
- *Deny by default:* the old check listed known bad values, so an empty secret passed. The new one says what a
  good value looks like and refuses everything else.
- *Why not trust `X-Real-IP` everywhere?* Anyone can send a header. It is only true behind a proxy that
  overwrites it, so it is a setting, off by default on a laptop.
- *Why 32 characters?* HMAC-SHA256 is as strong as its key; a short one can be guessed offline from one token.

## 96. S2: container limits and fixed versions (17 Dec 2026)

**Connection budget** (Postgres allows 100 by default; stay under 80):

| Part | Connections |
|---|---|
| One API process: 12 sync + 2 async (`/readyz`) + 1 live chat | 15 |
| One container, 2 processes (`WEB_CONCURRENCY`) | 30 |
| Worker (4 relay threads since S4) | 7 |
| Total, doubled because old and new run together during a deploy | (30 + 7) x 2 = **74** |

Two API containers with 2 processes each need 134. Use `WEB_CONCURRENCY=1` with two containers (74 again), or raise
`max_connections` first.

**Build and start the image on your PC** (one command at a time; `migrate` runs first and changes nothing if the
local database is up to date):

```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle
docker compose up -d --build api
curl.exe http://localhost:8080/readyz
docker compose logs api
docker compose stop api
```

**When you add or change a package:** edit `pyproject.toml`, then run `uv lock` in `backend/` and commit `uv.lock`.
Without it CI and the image build stop with "the lockfile needs to be updated".

**Interview points**
- *Why a lock file?* `fastapi>=0.115` means "whatever is newest today". The lock makes the image contain exactly
  what was tested, and checks each download by its hash.
- *Why fewer threads, not more?* Work is limited by the database and CPU. Extra threads only wait, and each can hold
  memory and a connection. A short line outside is better than a crowd inside.
- *Pool deadlock:* a request holds connection 1 and asks for connection 2. If every thread does that and the pool is
  empty, all wait for each other. Fix: pool size > threads.
- *Why limit password hashing?* Argon2 uses 64 MB on purpose, to slow attackers down. 40 at once is 2.5 GB. A
  semaphore lets 2 in; the rest wait up to 5 s, then get 503 `SERVER_BUSY`.
- *Keep-alive 75 s > proxy 60 s:* whoever closes first must be the proxy, or users see random 502s.
- *Why a direct URL for chat?* `LISTEN` belongs to one connection; a transaction pooler swaps connections.

## 97. S3: logs, request ids, error tracking, worker heartbeat (18 Dec 2026)

- `gigssy/shared/observability.py`: JSON lines (`LOG_FORMAT`), `RequestLogMiddleware` (id + one line per request),
  removing personal data (`scrub`, `scrub_text`), Sentry (`init_error_tracking`, only with `SENTRY_DSN`).
- `gigssy/workers/heartbeat.py` + migration `0020_worker_heartbeats`: the worker says "still here" every 30 s.
- Admin dashboard: "Worker last seen" and "Oldest event waiting for the worker"; a stopped worker is the top alert.

**Find one failed request:** the user (or the app) has the `X-Request-ID`; in Railway's log search type
`@request_id:<id>`. Every line written while that request ran carries it. All errors: `@level:error`.

**Turn on error tracking:** make a free Sentry project (Python), copy its DSN into the Railway variable `SENTRY_DSN`
for the API and the worker. Nothing else changes.

**Interview points**
- *Why JSON logs?* A person reads text; a log search filters fields. `status=500 AND route=/v1/jobs/{job_id}` works
  only when status and route are fields, not words in a sentence.
- *Correlation id:* one id per request, passed in or made up, on every line and in the response. Support can go
  from "it failed at 3 pm" to the exact traceback.
- *Route pattern, not path:* `/v1/jobs/{job_id}` groups requests, and a raw path or query string can hold tokens.
- *Privacy by default:* remove by pattern (phones, emails, JWTs) and by field name (password, otp, token). Third-party
  libraries leak too: httpx logs URLs, Sentry sends local variables and source lines. Turn those off.
- *Heartbeat in the same loop:* a separate thread would keep beating while the loop hangs. Beating from the loop
  proves the loop is moving.
- *Pure ASGI middleware:* `BaseHTTPMiddleware` runs the app in a second task and breaks streaming; a plain ASGI
  wrapper only watches the messages go by.

## 98. K1: hosted KYC with DigiLocker, selfie liveness and face match (18 Dec 2026)

Photo KYC (ID photos + selfie, a reviewer decides) stays. Next to it, the person can now verify on the KYC
provider's page: share a document from DigiLocker, take a live selfie, and the provider compares the face with the
document photo. Gigssy never receives the document or the selfie, only the result.

- Migration `0021_hosted_kyc`: `trust.kyc_submissions` gets `method` (`manual` | `hosted`), `provider`,
  `provider_ref`, `decided_by` (`staff` | `auto`) and the status `pending`; photos and ID type may be empty for
  `hosted`. New table `trust.verification_checks`: one row per check (`digilocker`, `liveness`, `face_match`) with
  `passed` / `failed` / `error`, a 0-100 score and the provider's code. No images, no raw provider JSON.
- `trust/domain/models.py`: `decide_hosted` (the rule), `KycSubmission.start_hosted / record_hosted_result /
  supersede`. `trust/application/use_cases.py`: the `KycProvider` port, `StartHostedKyc`, `HandleKycWebhook`.
- `trust/infra/kyc_providers.py`: `MockKycProvider` (local/test) and `build_kyc_provider`. K4 adds Cashfree here.
- API: `POST /v1/kyc/hosted/start` -> `verify_url`; `POST /v1/kyc/webhooks/{provider}` (signed);
  `GET /v1/kyc/status` now also has `method`, `decided_by` and `checks`. Admin queue/detail show `method` and checks.
- Settings: `KYC_PROVIDER` (`mock` locally, `none` on servers until K4), `KYC_WEBHOOK_SECRET`, `KYC_RETURN_URL`
  (default `gigssy://kyc/done`). A server refuses `mock` and a short secret.

**The rule (`decide_hosted`)**

| Provider says | Result | App shows |
|---|---|---|
| document, liveness and face match passed, face score at least 80, document type known | `approved`, `decided_by=auto` | Verified |
| document failed | `rejected`, `document_not_verified` | Retry required |
| liveness failed | `rejected`, `liveness_failed` | Retry required |
| face score under 50 | `rejected`, `mismatch_face` | Retry required |
| anything else (score 50-79, a check missing or `error`) | `in_review` -> the reviewer queue | Needs review |
| person left the page / link expired | row `superseded`, nothing else changes | can start again |

**Try it locally:** sign in, tick the KYC consent, `POST /v1/kyc/hosted/start`, open `verify_url` in a browser,
tap an outcome. The page sends itself a signed webhook, exactly like a provider would. Then `GET /v1/kyc/status`.

**Interview points**
- *Hosted verification:* the provider holds the ID and the selfie; we keep status, reference, timestamps and
  per-check results. Less personal data means less to lose and a smaller DPDP footprint.
- *The webhook decides, not the app:* the app's "I'm done" redirect proves nothing; anyone can open a deep link.
  Only a signed server-to-server message changes the status. HMAC over the raw bytes, compared with
  `hmac.compare_digest` (constant time), checked before the body is parsed.
- *Idempotent webhooks:* providers retry. `(provider, provider_ref)` is unique and the row is locked
  (`FOR UPDATE`); a report for an already-decided row answers 200 "duplicate" and changes nothing.
- *Automate only the clear cases:* approve when every check passes, refuse clear failures, send the grey zone to a
  person. Thresholds live in one pure function, tested as a table without any provider.
- *No external call inside a DB transaction:* `StartHostedKyc` checks, calls the provider, then writes in a second
  short transaction (and checks again: a photo KYC may have arrived meanwhile).
- *Ports and adapters:* `KycProvider` is a Protocol; mock today, Cashfree in K4, nothing else changes.
- *asyncpg runs one statement per call:* the first version of `0021` put six statements in one `op.execute` and
  failed with "cannot insert multiple commands into a prepared statement". One `op.execute` per statement.

## 99. K2: the app side of hosted KYC ("Verify with DigiLocker") (18 Dec 2026)

The KYC screen (`app/app/(auth)/kyc.tsx`) now starts with a choice, after the same consent tick as before:
**Verify with DigiLocker** (recommended) or **Use ID photos instead** (the old photo form, unchanged).

- DigiLocker: record the `kyc_processing` consent -> `POST /v1/kyc/hosted/start` -> open `verify_url` with
  `expo-web-browser` `openAuthSessionAsync(url, Linking.createURL("kyc/done"))`. When the browser closes, for any
  reason, the app reloads `GET /v1/kyc/status` and shows what the server says.
- New package `expo-web-browser` (~58.1.0, `npx expo install expo-web-browser`, plugin added to `app.json`).
- New route `app/app/kyc/done.tsx`: on Android the return link also reaches Expo Router; without a route it shows
  "Unmatched route". It only reloads the status and goes back.
- `app/src/lib/kyc.ts`: `nextPollDelay` (2, 3, 5, 8, 13, 20, 30, 30 s, then stop), `hostedStartFailure` (error ->
  message + next step), reason texts for `liveness_failed`, `document_not_verified` (and `mismatch_face`).

| `GET /v1/kyc/status` | Screen |
|---|---|
| `none` | the choice (also after "Cancelled" on the provider's page: the row is superseded) |
| `pending` | "Finishing verification…", asks again with growing waits, "Check again", "Open the verification page again" |
| `approved` | Verified (+ "Verified with DigiLocker and a live selfie" when `method=hosted`) |
| `in_review` | In review (hosted: "needs a quick look from our team") |
| `rejected` + `method=hosted` | Retry required, the reason, "Try again" (starts again) |
| `rejected` + `method=manual` | the photo form, as before |

| Start error | What the person sees |
|---|---|
| 503 `VERIFICATION_UNAVAILABLE` | "isn't available right now, use ID photos"; the photo button becomes the main one |
| 409 `KYC_ALREADY_VERIFIED` | "You're already verified." + status reloaded |
| 422 `KYC_CONSENT_REQUIRED` | "Tick the box…" |
| 409 `CONFLICT` (review open) | "already with our team" + status reloaded |

**Try it locally** (`KYC_PROVIDER=mock`): open KYC, tick the box, Verify with DigiLocker, tap an outcome on the test
page. On a phone the API address must be the PC's LAN address, so the test page opens. The return link is the app's
own scheme: `gigssy://` in a production build, `gigssy-dev://` in a dev build and `exp://…/--/kyc/done` in Expo Go.
The backend's `KYC_APP_LINK` decides which app link is opened at the end; if it doesn't match, the browser just stays
open until it is closed, and the app still asks the server. With Cashfree see 148 (`KYC_RETURN_URL` must be https).

**Interview points**
- *Never trust the redirect:* the return link only closes the browser. A deep link can be opened by anyone, so the
  app always asks the server, and only the provider's signed webhook changes the status.
- *Polling with backoff:* the webhook usually lands within seconds, so ask at 2 s, then wait longer each time and
  stop after about 2 minutes. That keeps load low if the provider is slow, and "Check again" resets it.
- *Graceful degradation:* when the provider is down or not set up (503), the screen still works: it points to
  photo KYC, which is always there.
- *`openAuthSessionAsync` vs `openBrowserAsync`:* the auth session watches for the redirect and closes the browser
  by itself (Custom Tabs on Android, `ASWebAuthenticationSession` on iOS). The page runs in a real browser, not a
  WebView, so the app can't read or change what the person types on the provider's page.
- *Consent before processing (DPDP):* the same versioned consent is recorded before the start call, as with photos.

## 100. K3: the console shows hosted check results (18 Dec 2026)

A DigiLocker check that lands in the reviewer queue (face score 50-79, a missing check, or a provider `error`) had
nothing to look at in the console: no images, and the row title came from `id_type`, which can be empty for hosted.

- Backend `trust/api/router.py`: `GET /admin/v1/kyc/{id}` now returns `provider`, `submitted_at` and, per check,
  `score` (0-100) and `result_code` (the provider's code), via `AdminKycCheckOut`. Ordered as the provider runs them:
  document, liveness, face match. The person's own `GET /v1/kyc/status` still has no scores.
- Console `web/src/pages/KycQueuePage.tsx`: the queue row says "DigiLocker" (or "DigiLocker · Aadhaar"). Opening a
  hosted submission (still a `pii.view` audit row) shows a table of the checks with result, score and provider
  code, and one line on why a person decides (e.g. "Face match 66 is between 50 and 80"). No 60-second timer: there
  are no images. Two approve ticks instead of four; reject reasons face mismatch, liveness failed, document not
  verified, other.
- `web/src/pages/kyc/logic.ts`: `checkTone`, `whyInReview`, `queueTitle`, `HOSTED_APPROVE_CHECKS`,
  `HOSTED_REJECT_REASONS`. (The face limits first lived here as constants; since guide 103 they come from the API.)
- Contract re-exported; `schema.d.ts` regenerated in `app/` and `web/`.

**Interview points**
- *Scores for staff, not for users:* showing the person their face score would let them tune retries against the
  threshold. The same check is two different response models: `KycCheckOut` for the user, `AdminKycCheckOut` for
  staff. The test asserts the user's checks carry only `check_type` and `status`.
- *Explain the grey zone:* a reviewer who sees "66, needs 80" decides faster and more consistently than one who only
  sees "passed". The limits first lived in the console too; guide 103 moved them to the API, so there is one source.
- *Same audit rule for results as for images:* check results are personal data too, so opening them writes a
  `pii.view` row, and the queue list (polled every 30 s) carries none of it.

## 101. K4: Cashfree Secure ID adapter, DigiLocker only (18 Dec 2026)

**What the public docs showed (read 18 Dec 2026, no keys yet).** The plan assumed one hosted Cashfree page that does a
DigiLocker document, a live selfie and a face match. Cashfree's public docs don't show one:
- DigiLocker has a hosted link: `POST /verification/digilocker` (`verification_id`, `document_requested`,
  `redirect_url`, `user_flow`) -> `url`; status `GET /verification/digilocker?verification_id=` -> `PENDING`,
  `AUTHENTICATED`, `EXPIRED`, `CONSENT_DENIED`.
- Liveness (`/face-liveness`) and face match (`/face-match`) are upload APIs: our server would have to send the selfie,
  which breaks the K1 promise. The DigiLocker document answer has no photo to match against.
- Webhooks: `x-webhook-signature` = base64(HMAC-SHA256(`x-webhook-timestamp` + raw body, client secret)). DigiLocker
  event names are not in the public docs.
- Base URLs: `https://sandbox.cashfree.com/verification`, `https://api.cashfree.com/verification`. Headers
  `x-client-id`, `x-client-secret`, `x-api-version` (the docs show both 2024-12-01 and 2022-09-13; ours is a setting).
  The server's IP must be whitelisted at Cashfree, else 403 `ip_validation_failed`.

**The owner chose (18 Dec 2026): DigiLocker only for now.** `CashfreeKycProvider` in `trust/infra/kyc_providers.py`:
- Start: a DigiLocker link for Aadhaar; our submission id is the `verification_id`.
- Webhook: signature first, then only `verification_id` is read; the result comes from Cashfree's status call.
- `AUTHENTICATED` -> one check (`digilocker` passed). `decide_hosted` wants liveness and face match too, so every
  Cashfree result goes to the reviewer queue; nothing is approved by a machine. `EXPIRED` / `CONSENT_DENIED` -> the
  person can start again. `PENDING` or anything new -> ignored (`ProviderReportNotFinal`, webhook answers 200).
- The document endpoint (name, address, Aadhaar number) is never called.
- `RefreshHostedKyc`: `GET /v1/kyc/status` asks Cashfree while a hosted check is pending (outside the DB transaction;
  errors are swallowed). The app already polls with backoff, so a missing webhook never leaves anyone stuck.
- Settings: `KYC_PROVIDER=cashfree`, `CASHFREE_KYC_CLIENT_ID`, `CASHFREE_KYC_CLIENT_SECRET`, `CASHFREE_KYC_ENV`
  (`sandbox` | `production`; production required on `APP_ENV=production`), `CASHFREE_KYC_API_VERSION`.
  `KYC_WEBHOOK_SECRET` is only for the mock now.
- Webhook URL to register at Cashfree: `https://<api>/v1/kyc/webhooks/cashfree`.

**Still to confirm with Cashfree (owner):** a hosted liveness + face match against the DigiLocker photo (KYC Studio or a
form template); the DigiLocker webhook event names; whether `redirect_url` may be an app link (`gigssy://...`) or must
be https; the `x-api-version`. Until liveness and face match exist, a reviewer approving a DigiLocker-only result has no
face to compare: DigiLocker proves the person can sign in to that Aadhaar's DigiLocker, not that they are the person
holding the phone. Decide whether reviewers may approve those or should ask for photo KYC.

**Interview points**
- *Read the vendor's docs before the plan meets reality:* the "one hosted page" assumption failed on public docs, so
  the adapter does only what is documented and the rule (`decide_hosted`) stays unchanged: missing checks mean review.
- *Don't trust the webhook body, trust the API:* the signature proves Cashfree sent it; the status call is the source
  of truth. That also makes replays harmless and the payload shape irrelevant.
- *Pull as well as push:* webhooks get lost. Asking the provider while the person polls closes the gap without a cron
  job, and only for that person's pending row.
- *Data minimisation:* never calling the document endpoint means no name, address or Aadhaar number ever reaches
  Gigssy's servers or logs.
- *One adapter, one port:* `KycProvider` grew one method (`fetch_result`); the use cases, the app and the console
  didn't change.

## 102. KYC consent text 2026-12b: one notice for DigiLocker and ID photos (18 Dec 2026)

The KYC consent (version `2026-12`) said "these photos and the last 4 characters of my ID". Since K2 the same tick
also covers DigiLocker + a live selfie on the partner's page, where Gigssy gets no photos. A consent must match what
the person is actually agreeing to (DPDP: specific, informed), so the text changed and so did the version.

- `app/src/lib/kyc.ts`: `KYC_CONSENT_VERSION = "2026-12b"` and the English reference text: verification through
  DigiLocker + live selfie, or ID photos + selfie; Gigssy keeps the result and at most the last 4 characters; ID photos
  deleted 30 days after the decision.
- `kyc.consent` and `consent.kycAbout` (Privacy screen) in en, hi, kn, te. hi, kn and te are drafts, like the rest.
- Backend: no change. `kyc_processing` accepts any version and the trust checks only need an active consent, so a
  `2026-12` consent stays valid history; the app records `2026-12b` each time the box is ticked.
- Seeds (`seed_demo.py`, `seed_test_accounts.py`) send `2026-12b`.
- Test: the English screen text must equal `KYC_CONSENT_TEXT`, so the recorded version always points at the words shown.

**Interview points**
- *Consent is tied to the notice version:* storing the version with each grant lets you prove later which words a
  person agreed to. Change the words, change the version; never edit a version's text in place.
- *Why not re-ask everyone:* the old consent covered photos, which is still accurate for photo KYC done under it. New
  checks record the new version at the moment of the tick, so nobody is verified under text they didn't see.
- *A test that pins words to a version:* if someone edits the English text without bumping the version, the test
  fails.

## 103. Face-score limits come from the API (18 Dec 2026)

K3 copied the rule's limits (80 approve, 50 refuse) into the console. Two copies drift: change the rule and the console
would colour and explain scores by the old numbers.

- Backend `trust/api/router.py`: `GET /admin/v1/kyc/{id}` has `face_match_limits: {auto_approve, auto_reject}`, built
  from `FACE_MATCH_AUTO_APPROVE` / `FACE_MATCH_AUTO_REJECT` in `trust/domain/models.py` (the numbers `decide_hosted` uses).
- Console `web/src/pages/kyc/logic.ts`: `checkTone(check, limits)` and `whyInReview(checks, limits)` take the limits
  from the detail; the console's own constants are gone. Without limits the console makes no grey-zone claim.
- Contract re-exported; `schema.d.ts` regenerated in `app/` and `web/`.

**Interview points**
- *Single source of truth:* business thresholds live in the domain; clients read them, they don't restate them.
- *Fail quiet, not wrong:* if an older API sends no limits, the console shows the raw score without saying "grey zone",
  rather than guessing the rule.

## 104. S4: the worker relay (18 Dec 2026)

`gigssy/workers/relay.py`, migration `0022_outbox_claims_retries`, `notifications/application/dispatch.py`.

1. **Claim** (one short transaction): the oldest open event of each job/order that is due gets `claimed_until`.
2. **Deliver** on one of 4 threads with **no transaction open**: handlers call FCM and MSG91.
3. **Finish** (one short transaction): done, or a retry time (`available_at`), or a dead letter for one handler.

| What failed | What happens |
|---|---|
| Database blip, vendor down (`TransientError`, open breaker, `OperationalError`) | Tried again after 10 s, 30 s, 90 s ... 1 h; dead letter after 8 tries |
| A bug or bad data (anything else) | That handler goes to dead letters at once; the event's other handlers still run |
| The worker died mid-event | Its claim runs out after 10 min; another worker takes the event |

**See a waiting retry:** `SELECT event_type, attempts, available_at, last_error FROM ops.outbox WHERE published_at IS
NULL AND available_at > now();` (the dashboard's "Oldest event waiting" also grows).

**Interview points**
- *Never do network calls inside a transaction:* the transaction holds locks and a connection while waiting on a
  stranger's server. Postgres closes it after 10 s idle (our setting), the work rolls back and runs again.
- *Lease instead of lock:* a claim with an end time survives a crash, while a lock dies with the connection. A
  dead worker's events come back by themselves.
- *Order per key, parallel across keys:* like Kafka partitions. One job's events in order; different jobs side by side.
- *Exponential backoff with jitter:* waits grow so a struggling service can recover; the spread stops a thundering herd.
- *Transient vs permanent errors:* retrying a bug only fails 8 more times and hides it for hours. Park it at once.
- *Idempotent consumer:* "handler X finished event Y" in a table, so a retry or replay skips what already worked.

## 105. S5: database indexes and daily clean-up (18 Dec 2026)

Migration `0023_retention_indexes`, `gigssy/workers/retention.py`, `tests/test_retention.py`.

**Indexes for queries that run today**

| Index | Query it serves | Before |
|---|---|---|
| `otp_ip_recent` (request_ip, created_at), only rows with an IP | "max 10 codes per IP per hour", every code request | whole table read each time |
| `orders_unpaid` (created_at), only `status = 'created'` | payment reconciliation, every 15 min | whole table |
| `refunds_payment` (payment_id) | "how much of this payment is refunded", each refund + admin list | whole table |

**Daily clean-up** (worker job "old rows removed (retention)", once at start-up, then daily)

| Table | Deleted when | Index used |
|---|---|---|
| `ops.outbox` | delivered more than 7 days ago (undelivered: never) | none needed: the table holds ~7 days |
| `ops.processed_events` | older than 30 days | `processed_events_age` (new) |
| `ops.idempotency_keys` | older than 24 h and not in use | `idem_expiry` (existed) |
| `identity.otp_challenges` | older than 7 days | none needed: ~7 days of rows |
| `identity.sessions` | expired more than 7 days ago | `sessions_expiry` (new) |
| `notify.inbox` | read, and older than 90 days (unread: never) | `inbox_read_age` (new, partial) |

Never deleted: everything in `payments.*` (orders, payments, refunds, ledger, webhook events), `ops.audit_log`,
`ops.dead_letters`, users. A test checks the rule list and another puts 400-day-old money rows in and sees them stay.

Each batch is `DELETE ... WHERE id IN (SELECT id ... LIMIT 1000 FOR UPDATE SKIP LOCKED)` in its own transaction;
at most 200 batches per table per run.

**Check by hand** (local DB, after `alembic upgrade head`):
`EXPLAIN SELECT id FROM payments.orders WHERE status = 'created' AND created_at < now() ORDER BY created_at LIMIT 50;`
On a tiny table Postgres still picks a full read (cheaper for 10 rows); `SET enable_seqscan = off;` first shows the
index fits. The test does exactly that for all 6.

**Interview points**
- *Partial index:* index only the rows a query looks for (`WHERE status = 'created'`). Unpaid orders are a handful;
  paid ones are millions. The index stays tiny and fast, and paid rows never touch it.
- *Composite index column order:* equality column first (`request_ip`), range column second (`created_at`).
  The other way round, Postgres would read every IP's rows in the hour.
- *Every index costs writes:* each insert/update also updates every index. So no index just for the outbox and code
  clean-up: those tables stay small, a daily full read is cheaper than an index on every write.
- *Batched deletes:* one `DELETE` of a million rows holds locks, bloats the WAL and hits the 3 s statement limit.
  Small batches in short transactions let normal traffic run in between.
- *`SKIP LOCKED`:* two workers share the backlog instead of queueing on each other's rows.
- *Retention is a product decision:* money and audit rows are kept for law and disputes (GST, chargebacks);
  short-lived technical rows are kept only as long as something reads them.
- *`CREATE INDEX` vs `CONCURRENTLY`:* plain blocks writes while it builds (fine on small tables);
  `CONCURRENTLY` doesn't, but can't run in a transaction and may leave an INVALID index if it fails.

## 106. S6: staging on Railway, as code (18 Dec 2026)

Files: `.railway/railway.ts`, `infra/railway/STAGING_RUNBOOK.md` (every command, in order),
`backend/gigssy/workers/schema_gate.py`. Decision (owner, 18 Dec): Railway Postgres 16 in Singapore.

| Piece | Where it runs | Why |
|---|---|---|
| `alembic upgrade head` | API **pre-deploy**, once per deploy, new image | fails -> deploy stops, old copies keep serving |
| `/readyz` health check | Railway, during and after the deploy | new copy gets traffic only when DB answers and schema is current |
| Worker schema gate | worker start-up, up to 10 min | a new worker never handles events before the migration |
| Secrets | Railway dashboard only; `preserve()` in the file | the file is in git; secrets never are |

**Commands you run** (full list in the runbook): `npm install -g @railway/cli`, `railway login`,
`railway link`, `railway config plan`, `railway config apply`. Plan before apply, every time.

**Interview points**
- *Infrastructure as code:* services, branch, health check and domains are in git, reviewed like code, and
  `plan` shows the difference before anything changes. Clicking in a dashboard leaves no history.
- *Migrations before code (expand / contract):* run the migration first, then start new code. Old copies keep
  running on the new schema during the deploy, so a migration only adds (columns, tables), never renames or drops
  in the same release.
- *Exactly one migrator:* two copies running `alembic upgrade` at once can both try the same DDL. One place
  runs it (pre-deploy); everything else waits for it.
- *Liveness vs readiness:* `/healthz` = the process is alive; `/readyz` = it can do real work (DB + schema).
  Railway's check keeps running after deploy and restarts a failing copy, but a restart can't fix a down database.
- *Private networking:* the database has no public address; API and worker reach it at `postgres.railway.internal`.
  Smaller attack surface, no egress cost.
- *Same region:* one request makes several queries; Singapore to Mumbai and back on each would add up.
- *Backups are only real once restored:* S6 is done only after a restore into a new service has been checked.
- *Secrets in config:* generated or typed once in the host, never in git, never in chat; the app names a
  missing variable but never prints its value.

## 107. S7: general rate limits in Redis (18 Dec 2026)

`backend/gigssy/shared/rate_limit.py`, `REDIS_URL`, Redis in `docker-compose.yml` (port **6380**) and
`.railway/railway.ts`. New package `redis` 8.2.1 (in `uv.lock`).

| Who | Limit per minute | Counted by |
|---|---|---|
| Signed in, job feed / search `GET /v1/jobs` | 60 | user |
| Signed in, other reads | 120 | user |
| Signed in, writes (POST / PUT / PATCH / DELETE) | 30 | user |
| Staff, `/admin/*` | 300 | user |
| Sign-up, password and code endpoints `/v1/auth/*` | 60 | IP |
| Anything else without a token | 600 | IP |
| `/healthz`, `/readyz`, payment and KYC webhooks, CORS preflight | none | - |

Over the limit: `429` `RATE_LIMITED` + `Retry-After: <seconds>`. The app shows "You're going a bit fast..."
(en, hi, kn, te; the last three are drafts for the native-speaker review). The one-time-code and login limits
still live in Postgres and still work without Redis.

**Run it locally**
```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle; docker compose up -d redis
```
Then `REDIS_URL=redis://localhost:6380/0` in `backend/.env` and restart the API. Without `REDIS_URL` there are no
general limits (fine locally; production refuses to start without it). **Not 6379:** on this PC that port is another
project's Redis (`ll-redis`).

**Interview points**
- *Why Redis, not memory?* Each API copy would count on its own: 2 copies = double the limit, 10 copies = 10x. One
  shared counter makes the limit true for the whole service.
- *Fixed window, atomic:* `INCR` + `EXPIRE` in one Lua script, so two copies can't both "start" a window, and
  Redis' clock ends it, so the copies' clocks don't matter. Trade-off: up to 2x the limit across a window edge.
  Sliding window or token bucket are smoother, cost more per request.
- *Fail open:* if Redis is down, requests pass and the limiter pauses for 30 s (no timeout on every request).
  An availability feature must not become the outage. Abuse that matters (codes, logins, money) has its own
  limits in Postgres.
- *Per user, not per IP:* Indian mobile networks put thousands of phones behind one IP (carrier-grade NAT). A
  per-IP limit for signed-in users would block innocent people; IP limits are only for callers without a token.
- *Don't limit health checks and webhooks:* a 429 on `/readyz` makes the host restart a healthy API; a 429 on a
  payment webhook delays a paid unlock. Those are protected by signatures, not counts.
- *Where in the stack:* inside CORS (the console can read the 429), inside the request log (every 429 has an id).

## 108. S8: `/v1/meta` cached, cleared on admin changes, `ETag` (18 Dec 2026)

`backend/gigssy/shared/meta_cache.py`. Every app start called `/v1/meta`, which ran 3 queries (cities, categories with
the price in force, plan settings) for data that changes maybe once a week. Now:

| What | How |
|---|---|
| Where it is kept | Redis key `meta:catalog:<migration head>`, shared by every API copy (same `REDIS_URL` as S7) |
| How long | 60 s at most (a price an admin *scheduled* starts by itself; it shows within a minute) |
| Cleared by | `POST /admin/v1/prices`, `.../prices/cancel-scheduled`, `POST/PATCH /admin/v1/categories`, `PATCH /admin/v1/plan` |
| Cities | change only by migration; the key has the migration head, so a deploy starts empty |
| Redis down / no `REDIS_URL` | read the database, as before (30 s pause after an error); never a failed request |
| Phone | sends `If-None-Match`; unchanged = `304` with no body (`app/src/api/client.ts`, public GETs only, memory only) |
| Console | the browser does the same by itself (`Cache-Control: public, no-cache`) |

Not cached, on purpose: anything per person (addresses, KYC, money, plan status, the feed).

**Check it yourself** (API running, PowerShell):
```powershell
$r = Invoke-WebRequest http://localhost:8000/v1/meta; $r.Headers.ETag
```
Why: shows the tag. Then send it back:
```powershell
Invoke-WebRequest http://localhost:8000/v1/meta -Headers @{"If-None-Match"=$r.Headers.ETag} -SkipHttpErrorCheck | Select-Object StatusCode
```
Why: `304` = nothing was downloaded. (Windows PowerShell 5.1 has no `-SkipHttpErrorCheck`; there the 304 shows as an error, which still proves it.)

**Interview points**
- *Cache-aside:* read the cache; on a miss read the database and fill the cache. Simple, and the database stays the truth.
- *Invalidation:* delete the key on every admin write, so the change shows at once on **every** copy (an in-memory cache
  per copy could only be cleared on the copy that took the request). The short expiry is the safety net for anything
  that changes without a request: scheduled prices, a missed delete while Redis was down.
- *Delete, don't update, on write:* writing the new value races with a slow reader writing the old one back; deleting
  lets the next reader fill it from the database.
- *Versioned key:* putting the migration head in the key means a deploy never serves a shape the new code doesn't expect.
- *ETag vs expiry:* `Cache-Control: no-cache` means "always ask, but you may reuse what you have if I say 304". The phone
  still asks every time, so a price change is never hidden, yet the answer is a few bytes instead of 130 cities.
- *Strong tag from the content:* SHA-256 of the body with sorted keys, so two copies give the same tag for the same data.
- *What never to cache:* per-person data and anything about money or permissions. A stale gig list is a nuisance; a stale
  "you have paid" is a bug.
- *Tests never use Redis:* `tests/conftest.py` sets `REDIS_URL=""`, so the suite can't be rate-limited or read a stale
  cached category after changing a row by SQL.

## 109. S9: safe retries (18 Dec 2026)

Three findings from the scale audit, one theme: a retry or a slow vendor must never do harm.

| Finding | Fix | File |
|---|---|---|
| D12: a retry of `POST /v1/jobs` could post the gig twice and alert everyone twice | `Idempotency-Key` header, stored in `ops.idempotency_keys` in the **same transaction** as the gig | `shared/idempotency.py`, `jobs/application/use_cases.py` `PostJob` |
| D9: the payment webhook ran database work on the event loop | the work runs on a worker thread (`anyio.to_thread.run_sync`); the KYC webhook had the same problem and got the same fix | `payments/api/router.py`, `trust/api/router.py` |
| D13: the Razorpay client had no timeout and no breaker | session with a default timeout (3 s connect, 10 s read) + every SDK call through `CircuitBreaker("razorpay")` | `payments/infra/wiring.py`, `shared/resilience.py` `Guarded` |

**The app side:** `app/jobs/new.tsx` already kept one key per post screen, but made a new one after *any* error. Now it
keeps the key after a lost answer (no network, timeout, 429, 5xx): that is exactly when the gig may already exist. Only a
real rejection (422 etc.) makes the next tap a new post. Same key, changed form after the first one went through:
`422 IDEMPOTENCY_KEY_REUSED`, "Your gig may already be posted. Check My Posts before posting again."

**See it yourself** (local Docker DB at `0023`, as for every test run):
```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\backend; .venv\Scripts\activate; python -m pytest -q tests/test_safe_retries.py
```
Why: 9 tests, among them two API copies racing with one key against the real database: one gig, one `JobPosted` row.

**Interview points**
- *Idempotency key:* the client names the action ("this tap"), so the server can tell "same action again" from "new
  action that looks the same". Retrying is only safe when the server can tell the two apart.
- *Same transaction, not a cache:* the key row commits with the gig. If the gig rolls back, the key does too, so a retry
  can't find a key for a gig that doesn't exist, or miss one for a gig that does.
- *The race:* two copies insert the same `(user_id, key)` primary key; Postgres makes the second `INSERT` wait until the
  first transaction ends, then `ON CONFLICT DO NOTHING` tells it to replay. No lock table, no `SELECT` then `INSERT` gap.
- *Request hash:* same key + different body is a client bug; answering with the old gig would hide it, so `422`.
- *Keep the key on transient errors only:* a timeout means "maybe it happened". A 422 means "it didn't".
- *Why the event loop matters:* one `async def` that does a blocking query freezes every request and chat socket in that
  process until it returns. Sync work goes in `def` routes (FastAPI uses a thread pool) or `to_thread`.
- *Timeouts first, then a breaker:* a timeout bounds one call; a breaker stops piling 30 threads onto a gateway that is
  down, fails fast (503 + `Retry-After`) and sends one trial call after 30 s (closed, open, half-open).
- *The SDK sets no timeout* (checked in razorpay-python's `client.py`): it calls `session.get/post`, so a session with a
  default covers every call without changing the adapter.

**Found and fixed on 22 Dec: reconciliation could starve.** The 15-minute job that asks Razorpay "was this order paid?"
read only the 100 **oldest** unpaid orders. Orders still waiting (under 24 h) stay at the front, so with 100 of them no
newer order was ever checked: a person who paid, whose webhook was lost, waited up to a day for the unlock. Found
because a test failed with 115 leftover test orders in the local DB. Now it pages through **all** of them oldest first,
with a keyset cursor `(created_at, id) > (last one)`, up to 2,000 per run, and logs `reconcile_stopped_early` if
there are more (`payments/application/unlocks.py` `Reconcile`).
- *Interview point, starvation:* "take the first N" plus "items that stay" = the rest are never reached. Page past them,
  or sort by "last checked".
- *Keyset, not OFFSET:* rows change status while the job runs; an offset would skip or repeat them, a cursor on
  `(created_at, id)` can't. The `id` breaks ties between orders made in the same microsecond.

## 110. S10 tools: load test, ready for staging (22 Dec 2026)

The tools are written and tried locally; **the real run waits for staging** (S6). Two commands:

| Tool | What it does |
|---|---|
| `python -m gigssy.seed_load_users --users 200 --posters 10 --gigs 300` | fake users `+91900003xxxx` ("Load test 0001"...), one password you type; the first 10 are ID verified (audit row says "not a real review") and post 300 gigs around Bengaluru. **Refuses production.** |
| `python -m gigssy.loadtest --base-url https://api.staging.gigssy.com --users 200 --minutes 5` | sign-in, then each user scrolls the feed every 2-4 s, opens gigs, and 20 hold chat sockets with pings; prints p50 / p95 / p99 and PASS when the feed p95 is under 300 ms with no 5xx. **Refuses any address but staging or this PC.** |

**On staging, in order** (after S6):
```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\backend; railway ssh --service api
```
then inside: `python -m gigssy.seed_load_users --users 200 --posters 10 --gigs 300` (asks for a password and "yes").
Why on the server: the database is only on Railway's private network.
```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\backend; .venv\Scripts\activate; python -m gigssy.loadtest --base-url https://api.staging.gigssy.com --users 200 --minutes 5 --json load-200.json
```
Why from your PC: that is the real path (internet, Railway's edge, HTTPS), like a phone. Then raise `--users`
(400, 800) until p95 passes 300 ms: that number is the answer for section 3 of the plan.

**Local smoke run (22 Dec 2026, one PC, local DB, 20 users, 1 minute, 10 chat sockets):** sign-in p95 177 ms
(Argon2), feed p95 53 ms, job details p95 32 ms, chat ping p95 36 ms, 0 errors. These say the tool works, **not** what
staging can take.

**Interview points**
- *Why pace sign-in:* one load machine is one IP, and the API allows 60 sign-ins a minute per IP (S7). Faster would
  only measure the limiter. Real sign-in rushes come from many IPs.
- *Think time:* a real person loads the feed every few seconds, not in a tight loop. Load without think time measures
  something no user does and hits the per-user limits.
- *p95, not average:* the average hides the slow tail; 1 in 20 people waiting a second is what they complain about.
- *Measure from outside:* timing inside the server misses TLS, the edge proxy and the network the phone sees.
- *Never on production, never real people:* fake users in a fixed phone range, tools that refuse the production host,
  and gigs that expire by themselves.
- *Found:* on Windows `localhost` costs about 2 s per new socket (IPv6 tried first). Use `127.0.0.1` locally.

## 111. Mobile screens audit (22 Dec 2026)

Every screen in `app/app/` was read against the backend and the installed libraries. The main finds:

| Problem | Cause | Fix |
|---|---|---|
| No chat message could be sent | `client_msg_id` was `makeIdempotencyKey()` text; the server parses a UUID | `src/lib/uuid.ts` `makeUuid()` |
| "From gallery" did nothing on Android 12 and older | asked for storage permissions that `app.json` blocks, so always refused | `pickPhoto` asks only for the camera |
| Endless "Loading" after the session ended on a pushed page | the tabs' `<Redirect>` runs only when a tab is on screen; signed-out queries stay pending | `useSessionGate` in the root layout |
| Sender saw their own hidden number | the ack has no text, so the typed text was cached and the server's masked copy dropped as a duplicate | the server's copy replaces it |
| Refresh spinner dropped down by itself | `isRefetching` is also true for polls | `usePullRefresh` |
| One tap withdrew for good; paid unlock offered on a cancelled gig | the job page had its own status rules | same `trackerView` and question as the applications page |

**Interview points**
- *How did 583 green tests miss a broken chat?* The test mocked the id generator, so it only proved "sends whatever the
  mock returns". Mock the network, not the value whose format the server checks. The test now checks the UUID shape.
- *Two ids, two jobs:* the `Idempotency-Key` header is free text; `client_msg_id` is a typed column. Same purpose
  (safe retries), different contract. TypeScript sees both as `string`, so it can't catch the mix-up.
- *Is `Math.random` fine for a UUID?* Here yes: it only has to differ from this sender's other messages. Never for tokens.
- *Ask for the fewest permissions:* the system photo picker runs outside the app and hands over one photo.
- *The server's copy wins:* an optimistic row is a placeholder; replace it when the real one arrives.

## 112. Maps M0 + M1: audit and architecture (22 Dec 2026)

Design only; no code yet. Details: `docs/MAPS_PLAN.md`, `docs/MAPS_ARCHITECTURE.md`.

**Interview points**

- *Why does the route request take a job id and not a destination?* The server looks up the pin itself, so it can check
  who may see the address, and nobody can use our paid key as a free routing service.
- *Why a fixed grid for worker clusters?* If clusters followed the requested box, someone could move the edge a little,
  subtract the two counts and find one person. Fixed cells, a minimum of 3 and count bands stop that.
- *How do you change a privacy rule safely?* Owner decision: the address becomes visible before payment. Old gigs keep the
  promise their client was given (a start date in the settings), texts and policy change first, and a new field
  `address_visible` is added instead of changing `address_revealed`, because installed apps read that one as "paid".
- *Why snap a job's position on the map and not add a random offset?* Random offsets average out over many requests. Snapping
  always gives the same answer. Distances must use the snapped point too, or three distances give the place away.
- *Straight-line or road distance?* PostGIS gives straight-line, good for "nearby". Road distance and time come only from
  the routing provider, and the app labels them differently.
- *Why limit provider calls to 3 at once?* The API has 10 threads. A slow vendor could hold them all and stop sign-in and chat.

## 113. Maps M3, API part: address search (22 Dec 2026)

`GET /v1/geocoding/autocomplete?q=` gives up to 5 addresses in India; `GET /v1/geocoding/reverse?lat=&lng=` gives the
address at a pin. Code: `backend/gigssy/modules/maps/`; only `infra/graphhopper.py` knows the vendor.

**Interview points**

- *Why send searches through our API and not straight from the phone?* The key would be readable inside the app. Our API
  also checks sign-in, limits each user and can switch vendor without a new app release.
- *Ports and adapters in one example:* the use case knows only `GeocodingProvider` (`search`, `reverse`). GraphHopper is one
  adapter, "none" is another, and the tests use a third.
- *Why is a search never retried but a reverse lookup is?* While typing, the next letter replaces the search anyway.
- *Bulkhead:* `CallSlots` lets a vendor hold at most 3 of the 10 API threads. Timeouts limit how long one call waits;
  the bulkhead limits how many wait at once. You need both.
- *Why translate every vendor error?* An open circuit breaker used to mean "payments are busy" for the whole API. The maps
  adapter turns it into `MAPS_UNAVAILABLE`, so an address outage never looks like a payment problem.
- *Why `raise ... from None`?* The original network error can carry the request URL, and the key is in that URL.

## 114. Maps M2: the map in the app (22 Dec 2026)

MapLibre draws the map, MapTiler serves the OpenStreetMap tiles. `src/components/maps/MapScreen.tsx` is the one map every
screen will use; `src/lib/mapKit.ts` is the one place that loads MapLibre. Developer page: Profile > "Map check (dev)"
(`app/map-check.tsx`, not in store builds).

**See it on a phone:** put the MapTiler style address in `app/.env` (`EXPO_PUBLIC_MAP_STYLE_URL`), make a dev build
(`eas init` first, section on `eas init` above), run `npx expo start --dev-client`, open Profile > Map check.

**Interview points**

- *Why does Expo Go not work any more for maps?* A native library is compiled code inside the app. Expo Go is somebody else's
  finished app without MapLibre, so we need our own development build. JavaScript changes still reload live in it.
- *Why ask for the native module before `require`?* MapLibre's first line throws when its native half is missing, and in React
  Native an error while loading a module closes the app. Asking first turns a crash into "this version can't draw a map".
- *Is the MapTiler key a secret?* No. Every map key inside an app can be read out of it. So we limit what it can do (allowed
  user agent, spending limit at MapTiler) and keep it out of git and logs. GraphHopper's key is different: it stays on the server.
- *Why a timer for missing tiles?* The library reports a broken style, not missing tiles. "Not fully drawn after 15 seconds"
  is something we can measure ourselves.
- *Why does a retry change the React `key`?* A new key makes React throw away the old native map and build a new one.

## 115. Maps M3: choosing where the gig is (22 Dec 2026)

Post a gig > step 2 > "Choose on map". The pin stays in the middle, the map moves under it, and the sheet at the bottom names
the address. Files: `src/components/PlacePicker.tsx`, `src/components/maps/LocationSearch.tsx`, `src/lib/addresses.ts`.

**Interview points**

- *Debounce and cancel, why both?* Debounce (400 ms) saves requests while typing. Cancelling stops a race: a slow answer for
  "ind" must not overwrite the answer for "indiranagar".
- *Graceful degradation:* our API first, then the phone's own search, then the bare pin. If all fail, the message gives the real
  reason, because "nothing found" would be untrue.
- *What did real data teach us that mocks could not?* The nearest known object to a pin is often a shop, so a home would have been
  called "Cafe Coffee Day". A fake answers what you expect; try the real service early.
- *Stable sort:* places within 50 km come first, but inside each group the vendor's ranking stays, because Python's sort is stable.
- *Data minimisation:* search sends the position rounded to about 1 km. It ranks results just as well.

## 116. Maps M4: how many workers are around (22 Dec 2026)

A client opens "See workers near you" and sees circles such as `5+`. The hard part is not drawing them, it is
making sure nobody can work out where one worker is.

**Path:** map stops -> `mapQuery()` rounds the box -> `GET /v1/maps/clusters` -> `cells_in()` picks whole squares ->
one SQL query -> `worker_area()` turns a count into a band and the middle of the square -> `ClusterLayer` draws it.

**Interview points**
- *Why a fixed grid and not k-means or clusters inside the requested box?* If the box shapes the groups, someone can slide
  its edge and compare counts until one person drops out. A fixed square is always counted whole.
- *Why bands and a minimum of 3?* k-anonymity: a group must be big enough to hide in. Exact numbers could be subtracted.
- *Why the middle of the square, not the average?* An average moves when one person moves, and so gives them away.
- *Why is the SQL box wider than asked?* `geography` box edges are great circles, not straight lines on the map, so points near
  the edge fall outside. The wide box only feeds the GiST index; the row and column test decides. A test fails without it.
- *How was it made fast?* `EXPLAIN ANALYZE` with 50,000 rows showed the blocks table scanned once per worker, because the
  subquery named the outer row. An uncorrelated `NOT IN` ran once: city view from 0.8-1.6 s to about 0.25 s. (The check
  was removed later that day, see the last point.)
- *Why does the cache skip some viewers?* A viewer who may be counted gets a different answer. Theirs is
  never stored or read from the shared copy.
- *Why raise the privacy notice version?* The alert spot got a second purpose. Under the DPDP Act people are told first, so only
  workers who accepted the new notice are counted.

- *Why are blocked people still counted?* Leaving them out was the first design, and it leaked: block someone, watch a circle
  shrink, and you know their area. An anonymous count must not depend on anything the viewer can switch.

## 117. Maps M5: gigs on the map, without giving the address away (22 Dec 2026)

Workers switch Find work from List to Map. From afar a circle counts gigs; from zoom 14 a circle is a spot, and a tap lists
its gigs. The place shown is never the exact one.

**The attack (trilateration).** The feed accepts any `lat`/`lng`. Ask from three places, draw three circles with the
returned distances, and they cross at the client's door. Rounding to 0.1 km does not help much, and hiding the number
does not help at all while other answers still depend on the pin:

| What leaked | How |
|---|---|
| `distance_km` | three circles |
| `radius_km` filter | move until the gig drops out of the list: that is the edge of a circle |
| Sort order | which of two gigs is nearer |
| `next_cursor` | base64 is not encryption: it held the unrounded distance in metres |

**The fix.** One function, `approximate()`, moves the pin to the middle of a fixed square about 550 m wide, and everything above uses it.

**Interview points**
- *Why a fixed point and not a random shift?* Random noise averages out after enough requests. A fixed point gives the
  same answer for ever.
- *How do you test "nothing leaks"?* Move the pin inside its square and compare every answer a stranger can get: feeds from
  12 places with 3 radii, cursors, map at 5 zooms, gig page. All must stay equal. Putting the exact pin back in the
  distance or in the radius makes the test fail.
- *Two radius checks in the SQL?* The first uses the stored pin with 500 m extra, so the GiST index works. The second, on the
  approximate point, decides. An index can't be used on a computed point without a new index.
- *Why one filter text for list and map?* Copies drift. `_FINDABLE` holds "open, not over, not blocked, category, words" once.
- *How do modules stay apart?* Maps defines the port `JobMapReader`; the composition root answers it with the jobs module.
- *Why no cache?* Measured first: 6-100 ms with 50,000 gigs. A cache would add stale gigs and a rule for blocked people.

## 118. Maps M6a: the address before the unlock (22 Dec 2026)

ID-verified workers can see a gig's exact address before paying, but only on gigs posted after a start date, because
earlier clients were promised a private address. `ADDRESS_VISIBLE_FROM` is empty, so nothing changes until the owner sets it.

**The trap.** Installed apps read `address_revealed: true` as "this contact is paid" and skip the payment. Reusing that field
would have made every unlock free. So it keeps its meaning and a new field, `address_visible`, says whether the address is shown.

**Interview points**
- *Why a date and not on/off?* On/off would also open old gigs. Comparing the date with `created_at` keeps each client's promise
  without a new column. A date without a time zone stops the start-up: 09:00 UTC and 09:00 IST are 5.5 hours apart.
- *Why does the server say why the address is hidden?* The app can then say "verify your ID" instead of guessing. A blocked worker
  gets the ordinary answer, because telling them would reveal the block.
- *Why count views in Postgres and not Redis?* Our rate limiter fails open: when Redis is down, requests pass. That is right for load,
  wrong for a limit that protects homes.
- *Race condition:* eight parallel requests could each read "59 so far" and all pass. `pg_advisory_xact_lock` per worker makes
  them queue; a test fires 24 at once with a limit of 5 and gets exactly 5.
- *Why no new table?* `ops.audit_log` already has an index on `(entity_type, entity_id, created_at)`. With the worker as the entity it
  answers "this worker, last 24 hours", and the same row is the audit record.
- *Edge case:* accepting the only worker fills the gig, so "open gigs only" would hide the address from the person hired. The rule
  therefore follows the hired worker until the gig is finished, and the daily limit does not count against their own job.
- *Feature flag and wording:* the text must be true in both states. The form follows the planned date, the gig page follows that gig.

## 119. Maps M6b: the way to a gig (22 Dec 2026)

A worker who may see a gig's address also sees the way: a small map, kilometres by road, minutes by car, and Navigate.

Flow: `RoutePreview` -> `POST /v1/maps/routes` -> `MapsServices.route_to_job` -> **jobs: may this person see the place?** ->
GraphHopper -> line, distance, time.

**Interview points**
- *Why send `job_id` and not a destination?* With free coordinates, anyone signed in could use our paid key as their routing service.
  The server knows the place, so the client can't choose it and can't learn it when it is locked.
- *Why check the rule before the provider call?* A refused caller costs nothing, and the refusal can't leak a distance.
- *Why POST for something that only reads?* The worker's position is in the body. URLs end up in access logs and proxies.
- *Same rule twice?* No: `destination_for` calls the gig page's `job_detail`. Two copies of a privacy rule drift apart.
- *"No road" is not a breakdown.* The provider answers 400 for a point in the sea and also for our own mistakes. We read the error kind:
  no road = 422 for the user; anything else = logged for us. The circuit breaker counts only timeouts and 5xx.
- *Separate circuit breakers* for routes and address search: one failing must not switch off the other.
- *Undocumented behaviour:* the docs don't list the "no road" errors, so we asked the live service once and wrote tests in that shape.
- *Graceful degradation:* no map, no provider or no permission each still leaves the address and Navigate, a plain link to the phone's maps app.
- *Asking for permission:* only after a tap that needs it. Opening a gig never shows a permission question.

## 120. Maps M7: a shared budget for a paid service (22 Dec 2026)

**Problem:** GraphHopper sells us 1 request per second and 500 credits a day for ALL users. Per-user limits don't protect that: 100 polite
users can still use it up by noon. And each API copy counting alone would allow the limit once per copy.

**What we built** (`maps/infra/allowance.py`)
- *One Lua script in Redis* checks the day's credits, takes a turn and pays, in one step. Two API copies can't both take the last credit.
- *Turns instead of a counter:* Redis stores when the next call may start. A new call takes that moment and moves it on by one second.
  The caller waits exactly that long, or is refused at once when the wait is too long.
- *Shares of the day:* search stops at 70 %, lookup at 85 %, routes at 95 %. The phone can search by itself; it can't draw a route.
- *Order:* circuit breaker first, then pay, then call. A provider that is down costs no credits. Our own "busy" is raised outside the breaker,
  or our limit would look like a provider outage.
- *Redis down = calls pass.* A limiter must not take the feature down. The console then says "not counted", never 0.

**Interview questions**
- *Why Lua and not GET then INCR?* Between the two commands another copy can read the same number (a race). Redis runs a script as one step.
- *Whose clock?* Redis' own (`TIME`), so API servers with different clocks can't disagree.
- *Why tenths of a credit?* A search costs 0.3. Adding 0.3 many times drifts in floating point; whole numbers don't.
- *Fail open or fail closed?* Open here, because the worst case is a refused call or a used-up day. For money or login attempts: closed.
- *Why is the answer cache off?* The provider's terms allow keeping answers on the phone and say nothing about servers. Ask first.

## 120. Redesign step 1: colours and fonts, and the "Before you start" page (22 Dec 2026)

Step 1 changes only tokens: terracotta `#C2521D` for the main action, a warmer page, Anek Latin headings, the same values on the web.
"Before you start" (`app/terms.tsx`) is the first page rebuilt to its board.

**Interview points**
- *How can one edit restyle every screen?* Screens use names (`colors.amber`, `fonts.display`), never hex values. Only the token's value changed.
- *Why a new `onPrimary` token?* White on terracotta is 4.6:1; navy on it would fail. Naming "text on the main colour" means the
  next colour change can't leave unreadable text behind. A test calculates the contrast of every pair we draw text with.
- *Why not one shared token file for app and web?* The app needs a TypeScript object, the web needs CSS variables. A generator is more
  machinery than 15 values deserve, so a test compares the two files instead and fails when they drift.
- *Why does the box start empty when the design shows it ticked?* Consent must be a clear, active choice (DPDP Act). A pre-ticked box is not one.
- *Same endpoint, same rule:* the page still sends the version the person saw, and the server refuses an old one (`TERMS_OUTDATED`).
- *A dashed line on one side of a box* does not draw on phones, so a fully dashed box is clipped to its top edge.

## 121. Redesign step 2: shared building blocks (22 Dec 2026)

Changed once in `app/src/ui`, seen on every screen: Button, Badge, Avatar, empty and error pages. New: `TicketDivider`, `SkeletonList`.

**Interview points**
- *Why shared parts before screens?* About 60 buttons show a spinner. Fixing "the busy button is only a dot" in `Button` fixed all of them, with no screen edited.
- *Skeleton or spinner?* A skeleton only helps when its shape is the shape that will arrive. So lists of gig cards get it and forms keep the spinner.
- *Why does it move?* On a slow network a still grey box looks like a crash. It runs on the native thread, stops when the page closes,
  and stays still for people who turned motion off.
- *Accessibility:* a screen reader hears one "Finding gigs near you", not nine empty boxes. The tear line and icon tiles are skipped.
- *Avatar colour from the name:* a small hash picks the pair, so nothing is stored and a person looks the same on every page.
  The colour never means anything; the initials and the written name do the work.
- *Trade-off:* the ticket's cut-outs are page-coloured circles, not real holes. Cheap on slow phones, but the card must sit on the paper background.

## 122. Redesign step 3: tab bar, header, role switch (22 Dec 2026)

The bar follows the side: Jobs, Applied, (Nearby), Chat, Profile for work; My gigs, (Post), Chat, Profile for help. This replaces the
"same four tabs for everyone" choice of section 92. `RoleSwitch` sits in the header of both home tabs.

**Interview points**
- *Why is the middle circle a button and not a tab?* Post opens a form, which is not a place you stay. A screen reader should say "button", not "tab 3 of 5".
- *Why is Nearby not a screen of its own?* It is the Jobs page with `?view=map`, so search, category and location are shared, and the list keeps its state.
- *One source of truth for "list or map":* it is in the address, not in component state, because two places (the bar and the page) can change it.
- *An alert can open the other side's tab.* `useSide()` on focus picks that side, so the bar never shows tabs that don't include the open page.
- *Android and raised buttons:* a child that sticks out of its parent gets no touches there, so the circle is a sibling placed over the bar, with a higher elevation.
- *Why no Insights tab yet?* There is no performance page or API. A tab that leads nowhere, or to made-up numbers, costs more trust than a missing tab.
- *Bug a real-router test caught:* the library's tab switch reuses the route params from before the press. A mocked navigator would never have shown it.

## 123. Redesign step 4.2: jobs feed and job card (22 Dec 2026)

**Interview points**
- *Why does the category row scroll away?* Logo, switch, search, row and title together fill half of a small phone. Only the search stays; the rest is the list's
  header (`ListHeaderComponent`), so whole cards fit.
- *Which categories get a tile?* There are too many for one row. The person's own skills come first, then the server's order, 10 at most. The picked one is always added, or a
  filter would be on with nothing showing it.
- *"Today" by whose clock?* The Indian day, not the phone's and not UTC: 18:30 UTC is already tomorrow in India. The function takes `now`, so a test can stand on that border.
- *Why not copy the design's pay and start-time filters?* The API pages through gigs on the server. Filtering only the loaded page in the app would say "no gigs" while page 2 has some.
- *A list cuts off what sticks out of it.* The row and the card shadows go to the screen edge, so the list itself is full width and the padding is inside it.

## 124. Redesign step 4.3: the gig page (22 Dec 2026)

**Interview points**
- *A page that draws its own header* must draw it in every state. Turning the shared header off would have left the loading and error states without a back button,
  so both show `AppHeader`, and a test checks each one.
- *Back with no history:* a notification can open the page first. `canGoBack()` decides: go back, or replace with the jobs list. A dead back button closes the app on Android.
- *Why does only the top bar stay, not the whole hero?* The panel is about 200 px. Pinned, it would leave half a small phone for the gig itself.
- *Two pieces, one surface:* the pinned bar is flat and the panel is a gradient. They only join without a line if the gradient runs straight down, so its top edge is one colour.
- *Numbers the design shows but the API doesn't have* ("12 gigs posted") are left out. A made-up number about a person is worse than none.
- *Redesign without risk:* no request, rule or button condition changed, so the older tests of this page still had to pass. One changed, for the new wording of the pay line.

## 125. Redesign step 4.4: the apply sheet (22 Dec 2026)

**Interview points**
- *Why a second tap to apply?* Applying is one per gig and tells the client at once. The sheet shows the gig, the note and the cost first; opening it sends nothing.
- *Can the sheet be closed while sending?* No. The request can't be called back, so closing would look like cancelling. The request times out after 15 seconds, so nobody gets stuck.
- *Two kinds of failure, two places:* no internet keeps the form and the same retry key; a refusal ("paused for now") replaces the form, because sending again can't help.
- *One sentence for the price:* "How this gig works" and the sheet call the same `unlockLine()`, so price, plan and open-address wording can't disagree.
- *Test leak:* `jest.clearAllMocks()` keeps unused `mockResolvedValueOnce` answers. One wrong test made two later tests fail, so fix the first failure first.

## 126. Redesign step 4.5: the unlock screen (22 Dec 2026)

**Interview points**
- *After checkout, who says the payment worked?* Our server, not the phone. The app asks for the order every 2 seconds for 30 seconds; the server learns it from the signed webhook.
- *Why does the Pay button disappear while waiting?* "No answer yet" is not "failed". A Pay button there invites a second payment. The page offers only "Check again", on the same order.
- *And if someone does pay twice?* One live order per application, and a second captured payment is refunded. The screen's promise is only allowed because the server keeps it.
- *Don't promise what you don't know:* the design says "Pay with UPI", but the person picks UPI or card inside Razorpay, so the button says what they get instead.
- *Shared at the third copy:* the round back button was in two files and needed in a third, so it became `RoundButton`. Two copies can be chance; three are a part.

### 127. Redesign step 4.6: applicants page, and finishing a gig in the right order

- **Why its own page?** Choosing a person is the client's main job. A page can be opened straight from My
  gigs or an alert, and the gig page stays short.
- **Two requests for one tap.** "Mark done" sends each no-show first, then `complete`. The other order
  can't work: completing closes the applications, and a no-show needs an unlocked one. If a request fails,
  we stop, show the error and reload; recorded no-shows leave the list, so a retry only sends the rest.
- **Nobody came?** Then the gig is not done. The button is off, and the text says to mark no-shows on the
  Applicants page, which opens the gig for someone else.
- **One `Sheet` component.** Apply, cancel and mark done share the keyboard, safe-area and closing rules.
- **Debugging story: "Failed to download remote update".** The PC answered, but in 14 to 23 s; the phone
  gives up at 10 s. Timing the request with `curl`, then the fingerprint alone (17 s), found the cause.
  *Interview:* measure each part before changing one; "works on the PC" doesn't mean "in time".
- **Flaky test.** It passed alone and failed on a busy PC. The page was right and the wait was too short, so
  the wait changed and not the check. Proved by running the suite twice at once.

### 128. Redesign step 4.7: post a gig, and paying for a boost safely

- **Tiles and search together.** Five common categories are one tap; the other sixteen stay behind "All
  categories". If the server closes one of the five, the next category takes its tile.
- **The review is the worker's view.** The client checks the same ticket a worker reads, so a wrong area or
  pay is seen before it is public. Facts the app can't know are not shown: the design said "within 5 km",
  but each worker chooses their own alert distance.
- **One pay button.** Choosing (radio cards) and paying (button) are separate taps. After a payment the
  choice is cleared; otherwise the button would offer the other boost where "pay" just was.
- **"Boost after publishing" is only navigation.** The gig must exist before an order can name it, and the
  person sees the price before paying. *Interview:* never hide a payment behind a switch.

### 129. Redesign step 4.8: applications, and rating one person at a time

- **Where state lives.** The rating form is made new for each person (`key={rateeId}`), so an error can't
  move to the next one. The stars and comments live one level up, so switching between workers keeps them.
- **An answer is not always a success.** "Window closed" and "already rated" both take the person off the
  list, like a sent rating does. The old screen then thanked them. Now the result carries its own text and
  a `sent` flag, and only a sent rating says thanks. *Interview:* "done" and "worked" are two facts.
- **A failing test found a design fault.** It expected one "1 to 5" sentence and found two. The screen
  repeated itself, so the screen changed: the line under the stars turns red and is read out.
- **No invented data.** The design shows pay and the unlock price; the list endpoint doesn't send them, so
  they wait for step 6.

### 130. Redesign step 4.9: chat list, chat and alerts

- **Days are Indian days.** Messages are stored in UTC. `withDays` groups them by IST date, so 00:30 IST
  starts a new day although UTC is still on the day before. The list is newest first (inverted), so the
  day line comes *after* the oldest message of its day.
- **No request per row.** The chat list API sends no gig title. Asking for each gig would be 50 more
  requests (the N+1 problem), so the list leaves it out until the API sends it. The chat page asks for one.
- **Read, but still marked.** Opening Alerts marks them read, and the refetch used to remove the "New" sign
  a moment later. The page now remembers what was new when you came.
- **An icon is a claim.** `kyc_decided` is also sent for a refusal, so a green tick was wrong; it is a shield.
- **The address stays the server's decision.** The chat shows it only when the gig response contains it.

### 131. Redesign step 4.10: profile, settings, edit profile, invite and alert settings

- **A menu line must be true.** "Alerts within 5 km" is wrong when no alert spot is set, because the server
  then sends no gig alerts. `alertsSummary` checks that first. One function feeds both pages.
- **Don't guess a state.** `police_status` is "none" before a request and also while one is being checked.
  The row says "Needed for some kinds of gigs", never "Not started".
- **Name a place without sending it.** The alert spot shows its city from the list already on the phone
  (`nearestCity`). No address lookup, so the person's spot goes to nobody.
- **Read a permission without asking.** `useLocationAllowed` uses `getForegroundPermissionsAsync` (never
  `request...`) and looks again when the app comes back from the phone's settings.
- **One control, one meaning for screen readers.** The whole alert row is a `switch`; the drawn switch in it
  is hidden from them, so it isn't read twice.

## 127. Maps M8: proving it before release (22 Dec 2026)

- *Load test with maps:* fake people now also open both maps at three zooms. A kind of request that was never answered fails the test:
  a p95 of nothing is not a pass.
- *Paid calls are a separate switch* (`--provider-calls`, at most 60), so nobody spends the day's credits by accident. They use the
  test user's own gigs, because the address rule would refuse other people's.
- *Log check:* run the API, use it, then search its own log for positions, phone numbers and names. We log the route pattern
  (`/maps/clusters`), never the real address with its query.
- *Build guard:* `EXPO_PUBLIC_*` values are baked in while bundling. If the map address is missing on the build machine, nothing fails
  until a user opens a map. `app.config.ts` now stops the build there (`EAS_BUILD`), but not on a PC.

**Interview questions**
- *Why p95 and not the average?* An average hides the slow requests; p95 says what 1 in 20 people waits at least.
- *Why is a local run not enough?* No network, no second API copy, little data and other CPU. It finds slow queries, not capacity.
- *Fail at build time or at run time?* As early as someone who can fix it is looking: at build time.

### 132. Redesign step 4.11: ID check, safety, privacy, delete account, suspended

- **Ask the server before stating a status.** An "on hold" alert can be days old, so the Suspended page
  refetches `/v1/me` first and may say "Your account is active".
- **Show only what the API knows.** No reason or end date is sent for a suspension, so none is shown.
- **One hook for one process.** `useDeletion` holds the request and the undo; Privacy and Delete account
  both use it, so the two pages can't disagree.
- **Confirm big steps on their own page.** What is erased, and what stays, is written above the DELETE box.

### 133. Redesign step 4.12: sign-in pages and the first-start language page

- **A new page must pass the route guard.** `/language` was first missing from `isPublicRoute`, so the guard would have
  sent it to sign-in at once. The page's own tests passed, because they mock the router; reading the guard found it. Now the
  guard has a test for this route too.
- **Three states, not two.** `mustChoose` is `null` while storage is read, then true or false. With only true/false the
  start page would flash the wrong screen before the answer arrives.
- **If storage can't be read, don't ask every time.** The app falls back to English and goes on to sign-in.
- **A form that looks like a page must behave like one.** The password form is a mode of the sign-in page, so the phone's
  back button is caught and returns to the code form instead of closing the app.

### 134. Redesign step 5.1: admin console menu, top bar, sign-in, overview

- **One source for one fact.** The bell, the menu counts and the overview list all use the same query and `needsAttention`,
  so they can't show different numbers and only one request a minute is sent.
- **"Live" has to be earned.** The dot has three states: loading, live, can't load. A label that always said Live would hide an outage.
- **CSS: the more specific rule wins, not the later one.** The search box kept its border because
  `input:not([type]):not([type])` is more specific than a class plus `input`. Looking at the page found it; the tests can't.

### 135. Bug fix: asking for account deletion ended a suspension (23 Dec 2026)

- **One column held two facts.** `status` is either `suspended` or `deletion_pending`, so asking for deletion erased the
  suspension. The gate saw "not suspended" (a gig was posted, 201) and the undo set `active`.
- **Ask the owner of the fact.** Safety's suspension rows are the truth; Identity's status is a copy. The gate and the undo
  now ask Safety, through a function passed in by the composition root, so the modules still don't import each other.
- **Why not save the old status and put it back?** It would be stale: staff can suspend or reinstate during the 7 days.
- **Races.** The undo loads the user first, then asks Safety. If a suspension is handled in between, the user's `version`
  has changed and the save is refused with 409 (optimistic locking).
- **Test first.** Two of the three new tests failed before the fix, which proved the bug. The third protects the opposite
  case: a suspension that was lifted must not come back.

### 136. Redesign step 5.2: trust and safety pages (23 Dec 2026)

- **Choosing a person and opening their ID are two actions.** Opening writes a `pii.view` audit row, so it is a button (a
  mutation), never part of moving through the list or a query that can re-run by itself.
- **Slow answers.** Click person 1, then person 2: person 1's certificate must not appear under person 2. A ref keeps the
  last id asked for, and an answer for any other id is dropped.
- **A refresh must not swap the person.** If another reviewer decides the one on screen, the page keeps them, and the
  server answers 409. The server protects the data; the page protects the reviewer from a mistake.
- **`object-fit: contain`, not `cover`.** `cover` crops the edges, and on an ID the edges can hold the number or the signs
  of tampering.
- **Honest gaps.** The API gives only ids in three lists. Asking for every name separately is N+1 requests; the right fix
  is to add the name to the list endpoint.

### 137. Names in the staff lists without N+1 (23 Dec 2026)

- **One extra query per list, not one per row.** The endpoint collects the ids and asks once with `WHERE id = ANY(:ids)`.
  100 rows cost 2 queries, not 101.
- **Two ways to cross a module boundary.** Names come from the view `identity.public_profiles`, the one shared read model.
  Gig titles belong to Jobs, so Safety declares what it needs (`GigLabels`) and the composition root plugs Jobs in.
- **Why the view and not `identity.users`?** The view has only public columns and only active people, so a suspended
  person's name can't leak. The console shows the id instead.
- **Safe contract change.** A new field that may be null breaks no old client.

### 138. Users and jobs pages in the console (23 Dec 2026)

- **"Could not read it" is not "none".** "No suspensions or apply ban" shows only after BOTH requests succeed. If no-shows
  fail to load, the page says so: a wrong "all clear" is worse than no answer. A test covers it.
- **Dangerous actions take steps.** "Suspend…" opens a form, the form needs a reason. Cancelling a gig also asks to confirm.
  Hiding the button from reviewers is only comfort; the server checks the role again.
- **`key={userId}` resets a page.** React keeps state when only the route parameter changes, so a half-written note for one
  person could be sent about another. A new key makes React start fresh.
- **Don't promise a total you don't have.** The tab counts ignore the search text, so with a search the page says
  "2+ jobs found", not "2 of 7".
- **A failing test is not always a bug.** A one-line query hit the statement timeout because the laptop was overloaded.
  Read the error, run the test alone, then run the whole suite again without the extra load.

### 139. Orders, refunds and prices pages (23 Dec 2026)

- **Maker-checker (two-person rule).** One admin asks for a refund, a different one approves. The page hides the button on
  your own request, but the server is what refuses it: hiding a button is not security.
- **One search box, two jobs.** Typing filters the rows already loaded (instant, no request). A full user id plus Enter is a
  new server query, because the person's orders may be older than the 200 on screen. The page says it searches only the newest 200.
- **Filters belong in the address.** `?status=failed` can be shared, and Back works. State kept only in React loses both.
- **"Automatic" is a fact, not a guess.** A refund the system starts has `source = system` and no requester, so the page can
  say so. An admin's request shows the end of their id, because the API doesn't send staff names.

### 140. Charts and system pages in the console (23 Dec 2026)

- **No chart library.** Three small bar charts are about 150 lines of HTML and CSS. A library adds weight to every page load and
  its own look. Zoom, long time series or many chart types would change that answer.
- **A chart is never the only way to read a number.** The same data is one click away as a table, and one chart is one Tab stop:
  the arrow keys move from week to week. Hover only would shut out keyboard and touch users.
- **Colours are tested, not guessed.** A script checked the three series colours for colour blindness and contrast. Each series
  keeps its colour when the range changes.
- **Stack only parts of a total.** Unlock, boost and plan money add up to revenue, so they stack. Gigs and applications don't add
  up to anything, so they stand side by side.
- **Keep the old picture while loading.** `placeholderData: keepPreviousData` leaves the charts in place, dimmed, when the range
  changes, so the page doesn't jump.
- **A rate needs matching top and bottom.** This week's hires can come from last week's applications, so "hires / applications this
  week" could pass 100%. We left that number out.
- **Copy must match the code.** The design said a retry is picked up "within a minute". Ours runs at once and answers 409 with the reason
  if it fails again, so the page says that.

### 141. Public profile, forced update and permission reasons (23 Dec 2026)

- **Force an update in one place.** The server answers 426 to an old app on every request. The API client sees it once and a cover
  opens over the whole app, so no screen needs its own check. Only a good answer removes it: a 500 says nothing about the version.
- **A cover, not a route.** The pages underneath keep their state, and no link or push tap can get around it.
- **Two versions that must match.** The number sent to the server is in `client.ts`, the store's number is in `app.json`. If only one
  is raised, new installs are locked out too, so a test compares them.
- **Reason first, then the permission question.** After a refusal or two, Android stops asking and only the phone's settings help.
  So reading the permission and asking for it are separate calls, and only a button asks.
- **Skip a question that can't help.** The notification page isn't shown when push can't work on this phone or build.
- **Don't draw part of the data as all of it.** The API sends at most 50 ratings. With more than that, the star bars are left out.
- **Your own profile uses the public page.** People see exactly what others see, and there is one page to keep correct.

### 142. Gig map after the first phone look (23 Dec 2026)

The owner opened the map on a phone: it works. Three things were unclear or off, all app only.

- **Nearby button in the middle.** It was placed with `left: "50%"` inside a box with 12 px of side padding. React Native
  measures that percentage of the width without the padding, so it stood 12 px to the left. It is now a row from edge to edge that centres
  the button (`FloatingDock.tsx`); `pointerEvents="box-none"` lets touches beside it reach the tabs.
- **The filter says what it filters** (`WorkFilter.tsx`): All work, "My skills: Delivery, Tuition +1" (from the profile), then
  every category. An empty map with a filter on says so and offers "Show all work".
- **The map says more:** one gig alone shows its pay ("₹800", "₹12.5k", rounded down), the tapped circle turns dark, the list
  names the distance ("~4.7 km"), and the phone's own dot is there from the start.

**Interview points**
- *"Why did tests not catch the off-centre button?"* Jest has no layout engine: it knows styles, not pixels. Some things need a real phone.
- *"Does the distance leak the exact place?"* No. It is worked out on the phone from the approximate point the API already sent.
- *"Why is the dot allowed without asking?"* This page only opens once location is allowed; other maps still wait for the tap.

### 143. Help and disputes (23 Dec 2026)

A person reports a problem with one gig, follows the case in the app, and an admin answers it in the console.

- **The database keeps "one running case per gig".** A partial unique index (`where status <> 'resolved'`) refuses the second one, even when
  two taps arrive together. A check in code alone has a gap between looking and writing.
- **Deciding moves no money.** Refunds and no-shows have their own audited actions. One button doing both would need one transaction across
  two modules, and a failed refund would leave a case that says "paid back". The console links to the right page instead.
- **Modules stay apart.** Safety must know who took part in a gig, but it doesn't read the `jobs` tables. `composition.py` passes in a function.
- **A retry can't send a message twice.** The app makes the message id; the same id again changes nothing.
- **The other person isn't told by default.** A complaint can put someone at risk. The admin has to choose it and write separate words.
- **Nobody judges their own case.** An admin who is part of it gets 403.
- **No invented promises.** Contact and reply time are settings; empty means the app shows nothing.

**Interview points**
- *"How do you stop duplicate disputes?"* A partial unique index, and the API turns the violation into a 409 with its own code.
- *"What happens to a case when an account is deleted?"* The person's words are replaced; the decision stays as a record without them.
- *"Why is waiting time its own column?"* The queue is sorted by how long someone waits for us, not by the last change. A question from staff clears it.

### 144. Audit log and staff roles (23 Dec 2026)

Admins can read who did what, and decide who reviews.

- **Append-only is enforced by the database.** A trigger refuses UPDATE and DELETE on `ops.audit_log`, so a bug in our code can't rewrite history.
- **Paging by id, not by page number.** "Older than id 812" never repeats or skips a row while new ones arrive. OFFSET does both, and gets slower.
- **Pick the rows first, then the names.** The query takes the newest 50 ids and only then joins people, cases and gigs.
- **The export is a POST.** It writes an entry of its own ("who took a copy"), in the same transaction as the read.
- **A day is an Indian day.** 00:10 in Bengaluru is still yesterday in UTC, so the filter converts the day, not the column.
- **The console can't make admins.** Otherwise one stolen admin session could create more, or lock the real ones out. That needs access to the server.
- **Roles live inside the access token.** A removed reviewer keeps access until it expires: 15 minutes at most. Checking the database on every
  request would close the gap, at the price of one more query each time.

```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\backend; .venv\Scripts\activate; python -m gigssy.staff_role --phone 98XXXXXXXX --give admin
```
It shows which database it will change and asks before writing.

**Interview points**
- *"How do you make an audit log trustworthy?"* Written in the same transaction as the action, append-only by trigger, and exports are logged too.
- *"Keyset or offset paging?"* Keyset for a list that grows at the top; offset only when people need to jump to page 7.
- *"What is privilege escalation, and how do you limit it?"* A lower or stolen account gaining more rights. Here the strongest role is never given over HTTP.

### 145. Drafts and editing a gig (23 Dec 2026)

A client can save the post form half way, and change a posted gig until they accept someone.

- **Drafts have their own table.** `jobs.jobs` demands a title, a place and an end after the start. A draft may break all of that, and loosening
  those rules for drafts would loosen them for real gigs.
- **The whole form is one encrypted value.** It can hold a street address, and the server never searches inside a draft.
- **The phone makes the id, and saving is a PUT.** A retry after a lost answer writes the same draft again instead of a second one.
- **Publishing deletes the draft in the same transaction.** A refused post keeps the draft; a gig never leaves its draft behind.
- **The day is saved as a date.** "Tomorrow" means something else tomorrow. A day that is over comes back as today with no time, so the form asks.
- **At most 10 drafts, under a lock per person.** Two saves at once would otherwise both count nine and both be allowed.
- **Edit stops at the first accept.** From then on someone counts on the terms, and may have paid to unlock the contact.
- **Only new pay or a new time is announced**, to people still waiting. A corrected spelling isn't worth a push.
- **The audit log keeps the old and new pay and time, not the texts.** That log can never be erased, and people write personal things in them.

**Interview points**
- *"PUT, PATCH or POST?"* PUT replaces a thing whose id the caller knows (a draft). PATCH changes some fields (a gig). POST creates, so it needs an idempotency key.
- *"Two requests, one limit: how?"* Count and insert under one lock (`pg_advisory_xact_lock`), because neither sees the other's uncommitted row.
- *"A client edits while another request accepts an applicant?"* Both lock the gig's row. If the accept wins, the edit then sees one accepted person and gets 409.

### 146. Saved gigs and feed filters (23 Dec 2026)

A worker keeps a gig for later with a heart, is reminded before it starts, and narrows the feed by start time and pay.

- **The pair (person, gig) is the primary key.** Saving twice can't make two rows, so `PUT` and `DELETE` are safe to repeat.
- **The list and the map share one filter text** (`_FINDABLE` in `jobs/infra/postgres.py`). A new filter is one line there, and both agree.
- **"Today" is worked out on the server, in Indian time.** The database runs in UTC, where a gig at 1 am in Bengaluru is still "yesterday".
- **Hourly pay counts all the hours.** Otherwise a 5-hour gig at ₹150 (₹750) would lose to a fixed ₹400.
- **A filter works on the gig's approximate place only.** None of the new filters looks at the pin, so they can't be used to find a locked address.
- **The reminder remembers which start time it was for** (`reminded_for`). The 5-minute job says nothing twice, but speaks again if the client moves the start.
- **Mark and event in one transaction.** A crash between the two would lose the reminder or send it twice. `SKIP LOCKED` lets several workers run it.
- **A closed gig stays for a day.** Vanishing at once looks like a bug; "Cancelled" or "Filled" answers the question.
- **No switch that does nothing.** The design has "Only ID-verified clients", but nobody can post without that check, so the sheet says so instead.

**Interview points**
- *"How do you avoid sending a reminder twice?"* Store what was announced on the row, and change it in the transaction that writes the outbox event. The handler also skips an event id it has seen.
- *"Why not a boolean `reminded`?"* It can't tell a moved start from the old one. Keeping the time makes the rule `reminded_for IS DISTINCT FROM starts_at`.
- *"The button says 'Show 12 gigs'. An extra count query?"* No: the sheet runs the real feed query with the new filters. When the person presses the button, the list is already in the cache.

### 147. The Money page (24 Dec 2026)

A worker sees what they earned each month and ticks what they got; everybody sees what they paid Gigssy and what came back.

- **Two kinds of money, never mixed.** Gig pay goes from the client straight to the worker, so Gigssy has no proof of it: "received" is a note on the
  application (`pay_received_at`). Fees come from `payments.payments`, written only by the signed webhook. The ledger never reads the note.
- **The database refuses a tick on unfinished work.** `CHECK (pay_received_at IS NULL OR status = 'completed')`. It is safe because no status follows `completed`.
- **A free unlock has an order but no payment.** The page starts from `payments`, so plan and credit unlocks can't appear as money paid.
- **A refund is shown once it is decided.** One that staff only asked for may be rejected, so it isn't promised. One the bank refused says "Delayed".
- **Fees are less their refunds, by the month of the payment.** A January refund of a December fee lowers December, so no month goes below zero.
- **Somebody else's payment is 404, not 403.** 403 would confirm that the id exists.
- **Payments asks Jobs for gig titles through a function wired in `composition.py`,** as Safety does. No module reads another's tables for this.
- **A sum that didn't load is a dash.** ₹0 would be a false statement about money.

**Interview points**
- *"When does 31 March end?"* At 18:30 UTC. The server turns "2026-03" into two moments in Indian time and compares with `>=` and `<`, so an index can be used and no gig falls between months.
- *"Why PUT and DELETE for the tick, not a toggle?"* A toggle sent twice on a bad network undoes itself. PUT twice is still "received", and the first time is kept.
- *"Why isn't the receipt a tax invoice?"* That needs a GSTIN, a serial number and a tax split, so the shared text says it isn't one.

### 148. Coming back from DigiLocker: the return page (24 Dec 2026)

The first try with real sandbox keys showed that Cashfree refuses an app link as `redirect_url` ("should start with https"), so
`gigssy://kyc/done` could never work. Now: Cashfree -> `https://<api>/v1/kyc/return` -> `gigssy://kyc/done` -> the browser closes.

- **Two settings.** `KYC_RETURN_URL` is what Cashfree gets: our https page. `KYC_APP_LINK` is what that page opens; its default follows
  `APP_ENV` (`gigssy-dev://`, `gigssy-staging://`, `gigssy://`). For Expo Go set `exp://<PC-IP>:8081/--/kyc/done`.
- **The page opens the app by itself and also has a button,** because some phones don't open an app without a tap.
- **It fails early.** A server with `KYC_PROVIDER=cashfree` and no https `KYC_RETURN_URL` doesn't start. Locally the start call answers 503,
  the terminal names the setting, and nothing is sent to Cashfree.
- **Tests pin the mock provider in `conftest.py`.** With `KYC_PROVIDER=cashfree` in `backend/.env`, five tests failed because they used it.
- **On a phone in local dev** the page needs an https address that reaches the API (a tunnel, or Railway).
- **Check a setting's whole meaning, not only its start:** `KYC_RETURN_URL` was tested for `https://` only. A real `.env` had just the host,
  so Cashfree would have sent people to the wrong page. Now the path must be `/v1/kyc/return` too, or the API refuses to start on a server and
  the DigiLocker start answers 503 with the reason in the log. *Interview point:* one real call to the sandbox found two setup faults that 76 passing tests with a fake could not.

**Interview points**
- *"Isn't a redirect page an open redirect?"* No: the target comes from our settings, only our own app schemes are allowed, and the page reads nothing from the address.
- *"Can someone open the page to get verified?"* No. It changes nothing; the result comes only from Cashfree, by signed webhook or status call.

### 149. Console: approved, rejected and everyone (24 Dec 2026)

A review queue only shows what waits, so a decided KYC or police check vanished from the console. Now each queue has a "Decided" panel
below it, and Users lists everyone with a tab per account status.

- **The list and the documents are separate calls.** `/admin/v1/kyc/decided` sends names, the reason and who decided, never images or ID digits. Only
  opening a submission writes `pii.view`, so reading the list doesn't fill the audit log.
- **One shared part, `DecidedPanel`,** used by both pages. A page gives it the tabs, the call and the cells.
- **`/kyc/decided` is declared before `/kyc/{submission_id}`.** FastAPI takes the first route that matches; the other way round, "decided" is read as an id and answers 422.
- **Offset paging, 50 rows.** A new decision can move a row to the next page while someone reads, so the page shows each id once.

**Interview points**
- *"Offset or cursor?"* Offset is simple and fine for a few thousand rows. It gets slow deep in a big table, because the database still walks the skipped rows; then a cursor on `(decided_at, id)` with an index is better.
- *"Why sort by id too?"* Two rows can have the same time. Without a second key their order may change between pages and a row can be missed.

### 150. The day of the gig, and "I've arrived" (24 Dec 2026)

The worker's page for the day: how long until the start, the address and directions, what is next, a message, help, and one button that tells the client they are there.

- **It is a statement, not a proof.** `arrived_at` is what the worker said. The client can still record a no-show; staff see both when they decide a dispute. The texts say "says they arrived".
- **No location is asked for or stored.** Checking the position would mean asking every worker for it, and a phone inside a building is often wrong by 50 m or more. We keep one time.
- **It is not a status.** A new status `arrived` between `unlocked` and `completed` would change every place that reads `unlocked` (address, chat, refunds, no-shows). A nullable time next to it changes none.
- **The rule lives in the `Job` aggregate** (`Job.arrive`): only that worker, only with an unlocked contact, from 2 hours before the start until the end. The app repeats the hours only to decide what to show.
- **`PUT`, and the first time is kept.** A second tap on a bad network sends no second notification, because the event is recorded only when the time is first set.
- **Time and event are saved in one transaction** (outbox), so the client can't be told about an arrival that wasn't saved.
- **"Running late" passes a word, not a text.** The link says `?say=late` and the chat fills in our sentence. With free text in the link, anybody could prepare words in somebody's box.
- **The route appears only if location is already allowed.** Opening the page never asks for a permission.

**Interview points**
- *"Why not verify the arrival with GPS?"* It can be faked, it fails indoors, and it needs personal data for little gain. The person who decides is the client, who can see the worker.
- *"When is a new state better than a timestamp?"* When it changes what is allowed next. Arriving allows nothing new, so a timestamp is enough and the state machine stays small.
- *"Client and server both know '2 hours'. Isn't that duplication?"* The server decides; the app's copy only hides a button. If they differ, the server refuses with `409 ARRIVAL_CLOSED` and the app says why.

### 151. Payments go through Cashfree (24 Dec 2026)

**What changed.** The old `CashfreeGateway` was an unused draft that could not have worked. The new one is `payments/infra/cashfree.py`,
written from Cashfree's docs (API `2026-01-01`). Razorpay's adapter stays, switched off. Turn Cashfree on with `PAYMENT_GATEWAY=cashfree`.

| Setting | Meaning |
|---|---|
| `CASHFREE_PG_CLIENT_ID`, `CASHFREE_PG_CLIENT_SECRET` | the **Payment Gateway** key pair; the KYC (Secure ID) pair does not work here |
| `CASHFREE_PG_ENV` | `sandbox` (default) or `production` |
| `AUTOPAY_ENABLED` | `false` (default): the app hides auto-pay and the API refuses it |

**How it works**
- **Rupees at the edge, paise inside.** Cashfree wants `29.00`, we store `2900`. Conversion uses `Decimal`; `57.82 * 100` in floats is not 5782.
- **Our order id is the shared key.** The webhook and all of Cashfree's URLs carry it, so `gateway_order_id` = our id. `cf_order_id` is not stored.
- **The webhook signature covers a timestamp header plus the raw body**, base64, with the client secret. There is no separate webhook secret.
  The body has no event id, so we use `payment.success:<cf_payment_id>`: a repeated delivery is a duplicate.
- **`payment_session_id` opens the checkout.** It comes with a new order; for a resumed order we ask Cashfree again instead of storing it.
- **A refund can stay pending.** Then it keeps the status `approved` ("on the way"), with Cashfree's id. A worker job asks every 15 minutes.
  The ledger, the order status and the "refund issued" message wait for the real end. If Cashfree cancels it, it goes to the admins, who make a new request.
- **A refund is never sent twice.** Before sending we ask Cashfree if it already knows our refund id: the first answer may have been lost.
- **The app checkout** (`app/src/payments/checkout.ts`) opens Cashfree's own page with `payment_session_id` and waits until it closes. Closing says nothing about money:
  the screen then asks our API. Page closed or failed = "wasn't finished", never "nothing was charged", because a UPI app can still complete it. A retry asks the server for the same order again.
  The package is loaded only when its native part is in the build (Expo Go has none). Production builds use Cashfree's live page, all others the sandbox. If one setting appears twice in `.env`, the first wins.
- **The phone number goes to Cashfree** because it is required. Payments asks Identity for it only at that moment, and errors never include it.

**Interview points**
- *"Why not mark the refund done when the gateway accepts it?"* Accepted is not paid. We would tell someone their money is back, and book it, while the bank can still refuse.
- *"How do you make a retry safe when the vendor doesn't document duplicates?"* Look first, then send, with our own id and an idempotency key.
- *"How did you add a second gateway without changing the unlock logic?"* The use cases know only the `PaymentGateway` port. What only some gateways can do (auto-pay, sessions, pending refunds) are small separate ports.
- *"Why does the circuit breaker ignore a 400?"* A 400 means our request is wrong; the vendor is fine. Only timeouts, 429 and 5xx count.

### 152. Favourites, inviting them first, and comparing applicants (24 Dec 2026)

A client can invite people they rated 5 stars. Only those people see the gig for 30 minutes; then everyone nearby does. Two or three waiting applicants can be compared side by side.

- **Favourites are computed, not stored.** Finished a gig for me, and my newest rating for them is 5 stars. A lower rating later, a block or a suspension removes them with no clean-up code.
- **`public_from` is a time, not a status.** Every query that finds gigs asks "is it public by now?", so the gig opens on time even if the worker is down. Only the alerts wait for the worker.
- **`announced` makes the alerts go out once.** The worker sets it and records `JobPosted` in one transaction (outbox), so a crash can't lose the alert or repeat it.
- **Hidden means 404 everywhere**: feed, map, gig page, save and apply. One place that forgets the rule leaks the gig, so the rule is one shared SQL condition and one test checks every way in.
- **People who aren't favourites are left out silently.** The list may be a day old in a draft; failing the whole post for that would be worse.
- **A gig that starts within the hour is public at once.** Half an hour of silence could leave it empty.
- **Compare shows only what the client could already see.** Green marks the highest number; nobody is green when all are equal, and "New" is not a low rating.

**Interview points**
- *"Why not a status `invite_only`?"* Then something must flip it, and if that job fails the gig stays hidden. A time needs nobody to act.
- *"How do you make sure a hidden row stays hidden?"* One condition reused by all queries, and a test that goes through every endpoint as a stranger.
- *"Why compute favourites on each request?"* The source of truth is the ratings. A copy must be kept in step; the query only reads one client's own gigs.

### 153. Your performance, a monthly goal, and when you can work (24 Dec 2026)

Three new pages: "Your performance" (my work / my hiring), "Your goal" (goal, weeks in a row, badges) and "When can you work?" (free today, usual week, a break).

- **The numbers are computed on each request.** Only the goal and the availability are stored. A gig that changes, a withdrawn no-show or a new rating is right at once, with no counters to repair.
- **Weeks and months are Indian.** `date_trunc('week', completed_at AT TIME ZONE 'Asia/Kolkata')`: in UTC, a gig finished at 3 am on Monday would land in the week before.
- **Last month is compared up to the same day and time.** A half month against a full one always looks bad.
- **The median, not the average**, for "time to the first applicant" and "time to fill": one gig that waited four days would spoil an average.
- **Each module answers for its own data.** Jobs asks Reviews for ratings and Safety for no-shows through functions set in `composition.py`; no module reads another's tables.
- **A date, not a switch, for "available today".** `free_on = 2026-12-24` stops being true at midnight by itself. A yes/no column would need a nightly job, and would lie whenever that job failed.
- **The usual week is a 21-bit number** (7 days x 3 parts). 0 means any time, so people who never open the page get every alert as before.
- **Availability only narrows the new-gig alerts.** Applying, chat, invitations and news about your own gigs don't change.
- **The green dot is only the person's own word.** The app never guesses "busy".

**Interview points**
- *"Why not store the statistics?"* One person has few gigs, so counting is fast and never wrong. Store them when the query gets slow, and measure first.
- *"How do you expire a daily flag without a cron job?"* Store the date it is valid for and compare it with today.
- *"Why a bitmask?"* It is small, fixed and always read as a whole. If we had to search "who can work on Friday evening", a table or an array with an index would be better.

### 154. The last admin pages: health, boosts, growth, feedback, fraud signals, settings (24 Dec 2026)

Six pages in the console and one new tile ("Paid for unlocks today").

- **Reports only read.** Boosts, Growth and Fraud signals are SQL over several modules' tables, in `admin/infra`, like the weekly metrics. Changes still go through the module that owns the data: hiding a rating is Reviews, dismissing a signal is Safety.
- **A signal blocks nobody.** It is computed on each request from what already happened (pay-outside reports by two or more people, no-shows after an unlock, cancelling after workers paid). Only a dismissal is stored, with its time: something newer brings the signal back.
- **Hiding is a decision on the rating, not a delete.** `ratings.moderation` is empty, `kept`, `comment_hidden` or `hidden`. The words are never edited, and an admin can change the decision. Hiding a whole rating sends an event, so the average is worked out again.
- **Nobody judges their own case.** The API refuses (403) an admin who is part of the rating or the signal.
- **System health shows only what we measure**: database time, worker heartbeat, waiting and failed events. For outside services it says "set up", "test mode" or "not set up", because we don't call them from the page. There is no uptime number: nobody records one.
- **Settings is read-only.** The app and the terms promise the same numbers (72 hours to rate, 7 days' pause). Changing one in the console would make the other two lie.
- **An unfinished month has no "came back" number.** It shows a dash, not 0%.

**Interview points**
- *"How do you detect fraud without punishing honest people?"* Rules find patterns, a person decides, the decision and its reason are in the audit log.
- *"Why a status column and not DELETE for a bad review?"* It can be undone, it proves what was there, and the average is always recomputed from the same rows.
- *"What is a cohort table?"* People grouped by the month they joined, and the share that was active in each later month. It shows whether the product keeps people, which a growing total hides.

### 155. Three plans instead of a fee per contact (24 Dec 2026)

A worker now needs an active plan to **apply**. Looking at gigs is free, and so is opening the contact after being accepted.
The fee per contact, the free-unlock credits and the switch between the two models are gone. Plan: `docs/SUBSCRIPTION_BUILD_GUIDE.md`.

| Plan | Days | Price | GST inside |
|---|---|---|---|
| 1 month | 30 | ₹59 | ₹9.00 |
| 6 months | 182 | ₹299 | ₹45.61 |
| 1 year | 365 | ₹529 | ₹80.69 |

A new account gets 30 free days. An invite gives both people 30 days when the new person's ID is approved, at most 12 rewards a year.

- **The migration `0032_plan_options` changes settings, not history.** Old orders, payments, refunds, ledger and credit rows stay: they are the accounts.
- **GST is taken out of the price, not added.** `price * rate / (100 + rate)`, rounded half up in whole paise. The console repeats the sum to show "You keep".
- **The plan is checked last**, after the gig's own rules and the ID check. Nobody is sent to pay for a gig they can't have.
- **Contact stays free after the plan ends.** The person had a plan when applying; asking again after "accepted" would be a trap.
- **Paying early loses nothing.** New days start when the last ones end.

**Problems found while building**
- Two quick taps on different plans could return the other plan's checkout. The order now has to match the chosen plan.
- Money paid on an order that a newer one replaced could be missed if the webhook was lost. The reconciliation job now looks at those too, one day back.
- Two approvals at the same moment could both pass the limit of 12. The inviter's row is locked while counting.

**Interview points**
- *"Why keep rows for a feature you removed?"* Refunds, tax and disputes need them. Remove the code that creates them, keep the code that reads them.
- *"Why check access when applying and not when opening the contact?"* Charge before the promise, not after it.
- *"How do you stop two transactions both seeing 11 of 12?"* `SELECT ... FOR UPDATE` on the inviter: the second waits, then counts 12.
- *"A test passes alone and fails with others: what do you do?"* Find out why first. Here five page tests ran out of time because six heavy jobs ran at once; alone all 275 pass.

### 156. A refunded plan takes its days back (24 Dec 2026)

Before, a person could get their money back and keep the plan. Now a **full** refund removes the days that were not used yet. Migration `0033_plan_refunds`.

- **It happens when the money has gone back**, not when an admin asks. A refund that the bank refuses must not cost someone their plan.
- **Used days stay used, and later days move forward.** Refund plan A after 10 of 30 days, with plan B booked behind it: B starts today and keeps all its days. Free days stay.
- **A part refund is goodwill** and changes no days. If the rest is refunded later, the days go then.
- **The row is marked, not deleted** (`plan_grants.refunded_at`), so staff can see what happened. The person's message says until when they can apply.

**Two bugs found on the way**
- Someone paid twice and got the extra payment back: the order said "refunded" although the first payment still counted. An order is now judged by all its money.
- A second payment that arrived after a refund was kept, without days. It now goes back too, and extra payments are booked in the ledger before their refund.

**Interview points**
- *"Why not calculate access from the rows each time?"* One stored end date is a fast, clear answer when applying. The price is that every change must move it under a row lock.
- *"What makes taking days back safe to repeat?"* The row is marked in the same transaction as the refund. A second run finds no unmarked row and does nothing.

### 157. A gig falls through: the other side is told (28 Dec 2026)

Found by the audit of 26 Dec: cancelling a gig, or a hired worker withdrawing, told nobody. Before
24 Dec the refund message told the worker by accident; since contacts are free there is no refund.

- `JobCancelled` now also carries `hired_freelancer_ids`, `waiting_freelancer_ids`, `starts_at`.
  Hired (accepted or contact open): "will not take place. Please don't go there". Waiting: "your
  application is closed". It covers a cancel by the client, by staff and by a deleted account.
- `ApplicationWithdrawn` tells the client only when the worker held a place (`held_slot`).
- The app opens the gig, or the list of applicants so the client can accept somebody else.
- No migration: `notify.inbox.type` is plain text. Tests: `test_cancel_withdraw_notices.py`.

**Interview points**
- *Why add fields to the event and not look the people up in the handler?* When the handler runs,
  every application already says `cancelled`: who was hired is known only at the moment of the change.
- *Why is adding fields safe?* It is additive: old events without them simply notify nobody.
- *Why isn't the reason shown?* A staff reason ("fake post") is for the audit log, not for users.
- *What if the event is delivered twice?* The inbox is unique per person and event, so one message.

### 158. How a gig ends, a boost paid twice, a lost sign-in answer (28 Dec 2026)

The other five bugs of the 26 Dec audit. No migration and no change in the API contract.

- **Credit.** Marking done completes everybody hired, `accepted` or `unlocked`. Opening the contact
  became free on 24 Dec, so it says nothing about who worked. The same workers can now be a no-show.
- **When.** Done before the start: `409 GIG_NOT_STARTED`. A client's cancel after the end of a gig
  with hired people: `409 GIG_OVER`. Staff can still cancel. A deleted client's worked gig is
  completed, not cancelled.
- **Forgotten gigs.** The worker process runs `CompleteForgottenJobs` every 15 minutes: hired people,
  ended more than 24 hours ago (`AUTO_DONE_AFTER`) -> completed, and both sides are asked to rate.
- **"In progress"** is worked out from the clock (full gig, start passed) in the app
  (`jobStatusInfo`) and in the admin query (`_ADMIN_STATUS_SQL`). The row stays `filled`.
- **Boost.** A second payment on a paid order, or a late one while the same boost runs, is refunded.
- **Refresh.** An old refresh token is accepted again for 10 minutes, as long as the token that
  replaced it was never used. Otherwise it is theft, as before: the whole family is signed out.

**Interview points**
- *Why isn't "in progress" stored?* A stored state needs a job that flips it on time, and `in_progress`
  can't go back to `open`, so a no-show could no longer reopen the place for a replacement.
- *Why 24 hours before closing by itself?* The client needs time to say who didn't come; the worker
  should not lose credit because the client forgot.
- *How does the server tell a retry from a stolen token?* By whether the newer token was used. If the
  app got the answer, it uses the new one; the old one coming back after that can only be a copy.
- *What is the risk?* A thief has at most 10 minutes with a copied old token, and when the real app
  comes back later with its own token, that reuse signs both out.
- *Why an advisory lock?* A retry touches two rows of the family. Two row locks taken in a different
  order can deadlock; one lock per family can't.
- *Why refund the payment and not the order?* The order stays paid (its boost runs); only the extra
  payment goes back.

## 159. DigiLocker KYC with a face check (28 Dec 2026)

**The problem.** "Logged in to DigiLocker" was treated as "Aadhaar verified". Nobody compared a face, the reviewer
saw no name, and one Aadhaar could verify any number of accounts.

**The flow now.**

1. The app takes a selfie (`kyc_selfie`) and calls `POST /v1/kyc/hosted/start` with its id.
2. The person shares their Aadhaar on Cashfree's page.
3. A webhook or the app's status check makes the server ask Cashfree: status -> document -> liveness -> face match
   (`infra/kyc_providers.py`). Each step runs only if the one before it passed, so a refused person costs no more paid calls.
4. `decide_hosted` refuses clear failures. Everything else goes to a reviewer with both photos, the name and the scores.
5. `approval_blockers()` refuses an approval that lacks evidence; the console only shows what the server enforces.

**Files.** Rules `trust/domain/models.py`; steps `trust/application/use_cases.py`; Cashfree `trust/infra/kyc_providers.py`;
migration `0034_kyc_identity`; name lock `identity/domain/models.py`; app `app/(auth)/kyc.tsx`; console `KycQueuePage.tsx`, `kyc/RemoveVerification.tsx`.

**Interview points.**

- *Why check on the server when the button is already disabled?* A button is a hint. Anyone with a staff token can call the API, so the rule lives in the domain and the console repeats it.
- *How do you find the same Aadhaar twice without storing it?* An HMAC of last 4, name, date of birth and gender with a server secret. A plain hash could be guessed by trying values; a keyed one can't without the key.
- *Why a unique index as well as a check in code?* Two reviewers can approve at the same moment and both pass the check. The partial unique index (`WHERE status = 'approved'`) lets only one commit.
- *What does the check do when Cashfree is down?* It fails closed: a busy service is asked again, an unusable answer becomes `error`, and `error` can never be approved.
- *Why store "18 or older" and not the date of birth?* Data minimisation (DPDP): keep the answer you need, not the data behind it.
- *Why close abandoned checks?* Deletion starts at the decision. A check nobody finishes has no decision, so its selfie would have stayed for ever.

## 160. Excel reports, full contact details for admins, police checks off (29 Dec 2026)

**The problem.** If something happens after a gig, the owner must be able to say who was involved and hand over the
records. The console showed only the last digits of a phone number and had no download except two small CSV lists.

**What changed.**

1. *Users*: an admin sees the whole phone number, the email and "Name on ID" (from DigiLocker). A reviewer still sees `+91 ••••••3210`.
2. *Excel reports* (`/admin/excel`): 13 reports (jobs per month, users, jobs, applications, payments, refunds, ID checks, reports,
   disputes, no-shows, suspensions, ratings, monthly summary) and "everything", with dates, status, city and category. "Download records" on a person's page gives every sheet for that person.
3. *Police checks* are off: `POLICE_CHECKS_ENABLED=false`. Screens are gone from the app and console; the tables and old rows stay.

**Files.** `admin/infra/excel_data.py` (columns and SQL), `admin/infra/excel.py` (workbook, limit, audit), `admin/api/excel_router.py`;
`identity/infra/account_extras.py` (contacts); console `ExcelReportsPage.tsx`, `pages/excel/logic.ts`, `components/DownloadExcel.tsx`, `ExcelLink.tsx`.

**Interview points.**

- *Why POST for a download?* It writes an audit row, so it isn't a safe, repeatable GET, and filters (a person's id) stay out of the address, browser history and proxy logs.
- *Why write the audit row in the same transaction?* Either both happen or neither: no file leaves without a record of who took it.
- *What is formula injection?* A person named `=HYPERLINK(...)` becomes a live formula when staff open the file. Every text is written with `write_string`, so Excel shows it as text.
- *Why a row limit?* The workbook is built in memory. A limit with a clear message ("choose fewer days") beats a server that dies for everybody.
- *Phone numbers are encrypted: how can you search by email?* A keyed hash (HMAC) is stored next to the encrypted value. The same address gives the same hash, so whole addresses match and parts don't.
- *Why switch police checks off instead of deleting them?* Rows that say who was cleared are evidence, and a policy can come back. One setting on the server decides, so old app versions follow it too.

## 161. Two events, one person: the update that got lost (29 Dec 2026)

**The bug.** A client marks a gig done and rates the worker. The worker process handles `JobCompleted` and `RatingSubmitted` in two
threads; both read the same `identity.users` row and both save it. The `version` column lets only the first save win. The second got a
`Conflict`, the relay took that for a bug in our code, and moved the event to dead letters after one try. The rating never reached the average.

**The fix.** `StaleWrite` is its own kind of `Conflict`. `is_transient_db()` in `workers/relay.py` counts it as "try again", so the handler reads the new row and saves on top of it.

**Interview points.**

- *Optimistic or pessimistic lock?* Optimistic: nobody waits, the loser is told. It only works if somebody retries, and here nobody did.
- *Why not retry every `Conflict`?* "Rating already submitted" stays true for ever. Retry what can change by itself, park what can't.
- *Why is a second run safe?* The handler recomputes the average from all ratings instead of adding one, so running it twice gives the same answer.
- *Why did 1,112 tests miss it?* They run handlers one after another. It took the real worker with real threads, which is what an end-to-end test is for.

## 162. Telling people about the ID check early (29 Dec 2026)

**The problem.** The server always refused posting and applying without a verified ID, but the app said so late: a client
filled in three steps, tapped Publish, and only then heard about the ID. After "Do this later" no home page mentioned it again.

**What changed (app only).**

| File | What it does |
|---|---|
| `src/lib/idCheck.ts` | One rule: verified or unknown = say nothing; else `none`, `in_review` or `rejected`. Asks the server again each time the page is shown |
| `src/components/IdCheckCard.tsx` | The reminder on Jobs and My gigs |
| `src/components/PostIdGate.tsx`, `app/jobs/new.tsx` | The page before the gig form; the form can still be written and kept as a draft |
| `app/(auth)/kyc.tsx` | A new answer refreshes `/v1/me`, so the rest of the app follows |
| `src/state/RoleContext.tsx` | No side saved on this phone: an account with one role opens on it. Signing out forgets the side |

**Interview points.**

- *Why check in the app if the server checks?* The app's check is help, the server's check is the rule. Anyone can change an app, so the server still answers `KYC_REQUIRED`.
- *What if the app can't reach the server?* Unknown is not "no": it shows no reminder and blocks nothing; the server decides at the end.
- *Why decide once whether to show the form?* If the ID answer changed while someone was typing, the form would disappear with their words. An open form stays open.
- *Two copies of one fact.* The ID page and `/v1/me` are two cached answers. When one changes, the other must be asked again, or the screens disagree.
- *Why forget the side on sign-out?* It was saved per phone, not per person: the next account would open on the last person's side.

## 163. Why we check your ID, and the way back to the gig (29 Dec 2026)

**What changed (app only).**

| File | What it does |
|---|---|
| `app/why-id.tsx` | Says why, what is collected, who sees it, how long photos stay, and that a badge is not a promise. Then the ID page |
| `src/lib/idReturn.ts` | Remembers the gig (or draft) the person left for the ID check: 7 days, on the phone |
| `app/(auth)/kyc.tsx` | Once approved: "Back to the gig" or "Continue with your gig", offered once |
| `src/auth/SessionContext.tsx` | Signing out forgets it |

**Interview points.**

- *Why not just press Back?* The gig is under the ID page only while the app runs. Android may close it while DigiLocker is open, and staff may decide hours later. So the address is saved, and Back is used only when the page is still there.
- *Why `dismissTo` and not `push`?* `push` opens a second copy: an empty form over the one with the person's words. `dismissTo` goes back to the open page, or opens it if it isn't there.
- *Why check the saved address against a pattern?* Whatever decides where the app goes next must be a short list of our own pages, never any text that happens to be stored.
- *Why explain before asking?* Consent only counts if the person knows what it is for. It is also where most people leave a sign-up, so skipping must be easy.

**Checked:** app tests 955 passed; tsc, lint and the Android bundle clean. Not on a phone.

## 164. Temporary: which IP does our server call out from? (29 Dec 2026)

MSG91 answers error 418 when the caller's IP is not on its allowed list. `GET /internal/diagnostics/outbound-ip`
asks `api.ipify.org` from inside the server, returns the address and logs it (`outbound_ip`). Admins only.
Files: `admin/infra/outbound_ip.py`, `admin/api/diagnostics_router.py`, one line in `main.py`, `tests/test_outbound_ip.py`. Delete all four after use.

**Interview points.**

- *Why must the server ask, and not my PC?* Each machine leaves its network through its own address. My browser would show my home IP.
- *Why is a signed-in admin needed for something so small?* An open endpoint that makes our server call another site can be called in a loop by anyone, and it tells strangers about our network.
- *Why check that the answer is an IP?* It comes from another company. An error page must become a clean 503, never be passed on.
- *Inbound or outbound?* The web address people open is inbound. Allowed lists look at outbound, and on a cloud host that can change unless you pay for a fixed one.

## 165. Phone codes with the MSG91 widget (29 Dec 2026)

Until now codes only went by email. The MSG91 OTP widget texts a code from the app itself. It is **off** until its keys are set.
Built, removed and built again the same day: the first try had no widget id and token in `app/.env`, so the app quietly stayed on email. The app now warns about that in development.

**The way of a code.** (1) The app asks MSG91 to text a code (`sendOTP`). (2) The person types it, MSG91 checks it (`verifyOTP`) and gives
the app a token. (3) The app sends the token to `POST /v1/auth/otp/widget`. (4) Our server asks MSG91 which number the token proves,
compares it with the number the app named, and answers with one of our own one-time codes. (5) The app signs in or signs up with that code.
"Send a new code" is MSG91's `retryOTP` for the same request (its answer is a **new** request id). If MSG91 refuses it, or 5 minutes have passed, a fresh `sendOTP` starts.

**Sign-up sends two codes (owner, 29 Dec).** One by SMS (MSG91 makes it) and one by email (we make it), so the two numbers differ; either one is enough.
The app asks MSG91 about the typed code first; if MSG91 says it is wrong, our server checks it as the emailed code. If only one of the two could be sent, the page names only that one.
Someone who used the emailed code has an unproved phone (`phone_verified` false), as with email sign-up before. Sign-in with a code still uses one channel.

**DLT.** MSG91's help says the widget may text without our own DLT registration while it uses MSG91's default template and sender. That text has no Gigssy name.
Our own template needs DLT. The code passes no channel to `retryOTP`, because the default setup wants none.

| File | What it does |
|---|---|
| `app/src/auth/phoneWidget.ts` | Talks to MSG91's package (`@msg91comm/sendotp-react-native` 3.2.0) and swaps the token; keeps each step for "try again" |
| `app/src/auth/SessionContext.tsx`, `src/api/queries.ts`, `src/config/env.ts` | Use the widget when the server allows it and this build has its ids; else as before |
| `identity/application/use_cases.py` `SwapWidgetToken` | Token -> our own code, only for the same phone |
| `identity/infra/adapters.py` `Msg91WidgetVerifier` | The call to MSG91 (`verifyAccessToken`), over IPv4 |
| `identity/api/router.py` | The new endpoint; sign-up takes `code_channel` ("sms": the code proves the phone) |

**Switching it on.** MSG91 panel, OTP -> Widget: Mobile Integration **on**, Invisible OTP and captcha **off**, OTP length **6**.
`backend/.env`: `MSG91_WIDGET=true` (and `MSG91_AUTH_KEY`). `app/.env`: `EXPO_PUBLIC_MSG91_WIDGET_ID` and `EXPO_PUBLIC_MSG91_WIDGET_TOKEN`.
Restart both. The package's native part is only for features we don't use; without it the SDK falls back to `fetch`, so an older development build should do.

**What stays on email:** "forgot password" and the web deletion page. An account made by email sign-up never proved its number, so a
phone code does not open it (`PHONE_TAKEN`): those people sign in with their password.

**Interview points.**

- *Why not trust the app when MSG91 says "success"?* The app runs on someone else's phone and can be changed. Only our server's own question to MSG91 counts.
- *Why compare the numbers?* A token proves **a** number. Without the check I could verify my own phone and open your account with it.
- *Why swap it for our own code?* Sign-in and sign-up already know how to take a code: 5 minutes, one use, limits. One new door in front of old, tested rooms; no new table.
- *Why no retry on the server?* MSG91 accepts a token once. After a lost answer, a second try could only say "already used".
- *Is the widget token a secret?* No, it is inside every installed app. The auth key is a secret and stays on the server. Because anyone can read the widget token, set MSG91's own sending limits: the widget's texts do not pass our "3 codes in 10 minutes".
- *Why "try again later" and not "wrong code" for a bad key?* The person typed the right code. Blaming them hides our mistake.
- *Why not send the same number to both?* MSG91 makes the SMS code and never shows it to us. Sending our own code by SMS needs our own DLT template.
- *Why ask MSG91 first and our server second?* The app can't tell which code was typed. A lost connection stops there and is never read as "wrong code".
- *Why does a resend get its own call?* A retry keeps MSG91's own count of tries for that request, and the widget's settings decide how it is sent.

## 166. A check that ended early, and the photo rule on the server (29 Dec 2026)

**What changed.** Migration `0035_kyc_end_reason` adds one column, `trust.kyc_submissions.end_reason`.

| File | What it does |
|---|---|
| `trust/domain/models.py` | `EndReason`: cancelled, expired, abandoned (a day passed), replaced (a newer check took over) |
| `trust/infra/kyc_providers.py` | Cashfree `CONSENT_DENIED` = cancelled; `EXPIRED`, `url_expired`, `session_expired` = expired |
| `trust/api/router.py` | `GET /v1/kyc/status` also sends `ended_reason`, only when the person can start again |
| `app/app/(auth)/kyc.tsx` | Says what happened, above the two ways to verify |
| `identity/domain/models.py` | `profile_complete` = real name + city + **photo** |
| `app/app/onboarding.tsx` | Somebody sent back only for a photo keeps their role, skills and side of the app |

**Interview points.**

- *Why a separate column and not new statuses?* Every query, index and screen that reads `status` keeps working. The reason is a detail of one status, and a CHECK makes sure it is only used there.
- *Why are old rows left empty?* We don't know why they ended. An empty value that says "unknown" is better than a guess.
- *Why keep "replaced" in the table but not send it?* It helps when reading the data, but the person did it themselves, so there is nothing to tell them.
- *Why put the photo rule on the server when the app already asked?* A rule only in the app is a suggestion: an old version or another client can skip it.
- *What does a new rule do to people who joined before it?* They go through the profile page once more. That page started from empty answers, so saving would have replaced their role and skills. A stricter rule always needs a check of the path for existing people.

**Checked:** backend 1120 passed, 8 skipped (Redis on 6380 off); app 963; console 275; ruff, mypy, import rules, tsc, lint and the Android bundle clean. Migration run up, down and up on a copy. Not on a phone, not against the real Cashfree.

## 167. Testing the ID check against the real sandbox (29 Dec 2026)

**What was learned.** A Cashfree link lives 10 minutes. Closing the page leaves it `PENDING`; only the "Deny" button gives `CONSENT_DENIED`. The sandbox opens the real DigiLocker.

**Interview points.**

- *Why test against the real sandbox when a simulated provider passes?* A simulation only knows what we believed when we wrote it. It had a clean "cancelled"; real people mostly just close the page, and nobody reports that.
- *Why does the return page need a public https address in development?* The provider accepts only https, and the phone's browser must be able to open it. A tunnel gives the PC such an address for as long as it runs.
- *Why ask the provider for the status as well as listening for its webhook?* A webhook can be late, lost, or unable to reach a PC. Asking gives the same answer, so the flow works without it.

## 168. The public website, and `web/` split in two (29 Dec 2026)

**What changed.** `web/` held the public site and the staff console in one project. Now `admin/` is the console and `website/` is the public site. Each has its own packages, tests, Dockerfile and CI file.

| File in `website/` | What it does |
|---|---|
| `src/meta.ts` | Reads `/v1/meta` and checks each field; a missing one is left out |
| `src/LiveData.tsx` | Categories, plans and support contact, with loading, error and empty states |
| `src/HomePage.tsx`, `PricingPage.tsx`, `HelpPage.tsx`, `RefundsPage.tsx`, `SafetyPrivacyPage.tsx` | The pages |
| `src/pageInfo.ts` | Title, description and canonical link of each page |
| `src/styles/public.css` | The website's styles, each rule under `.public-site` (a test checks it) |
| `public/` | Favicon, share image, `robots.txt`, `sitemap.xml` |

**Interview points.**

- *Why two projects?* Visitors no longer download the console's code (the website is 83 kB of zipped JavaScript, the console 140 kB), the two can be released separately, and the console can have its own address. The cost: `tokens.css` and the logo exist twice. An app test compares both copies with the app's colours.
- *Why check the `/v1/meta` answer in the browser?* The contract types it as a free object, so TypeScript can't promise anything. Checking at the edge means the pages only handle clean data.
- *Why is a price never written in the page?* An admin can change it in the console. A copy in the page would be wrong the same day.
- *What was the bug the test found?* The error box used the same query hook as its list. When a query has failed, each new user of it asks again. So the box appeared, asked, was replaced by "Loading", failed, and appeared again. One component should own the request and hand down the retry.
- *Why are `VITE_` settings needed at build time?* Vite writes them into the JavaScript files. nginx only serves those files, so a setting given when it starts comes too late.
- *Why are the share tags fixed in `index.html`?* WhatsApp and similar apps don't run JavaScript, so they only see the tags in the file.

## 168. Password first on the sign-in page (29 Dec 2026)

**What changed:** the sign-in page now opens on "mobile or email + password", with "Forgot password?" under
it. Before, it opened on "send me a code". The code form still exists, one tap away.

**Interview Q: Why send the reset code to the email when the person typed a phone number?**
A reset code gives full control of an account, so it may only go to an address the owner has proven. With
email sign-up the email is proven and the phone number is only typed. If that number had a typo, a stranger
would receive the reset code and could take the account.

**Interview Q: Why doesn't "Forgot password" say "no such account"?**
Then anyone could test numbers and emails to find out who uses Gigssy. The answer is the same either way.

**Interview Q: Why are the SMS code and the email code different?**
MSG91's widget makes and checks the SMS code itself, so our server never knows it. We make the email code.
Each code also proves only the place it was sent to, so the server knows whether the phone or the email is real.

## 169. Ten people apply at once: the connection pool deadlock (30 Dec 2026)

**What happened.** The API works on 10 requests at a time and has 12 database connections. A first application held three,
one inside the other: the locked gig, the plan check (which makes the free-days row), and the sign-up date that row needs.
Ten at once took 10, then the last 2, and then everybody waited for a third. After 10 s all of them got a 500.
The rule "pool larger than the number of threads" (section 96) is only safe while a request needs at most two.

**The fix** (`ApplyToJob` in `modules/jobs/application/use_cases.py`):
1. Read the gig in a short transaction and close it.
2. Ask the other modules (profile, blocks, category, plan) while holding nothing.
3. Lock the gig, check again that it is visible and open and that this person hasn't applied, then save.

`Job.ensure_can_apply` holds the gig's own rules, so step 2 still answers "gig is full" before "choose a plan".

**Interview points**
- *What is a pool deadlock?* Every thread holds one connection and waits for another; nobody finishes, so nobody gives one back.
- *Why not just a bigger pool?* It moves the limit and uses up Postgres connections. Holding fewer at once removes the cause.
- *Why check the gig twice?* It can fill between the first look and the lock. The first check gives a quick answer; the one under the lock keeps the data right.
- *Why did all the tests pass?* They sent one request at a time. This only shows with as many first-time applicants as threads.

## 170. A suspension that really counts (30 Dec 2026)

**Before.** The access token carries the roles. A suspended admin could sign in again, get a token with `admin` in it and open
the staff pages. A suspended client could still accept applicants and chat: only posting, editing and applying asked.

**Now**
- `shared/auth.py::current_staff` asks the database for the staff roles that count right now (`identity.staff_roles`). Ordinary requests cost nothing extra.
- Signing in stays possible: a suspended person needs the app to read that they are suspended and to reach support.
- `AcceptByApplication` refuses when the client or the worker is suspended; `SendMessage` refuses a suspended sender.
- A suspended worker can't open a contact, and an open one closes: `SeeAddress` now decides for unlocked workers too, so the gig page and the route agree. `JobPano.read` asks for the entrance photo.

**Interview points**
- *Why not trust the token?* A JWT is a snapshot. It is fine for "who is this", not for "may this person still do this" where the harm is large.
- *Why ask Safety and not read `users.status`?* The status is a copy that arrives with an event, and a pending deletion replaces it.
- *Why doesn't the automatic hide count for staff?* Three reports from anybody cause it. A safety feature must not become a way to lock the admins out.
- *Why refuse suspending yourself?* The last admin could lock everybody out of the console.
- *Why hide the address on the server and not in the app?* An old app version would still show whatever it is sent.
- *Why must "suspended" and "reinstated" share an aggregate id?* An outbox only promises order inside one aggregate. With two ids, the lift could be handled first and the person stayed suspended.
- *Why not delete the unlock?* The suspension may be a mistake or end by itself; hiding while reading needs no undo.
- *Why "can't be hired right now" and not "suspended"?* The client doesn't need to know; the suspension may be a mistake.

## 171. The website on the live API, with a city map (30 Dec 2026)

**What changed.** `website/` builds call the Railway API unless `VITE_API_BASE_URL` says otherwise. The home page draws every open city
from `GET /v1/meta` as a dot (`CityMap.tsx`) and searches them (`cities.ts`). New pages: for clients, for workers, cities.
The contact email is in `contact.ts`; one set in the API wins.
`WhatIsGigssy.tsx` explains the words "gig" and "Gigssy" right after the first screen: a new name has to say what it is before it says why it is good.
The site speaks four languages without a library: `t("English sentence")` looks the sentence up in `words.ts`.

**Interview points**
- *Why did the API answer in curl but not in the page?* CORS is enforced by the browser: the API must name the page's origin in `Access-Control-Allow-Origin`. curl doesn't check it.
- *Why not `*`?* A short list means that only our own sites can read answers in a browser. It is no replacement for sign-in: other programs ignore CORS.
- *Why not send `/v1` through the website's server and skip CORS?* The API would see one address for all visitors, and its limits per IP would hit everybody together.
- *Why is the API address in the build and not a setting on the server?* The site is plain files; Vite writes `VITE_*` into them. A change needs a new build, and nothing secret may go there.
- *Why is the email in the code?* Contact details must show when the API is down; that is when people need them.
- *Why is the English sentence the key?* The page stays readable, and TypeScript refuses a sentence that is not in the table. The cost: changing the English text means changing the key too.
- *How do you catch a bad translation without knowing the language?* A test checks the script of every text and that `{n}` and `[link]` are still in it. Meaning still needs a native reader.
- *Why are the legal pages not translated?* A wrong word there changes what people agree to.
- *Why does a shared link carry `?lang=`?* The person who opens it should read the language it was sent in.
- *Why does an unknown path need a server rule?* `/cities` is not a file. The host must answer with `index.html`, then React Router picks the page.

## 172. Hired count, unknown users and quick "not found" (30 Dec 2026)

**What changed.** Three bugs from the end-to-end test of the admin console.
1. `Job.filled_slots` also counts completed applications (`FILLS_A_SLOT`), so a finished gig keeps "1 of 1 filled" in the console, in Excel and in the app. Migration `0036_completed_filled_slots` corrects the gigs already saved.
2. Plan, free days and suspend for a user id that doesn't exist answer 404 instead of 500.
3. The console's `api/queryClient.ts` never asks again after a 4xx, so a wrong link shows its message at once.

**Interview points**
- *Why did the count go to 0?* It is computed from application statuses, and completing a gig moves them on from `accepted`. A value derived from states must be checked again for every state, the last one too.
- *Why a second set instead of adding `completed` to `SLOT_HOLDING`?* That set also decides who is cancelled, withdrawn or completed next. "Holds a place now" and "filled a place" are two questions.
- *Why a migration when no column changes?* The code fixes only gigs that complete from now on. A data migration corrects the old rows once, in the same order on every database.
- *Why switch the `updated_at` trigger off in it?* The saved-gigs list hides gigs closed more than a day ago by that time. A correction isn't a change of the gig, and a new time would show them all again.
- *Why catch the foreign key error instead of looking the user up first?* The database already checks it, without a second query and without a gap between check and insert. Only that one constraint becomes a 404; any other error stays a 500.
- *Why not retry a 404?* Retry what can change: no network, 5xx. The app already did this; the console used the library's default of three tries.

## 173. Faster console and paging (31 Dec 2026)

**What changed.** On a copy with 41,000 people and 60,000 gigs, the slow reads were found and fixed, and 12 staff lists that stopped at 100 or 200 rows got `offset` and a "Load more" button. Migration `0037_list_indexes` adds 12 indexes.

**Interview points**
- *How did you find what was slow?* Measure first, with a lot of data: on 60 gigs everything is fast. Time every endpoint, then read `EXPLAIN (ANALYZE)` of the slowest. Also count the queries per request, to rule out "one query per row" (N+1).
- *What was the surprise?* JIT. Postgres compiles a query it thinks is expensive. It guessed too high and spent up to 1.2 s compiling 0.2 s of work. It is off for the app's connections; it suits long analytic queries.
- *Why does an index help "newest first"?* The index is already in that order, so Postgres reads 50 entries and stops. Without it, it reads and sorts the whole table to show 50.
- *Why not an index on everything?* Every insert and update must also update each index, and it takes disk space. Each one here belongs to a query that was measured.
- *Page first, then details.* The users page looked up the roles of every skipped row; the feed joined the client's name for every gig in the radius. Now the page is chosen first and only its rows get the details.
- *Offset or cursor?* Offset is simple and fine for staff lists, but it reads the skipped rows and a new row shifts the pages; the console shows a repeated row once. The app's gig feed uses a cursor (keyset): stable while gigs are posted, and page 100 costs the same as page 1.
- *Why a tie-breaker (`id`) in the order?* Two rows with the same time have no fixed order, so one could be on both pages and another on none.
- *Why may the console reuse an answer for 10 seconds?* Going back to a page shouldn't ask for everything again. After any staff action everything counts as old, so it never shows the state from before.

## 174. Help cases that aren't about a gig (A2, 31 Dec 2026)

**What changed.** A help case needed a gig, so a suspended person, or one whose ID was refused, had no way to write to us. `safety.disputes.job_id` may now be empty and there are five new kinds: `appeal`, `id_check`, `payment`, `account`, `app` (migration `0038_cases_without_a_gig`). Same table, same endpoints, same staff queue. In the app: Help, the suspended page, a refused ID check and a payment lead to one form (`app/app/help/account.tsx`). In the console: a filter gig / account, and for an appeal the staff note behind the suspension.

**Interview points**
- *Why not a second table for these cases?* Messages, waiting time, assigning, deciding, notifications and the data export would all exist twice. Only the link to the gig differs, so that link became optional.
- *An optional column makes wrong rows possible. How do you stop that?* A CHECK constraint: a gig kind must have a gig, an account kind must not. The API says it nicely (422); the database guarantees it, also for scripts and future code.
- *Why two unique indexes for "one running case"?* In a unique index two NULLs are not equal, so `(opened_by, job_id)` allows endless cases without a gig. A second partial index on `(opened_by, kind) WHERE job_id IS NULL AND status <> 'resolved'` closes that. A check in code alone loses when two requests arrive at once.
- *Why may a suspended person open a case?* It is the only way to tell us we were wrong. The limit of 5 new cases a day still applies.
- *Why doesn't the person see the staff's reason?* The note is written for staff and can point to who reported them. Admins see it next to the appeal and explain it in their own words.
- *Why doesn't "Agree" lift the suspension by itself?* A decision and an action are separate and logged separately, as with refunds. The console links to the page where it is done.
- *Why does the downgrade refuse to run when such cases exist?* The old table can't hold them, and a migration must not quietly delete what people wrote.

## 175. Evidence holds: deleting the account doesn't delete the proof (A3, 31 Dec 2026)

**What changed.** Seven days after someone asked for deletion, everything was erased, also when they had just harassed or cheated someone. Now the erasure waits while (1) an admin holds the account (`identity.legal_holds`, migration `0039`), (2) a report about them for harassment, fraud or something unsafe is open, or (3) a case about them is running. An admin can also read the chat behind ONE report; every look is in the audit log (`report.chat_view`).

**Interview points**
- *Why is only the admin's hold stored?* The other two are worked out from the reports and cases at the moment it matters. A stored copy could be forgotten when the report is decided; a derived answer can't go stale. The hourly job looks again, so a waiting deletion goes on by itself.
- *How do you stop a hold and the erasure from crossing?* Placing a hold locks the deletion request; so does the worker. After getting the lock the worker checks for holds again in a second statement, because in Postgres (READ COMMITTED) each statement sees what was committed when it started. A test runs both at once 12 times: always "held" or "refused", never both.
- *That covers admin holds. And a report filed in the same instant?* Not covered: Safety is asked just before the lock. If it loses by milliseconds, the older rule still keeps the message texts while a report is open. Closing it fully would need a lock shared by two modules, for a gap of milliseconds after a 7-day wait.
- *Why skip held people in the query and not after it?* The job takes 50 at a time, oldest first. 50 held accounts would block everybody behind them.
- *Why must every hold have an end?* Privacy law (DPDP): keeping data against someone's wish is the exception. At most 180 days; for longer, place a new one with a new reason. For the same reason a case that waits for the other side's answer counts for 30 days only, or silence would keep someone's data forever.
- *Why can't the admin who placed it release it?* Two people decide, as with refunds. The rule is in the code and as a CHECK in the table.
- *Why is the audit row saved before the chat is read?* If reading fails we have a row too many; the other way round someone could read without a trace. The console asks only on a click and never refetches, so one look is one row.
- *How does Safety get the chat without reading Chat's tables?* Chat offers `between_on_gig(job, a, b)`; `composition.py` hands it over as a function. Only these two people on this gig: nobody can browse chats.

## 176. Changing a phone or email, and getting back in after losing both (A4, 31 Dec 2026)

**What changed.** In the app: Settings, Mobile number or Email. A code goes to the new one, plus the password (`POST /v1/me/phone`, `/v1/me/email`). For people who lost both, one admin asks for a new email after comparing the person with the approved ID, a different admin approves; the lost number and the password are taken off, and the person sets a password by email and adds the new number with a code. The same two-admin step takes a number off an account when it belongs to someone else now. Table `identity.contact_changes` (migration `0040`).

**Interview points**
- *Why a code AND the password?* The code proves the new contact is theirs. The password proves it isn't somebody holding their unlocked phone. Wrong passwords count towards the same lock as at sign-in (5, then 15 minutes), or this would be a second place to guess.
- *Why is staff never allowed to type a phone number?* A number is an identity here: whoever has it signs in by SMS. Staff open one door (an email), and the person proves the rest. Two admins, a reason, an audit row, never for oneself or a staff account; the first rules are also a CHECK in the table.
- *Why does the rescue remove the old number too?* It was lost. Its next holder could sign in with a texted code, and signing up with it would even have set a password on the account, because the rescue cleared the old one. Found while trying the finished flow; now a test plays that next holder.
- *What broke when an account has no phone?* "Forgot password" skipped such accounts and the password rule expected a number: they could never have set a password again. When a value becomes optional, look for every reader of it.
- *Someone typed my number at sign-up without proving it. Who gets it?* The one who proves it with a code. The other account keeps its email sign-in and is told. If the number was proved before, the answer is 409 and staff look at it.
- *Why is "taken" only said after the code is right?* Otherwise anyone signed in could test which numbers are on Gigssy.
- *Two people prove one number at the same moment?* The unique index on `phone_hash` decides; the loser gets a normal "taken" answer. A test runs it 5 times with two threads.
- *Why are the sessions closed in the same transaction as the change?* If the second step failed, a thief's phone would stay signed in to an account that looks repaired.
- *Why 422 and not 401 for a wrong password here?* The app answers a 401 by refreshing its session and sending again: one typo would count twice.
- *How long are old contacts kept?* 180 days, encrypted, then the daily clean-up deletes them; the audit log keeps who and when, without addresses.

## 177. A second sign-in step for staff (A5, 31 Dec 2026)

**What changed.** After the password or the one-time code, staff enter a 6-digit code from an authenticator app (`/admin/v1/second-step`). The first sign-in leads to setting it up: a QR code, a first code to prove it, ten recovery codes shown once. It is asked again after 12 hours. "My sign-in code" makes new recovery codes or moves to another phone; on the Staff page an admin resets a colleague's, with a reason. Migration `0041`: `identity.staff_second_step`, `identity.staff_recovery_codes`, `sessions.second_step_at`. Code: `domain/totp.py`, `application/second_step.py`, `shared/auth.py`.

**Interview points**
- *What does it protect from?* A stolen password (reused, phished, guessed). Before, that alone opened people's ID photos. Now a second thing is needed that the thief doesn't have: the phone.
- *How does the code work without the internet?* TOTP, RFC 6238: phone and server share a key; both compute HMAC-SHA1(key, number of the current 30 seconds) and keep 6 digits. About 10 lines with Python's `hmac`, checked against the examples in the RFC, so no new package.
- *Where is it enforced?* In one place, `current_staff`, which every `/admin/v1` route already uses. A test reads the list of routes from the app and calls each one without the code: a route added next year is covered too.
- *Why is the mark in the database and not in the access token?* A token is valid for 15 minutes whatever happens. The token only says which sign-in it belongs to (`sid`); the database says whether that sign-in passed. So a reset or a sign-out counts at once. Cost: one small indexed query per staff request.
- *Can someone who saw the code use it again?* No. The 30-second window of the last used code is stored, and only later windows count.
- *A million codes: can they be guessed?* Five wrong ones stop it for 15 minutes. The row is locked while checking, so five guesses at the same moment count as five, and the count is saved before the error is raised, or the rollback would forget it.
- *Why is the key encrypted and the recovery code hashed?* The server needs the key to compute codes, so it must be readable: AES-GCM with its own purpose. A recovery code only has to be compared: an HMAC with the server's pepper is enough.
- *Why does moving to a new phone need a code of the old one?* An open console on an unlocked laptop must not be enough to take the account over. The old key works until the new one is proved, so nobody locks themselves out half way.
- *What if the only admin loses phone and codes?* `python -m gigssy.staff_role --reset-second-step` on the server, like the admin role itself.
- *What is still weak?* Until somebody has set it up (new staff, or after a reset), whoever has the password can set it up on their own phone. They are told in the inbox and by email, the Staff page shows "not set up", and a reset is done while talking to the person. Passkeys would also stop a fake sign-in page that passes the code on at once; TOTP doesn't.
- *Why draw the QR code in the browser?* The QR code is the key. An outside QR service would get it. `uqr` has no dependencies.
- *Why can't production switch it off?* `STAFF_SECOND_STEP=false` is for a developer's computer; staging and production refuse to start with it. Most tests run with it off and `tests/test_second_step.py` with it on.

## 178. Online, offline and last seen (31 Dec 2026)

**What changed.** People see who has the app open (green, "Online") and when the others were last seen (red) in the chat list, the chat header, a person's page, the applicants and the favourites. Settings has the switch "Show when I'm online". The console shows it for everybody in the Users list (tabs Online and Offline, "N online now") and on a person's page. Migration `0042`: one column, `chat.presence.hidden`. Code: `chat/api/router.py` (`/v1/presence`, `/v1/me/presence`), `chat/api/admin_router.py`, `app/src/api/presence.ts`, `admin/src/pages/users/usePresence.ts`.

**Interview points**
- *Where does "online" come from?* The app keeps one WebSocket open while it is in front and sends a ping every 25 seconds; each ping writes `last_seen_at`. That was already there to decide if a chat message needs a push. Online = seen in the last 60 seconds: two missed pings and some slack.
- *Why is there no "went offline" event?* A phone that loses the network can't send one. A time that gets old works in every case. The price: a closed app looks online for up to a minute, and pages ask every 30 seconds, so about a minute and a half at worst.
- *Why is the switch checked on the server?* If the API sent the time and the app hid it, anybody could read it from the network. The server leaves the person out.
- *Why does the answer not say "hidden"?* Hidden, blocked and "never opened the app" look the same to other people. Otherwise somebody could find out that they were blocked. Your own page shows what others see.
- *Who sees it anyway?* Admins, with the note "hidden in the app". Reviewers don't. The text at the switch says that admins see it: a privacy setting must not promise more than it does.
- *Why one request for a whole page?* 50 chats would be 50 requests every 30 seconds. `user_ids` takes up to 100 people and the query is one primary key lookup (`= ANY`).
- *Why is it not in the console's user list answer?* Each look at that list is written to the audit log because it shows phone numbers. Asking for it every 30 seconds would fill the log. So the badges have their own small endpoint without personal contact data, and the list is refreshed by hand.
- *Why does Identity not read `chat.presence` for the Online tab?* Modules don't read each other's tables. Identity gets a function `online_now` from the composition root and filters by the ids.
- *What would you change at a million users?* A write every 25 seconds per open app is much for Postgres. Then presence goes to Redis with keys that expire by themselves, and Postgres gets the last time now and then.

## 179. Putting a gig right: undo "done", hide, client no-show (A6, 31 Dec 2026)

**What changed.** On a gig's page an admin can put a gig that was marked as done by mistake back to in progress (within 48 hours), and hide a gig while checking it, then show it again. When deciding a worker's case, an admin can count that the client did not come; it shows on No-shows. Migration `0043`: two status steps, `jobs.jobs.hidden_at` and `reopened_at`, and strikes of the kind `client_no_show`. Code: `Job.reopen`, `Job.set_hidden`, `StaffCorrectJob`, `StaffDisputes._count_client`, `admin/src/pages/JobDetailPage.tsx`.

**Interview points**
- *Why not simply set the status in the database?* "Done" is more than a word: the workers' count of finished gigs, the earnings page, the rating window and the inbox all follow it. `Job.reopen` changes the gig and its people together and records `GigReopened`; Identity then counts the finished gigs again from the records instead of taking one away, so a repeated event does no harm.
- *Why is it refused once somebody rated, or a worker marked the pay as received?* Then somebody confirmed that the work was done. Putting it back would leave a rating without a gig, or wipe the worker's own note. Another case for a person, not for a button.
- *Why does the application's own step table not have "completed -> unlocked"?* `accept()` and `mark_unlocked()` use that table. With the step in it, a late payment event could have opened a finished application again. The one place that may do it sets the status itself.
- *What would have closed the gig again 15 minutes later?* The sweep that finishes forgotten gigs a day after their end. `reopened_at` gives it a day from the correction. Look for background jobs whenever you add a way back.
- *And if everybody on it is then marked as a no-show?* It has already begun, so it can't go back to open and wait; it becomes expired. Before, nothing could rest in "in progress" with nobody on it.
- *Who can still see a hidden gig?* The client, and people who applied: they have plans that depend on it. For everyone else it answers 404, the same as a gig that doesn't exist. The rule is in one SQL text for the page and saving, and in one for the feed and the map.
- *Why is the client told that it is hidden, but not why?* The reason is written for staff and can name who reported it. Same rule as for a cancel.
- *Why does a client no-show need a case and not a button?* Only the two people know who came. A case has the worker's words, the history and an answer to both. The table allows one per gig (a partial unique index), however many workers complain.
- *What happens to the client?* It is on their record and they are told, with a way to object. The third in 30 days goes to the reports queue. Nothing is blocked automatically: that is a decision for a person.
- *Which bug did this nearly cause?* The two kinds share a table, and the ban rule counted all rows of a person. A client who also works would have been banned from applying. Every reader of the table now names the kind.

## 180. Removing one photo, name or text (A7, 31 Dec 2026)

**What changed.** On a person's page, "What people see" shows their photo, name and text. An admin can remove one that breaks the rules, with a reason; the person gets an inbox message that opens Edit profile. Everyone else keeps all three. Code: `UserAccount.clear_profile`, `identity/application/moderation.py`, `admin/src/pages/users/PublicProfileSection.tsx`.

**Interview points**
- *Why not suspend?* A suspension stops the person's work. One bad picture needs a smaller answer.
- *Why can a name that was checked with an ID not be removed?* It is proven. Staff would replace a true name with nothing.
- *What happens to the file?* It is deleted after the database commit. The other way round, a failed commit would leave a profile pointing to nothing.
- *Which bug did the demo data show?* The photo's link is relative in local development, and the console asked its own address for it. `storageUrl()` existed for the ID photos; the new page now uses it too.

## 181. "Ask the bank now" (A8, 31 Dec 2026)

**What changed.** The Orders page has a button for an order that is still unpaid with us: it asks the payment company at once and opens what was bought if the money is there. Code: `CheckOrder` in `payments/application/unlocks.py`.

**Interview points**
- *Isn't there a job for that?* Yes, every 15 minutes for a day. This is for the person who is on the phone now.
- *Can a click pay twice?* It uses the same `_grant` as the webhook and the job. That step is safe to repeat: the second one changes nothing.
- *Bank not reachable?* 503 and nothing changes. "Not paid" and "we don't know" must never look the same.

## 182. Writing to one person, and announcements (A9, 31 Dec 2026)

**What changed.** An admin can write to one person (inbox, and a push) and prepare an announcement to a city and role. A different admin approves; at most two a day; it can be stopped while it runs. Migration `0044`: `notify.announcements`. Code: `notifications/infra/staff_messages.py`, `AnnouncementsPage.tsx`, `MessageSection.tsx`.

**Interview points**
- *How do you send to 100,000 people without blocking the API?* Approving only changes a status. The worker takes a batch each minute, in the order of the user id, and saves the last id **in the same transaction** as the inbox rows. After a crash it goes on from there.
- *And if it runs twice?* `UNIQUE (user_id, source_event_id)` with `ON CONFLICT DO NOTHING`: the announcement's id is the event id, so nobody gets it twice.
- *Why is the push sent after the commit?* A push can't be taken back. A crash in between loses a few buzzes, but the inbox has the message.
- *Two admins approve two announcements at the same moment: can three go out in a day?* No. An advisory lock makes approvals wait for each other, so the count is right.
- *Why is the text of a personal message not in the audit log?* The log is never erased, and the text can hold personal data. The title is enough to find it.
- *How does Notifications know who lives in a city?* It doesn't read Identity's tables. It gets a function from the composition root and calls it.

## 183. Staff notes and one list of what waits (A10, 31 Dec 2026)

**What changed.** Notes on a person for colleagues, and the page "To decide": every waiting item of every queue, longest wait first, with "I'm on it". Migration `0045`: `identity.staff_notes`, `ops.queue_owners`. Code: `identity/infra/notes.py`, `admin/infra/decisions.py`, `DecisionsPage.tsx`.

**Interview points**
- *Why can a note not be edited?* A colleague may have acted on it. A correction is a new note.
- *Do notes survive a deletion request?* No, they are personal data and go with the account (`wipe_satellites`).
- *Two people click "I'm on it" at once?* The primary key is (queue, item). `INSERT ... ON CONFLICT ... RETURNING owner_id` gives the winner to both, and the second gets 409. No read before the write, so no gap.
- *Why a UNION and not one table of tasks?* Each queue already knows what is open. A copy would have to be kept in step, and would be wrong one day. The list takes 12 ms with 100,000 people.

## 184. Share buttons (31 Dec 2026)

**What changed.** App: share a gig or your own profile through the phone's share window. Console: a share button on each page (WhatsApp, email, copy, and the computer's own window where the browser has one). Code: `app/src/lib/share.ts`, `admin/src/components/ShareButton.tsx`.

**Interview points**
- *What must never be shared?* The gig's address, phone numbers, emails, ID details. In the console the text typed into the search box is taken out of the link as well: it can be a phone number.
- *Why is there no button on a hidden or invited-only gig?* Whoever gets the message couldn't find it.
- *Why only your own profile?* Your name and rating outside the app are yours to give away.
- *Why no link in the app's message?* The app isn't in the store yet and the website's address isn't live. A link that opens nothing is worse than none. Add it at release.

## 185. Testing security, speed and many chats (31 Dec 2026)

**What changed.** `tests/test_every_endpoint_is_guarded.py` takes the list of endpoints from the app itself and calls each one without a token, and each staff one as a normal user. Load was measured with real sockets against a copy with 100,000 people; the numbers are in `APP_AND_ADMIN_GUIDE.md`, section 7.

**Interview points**
- *What did the test find?* `GET /v1/users/{id}/public` answered without signing in: name, photo and rating for anybody who has an id. It now needs a token. Nobody had noticed, because the app always sends one.
- *Why take the list from the app?* A list written by hand is right on the day it is written. A new endpoint is now tested by itself; a public one has to be named, with a reason.
- *Load test: 3 of 783 messages were "lost". Were they?* No. The test's random ids sometimes had ten digits in a row, and chat masks phone numbers. With ids made of letters, 757 of 757 arrived. Check the measuring tool before the system.
- *What is the limit?* About 40 messages a second per process next to normal browsing. A message costs ten short queries, because it checks blocks, suspension and unlock each time. More processes help at once; fewer queries would be the next step.
- *Why did the demo seeder break without anybody noticing?* Two later rules (staff sign-in code, police checks off) stopped it, and its tests only looked at the data, not at a run. It was run in full this time.

## 186. Plans and GST page: clearer layout (1 Jan 2027)

**What changed.** The three plans are cards: price, price per month, then GST, Cashfree's fee and what is left. GST and free days are in their own box, the live numbers use the same tiles as the Overview, and "Change prices or GST" is at the top of the page. No number is calculated differently. Code: `admin/src/pages/PlanPage.tsx`, `perMonth` in `plan/logic.ts`, `.plan-*` in `staff.css`.

**Interview points**
- *Why did the old text touch the edge of the card?* `staff.css` takes the padding away from a card that starts with a table and gives the other lines a margin instead. This page set `margin: 0` inline, and an inline style wins over a stylesheet. Use classes, so the shared rule can work.
- *How is "16% cheaper" worked out?* Price × 30 ÷ days of each plan, compared with the 1-month plan. Plans of 182 and 365 days can only be compared per day.

## 187. Overview page: colour, charts, each queue once (1 Jan 2027)

**What changed.** On top, five coloured tiles with the day's numbers. Then "Needs attention" (most urgent first, the wait on each row), with "All clear" and "Good to know" beside it. Below, two charts of the last 12 weeks, for admins only. The large tiles that repeated each queue are gone: a queue is now either waiting or clear, and both lead to its page. Code: `AdminDashboardPage.tsx`, `ops/ActivityCharts.tsx`, `needsAttention` in `ops/logic.ts`.

**Interview points**
- *Why was the first try not good enough?* It only made the boxes smaller. The same queues were still there twice, and the day's numbers were in the middle. Better order and no repeats helped more than smaller boxes.
- *The charts read twelve weeks of data. Does that slow the page?* The tiles and the queues come from their own fast request and show first. The charts have their own request, kept for 5 minutes and shared with the Weekly metrics page through the same query key.
- *Why does a reviewer not get an error there?* The API refuses them the weekly numbers, so the page doesn't ask. The check on the server stays; hiding the chart is only politeness.

## 188. The final logo everywhere (1 Jan 2027)

The owner's picture is kept as `brand/gigssy-logo-final.webp`. `app/scripts/brand_assets.py` builds every file from it in one run (app, admin, website), so the three can't drift apart:

```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle; backend\.venv\Scripts\python app\scripts\brand_assets.py
```

- The ticket icon is drawn from its outlines (also saved as `brand/logo-mark.svg` and `brand/ticket.svg`), so it is sharp at 32 px and at 1024 px. The lettering is cut from the picture.
- Logo colours: blue `#003B99`, orange `#FD930C`, cream `#FFFCEE`. Only the logo, app icon, splash, notification colour and browser bar use them; buttons and text keep the old theme.
- Tagline: "Post your work, Find your gig." (app sign-in page, website footer). It stays in English, as part of the logo.
- New for Android: `monochrome-icon.png` (themed icons) and `notification-icon.png` (status bar). Android uses only the see-through part of these, so a full-colour icon would show as a white square.

**Interview points:**
- *Why does the Android icon have a smaller ticket than the iPhone one?* Each launcher cuts its own shape. Only the middle circle (66 of 108 dp) is always visible, so the ticket takes 50% of the width.
- *Can a new app icon go out as an over-the-air update?* No. Icon, splash and notification icon are inside the installed app, so they need a new build. Images used inside screens can go over the air, but only to builds with the same native code.

## 189. Password reset by email only, and one layout for the sign-in pages (1 Jan 2027)

**Reset.** The code always goes to the account's email, whatever `OTP_CHANNEL` says; no SMS is sent (DLT is not approved). The app asks for the email only. `POST /v1/auth/password/forgot` still accepts a phone number from an older app, and then emails that account. Sign-up and sign-in keep mobile and email. Because resets need it, a server other than local now refuses to start with `EMAIL_PROVIDER=console`.

**Layout.** `app/src/components/AuthPage.tsx` is the one layout for sign in, code, sign up, forgot password and the 18+ terms page: peach top with the logo's ticket, one white sheet, fields with an icon (`TextField` `Icon`). The floating card and the sentences that repeated the title are gone.

**Interview points:**
- *Is a reset by email less safe than by SMS?* A code to that email already signs the person in, so a reset gives nothing new. SMS has its own risk (SIM swap). The reset signs out every other device.
- *Why does the page say "If an account matches"?* The answer is the same for every email, so nobody can find out who uses Gigssy.
- *Who can't reset now?* An account without an email, or a person who lost their email. They write to support; staff change the email with two admins (section 176).

## 190. Keyboard avoidance: the box you type in stays visible (1 Jan 2027)

**Problem.** On Android the keyboard covered the lower boxes (password on sign-up). The industry names are *keyboard overlap* for the problem and *keyboard avoidance* for the fix.

**Cause.** The app draws edge to edge, so Android no longer shrinks the page when the keyboard opens. `automaticallyAdjustKeyboardInsets` works on iPhone only, and our `KeyboardAvoidingView` was switched off on Android.

**Fix.** `app/src/ui/Keyboard.tsx`. `KeyboardScroll` (used by `Screen scroll` and `AuthPage`, so every form has it) measures how much the keyboard covers, gives that space up and scrolls the focused box up with its hint. `KeyboardSpace` does the first part for pages with a fixed box at the bottom (gig chat, help case). `Sheet` already had its own. No new package, so no new build is needed.

**Interview points:**
- *Why measure, and not just add the keyboard's height?* A page may end above a button bar, and an older Android may already have shrunk it. Measuring the real overlap never counts twice.
- *Why in `Screen`, and not on the sign-up page?* One fix in the shared part covers every form, and new pages get it for free.

## 191. Calendar: what is coming and what was done (2 Jan 2027)

**What it shows.** A calendar button beside the bell (Jobs and My gigs) and at the top of Applied opens one month. Dots: your work, posted by you, saved. Tap a day for its gigs with time, pay and status, what was earned that day, and days off. Months go from your first gig to a year ahead.

**How.** `GET /v1/me/calendar?month=2027-01` (`jobs/infra/calendar.py`): one query with three parts (`UNION ALL`) over tables we already had, so no migration. Days off come from `/v1/me/availability`, because that data belongs to another module. Page: `app/app/calendar.tsx`; rules: `app/src/lib/calendar.ts`. `MonthBar` was taken out of the Money page, so both use the same one.

**Rules.** A gig stands on the day it starts in India. Declined and withdrawn applications are left out. A saved gig shows only while it is open, and never twice once you applied. "Earned" counts finished work only, never what you posted.

**Not built yet (part 2):** reminders people write themselves. That needs a table and a worker job.

**Interview points:**
- *Why no new table?* The calendar is another view of data we already store. A copy could disagree with the real gigs.
- *Why does a day total not always match the Money page?* Money counts by the day the client marked the gig done; the calendar by the day it started. They differ for a gig that runs past midnight or is marked done later.
- *Why work out the day in India time?* The server stores UTC. A gig at 12:15 am on the 6th in India is still the 5th in UTC.

## 192. Post again: a new gig filled in from an old one (2 Jan 2027)

**What it does.** A client's gig that is completed, expired or cancelled has a "Post again" button, in My gigs and on the gig's page. It opens the post form with everything filled in; only the day and start time are asked. Anything can be changed. The old gig stays as it was; the new one has its own applicants.

**How.** App only, no new endpoint and no migration. The button opens `/jobs/new?again=<gig id>`; the form reads `GET /v1/jobs/{id}`, which gives the owner the address and pin. Rules: `canPostAgain`, `formFromOldGig` in `app/src/lib/drafts.ts`. Posting uses the normal `POST /v1/jobs`, so every server check still runs.

**Rules.** A gig hidden by staff has no button. Somebody else's gig id opens an empty form. Moving the pin replaces the old address and area.

**Interview points:**
- *Why not copy the gig on the server?* The client must choose a new time and may change the pay or place. A filled-in form lets them check it all, and there is only one way to create a gig.
- *Why is the time left empty?* An old time filled in by itself could post a gig for the wrong hour. Asking costs one tap.

## 193. My gigs: less empty space, and a page at a time (2 Jan 2027)

**Page.** The calendar button moved beside the bell (`HomeHeader`, so Jobs has it too). The big "My gigs" title and the "Active / 1 gig" row are gone; the number is on the button ("Active · 2"). A gig that is over shows one line instead of three boxes.

**Paging.** `GET /v1/me/jobs` takes `limit` (1 to 50) and `after` (the last gig's id). Before, the 50 newest were sent and older gigs could not be reached. Live gigs come first, then the newest. The app loads 20 and has "Load more" (`useMyGigPages`). An older app sends neither and gets the first 50 as before.

**Interview points:**
- *Why "after this gig" and not page numbers (OFFSET)?* A gig posted meanwhile would move everything by one, and one gig would show twice. OFFSET also reads and throws away all earlier rows.
- *Why is the id part of the order?* Two gigs can have the same time. Without a tie-break one could be lost between two pages.
- *Why live gigs first?* The Active list, its number and "Needs your decision" are then right after the first page (up to 20 live gigs).

## 194. Ready-made jobs in "Post a gig" (2 Jan 2027)

**What it does.** In step 1 the picked category becomes one row with "Change". Under it are three ready-made jobs and "Write my own". A job fills in the title and description, shown as a card with "Edit". Chips add optional details ("2 BHK", "Bring materials"), one line each. The pay type moved from step 2 to step 1, under the amount. Pay is always empty: the app never suggests an amount. "Other" has the normal boxes.

**How.** App only: no server, database or package change, and no AI. Lists and rules: `app/src/lib/readyJobs.ts`; cards: `app/src/components/ReadyJobs.tsx`; the form (`app/app/jobs/new.tsx`) decides what is shown. All words are in the four language files (`rj.*`, `rd.*`, `ready.*`). The gig is posted in the language the client uses.

**Rules.**
- A chip is on only if its exact line is in the description. Some are one of a kind (1, 2 or 3 BHK).
- Before another job or category replaces text the client wrote, the app asks. Tapped details don't count as writing. "Keep my text" keeps it, and for a category also changes the category.
- Text from a draft or "Post again" opens in the normal boxes and counts as the client's own.
- While the list is open, "Next" asks to choose a job first.

**Interview points:**
- *Why keep the list in the app and not in the database?* It is small, changes rarely and must be translated. TypeScript then refuses to build when one language misses a text. The cost: a new job needs an app update.
- *Why read the chips from the text, and not store them?* One source of truth. If the client deletes the line by hand, the chip turns off by itself.
- *Why never suggest a pay amount?* We have no real price data yet, and a made-up number would steer what people earn.

## 195. "What do you need?" on My gigs (2 Jan 2027)

**What it does.** Under the applicants-waiting card: House cleaning, Home cook, Handyman, Movers helper, Delivery and "All categories". A tile opens the post form with that category picked and its ready-made jobs. Post a gig shows the same five first.

**How.** App only. The tile opens `/jobs/new?category=<code>`; the form looks the code up in the server's list and ignores one that is unknown or closed. "All categories" sends `category=all`, which opens the full list. Both pages draw `CategoryGrid` (`CategoryTiles.tsx`). If a category is closed on the server, the next one takes its tile.

**ID check.** The way back is an address saved on the phone, and only known addresses are accepted (`idReturn.ts`). `category` was added. `again` was missing since "Post again" was built the same day, so that form was not reopened after the check; fixed and tested.

**Interview points:**
- *Why check the code against the server's list?* An address can be old or typed by hand. The server would refuse a closed category only at the end, after the client filled in everything.
- *Why a list of allowed return addresses?* The saved text decides which page opens. Accepting anything would let a wrong value send people anywhere.

## 196. Payment screens: a way on after every result (2 Jan 2027)

**What changed.** (1) "See the receipt" opens the payment itself. (2) A paid boost leads on: "Back to my gig" and "See the receipt". (3) A slow boost payment has "Check again" and "Get help". (4) The boost page says that GST is in the price. (5) "Refund rules" on the plan and boost pages opens the website's `/refunds`. (6) My plan shows a payment from an earlier visit that isn't confirmed, with "Check this payment".

**How.** App only: no server, database or package change. `src/lib/receipt.ts` finds the payment, `src/components/RefundRulesLink.tsx` is the link (its address is made from the terms address the server sends). `app/boost/[jobId].tsx` has three results after checkout: on, still waiting, ended (the gig closed while paying: it says that the money comes back, and a new try is a new order). Money opens at the fees with `?tab=fees`.

**Interview points:**
- *The list of payments has no order number. How do you open the right receipt?* Take the newest payment of that kind, read it, and compare its reference with the order just paid. If it differs, or there is no internet, open the list. A wrong receipt is worse than one more tap. It also works with the server version that is live now.
- *Why does "Check again" never create an order?* It only reads the order's status. Only the payment company's signed webhook marks an order as paid, so checking ten times can't charge twice.
- *The app closes during the payment. How does it know later?* The server keeps the unpaid order and sends `pending_order_id` with the plan. The app marks its saved plan as old the moment the order is made, so the next visit asks the server again.
- *Why can they still choose a plan while a payment waits?* The server can't tell "never paid" from "not confirmed yet". Someone who only closed the page must not be stuck.

## 197. Calendar, part 2: reminders people write themselves (2 Jan 2027)

**What it does.** Calendar → a day → "Add reminder": what to remember, day, time, and when to be told (at that time, 1 hour before, 1 day before). The day gets a purple dot and a "My reminders" list; a tap changes or deletes one. At the chosen time it comes to the Gigssy inbox and, when phone notifications work, to the phone.

**How.** Table `notify.reminders` (migration `0046_reminders`), code in `notifications/infra/reminders.py`, `GET /v1/me/reminders?month=`, `PUT` and `DELETE /v1/me/reminders/{id}`. The worker runs `send_due` every minute. App: `app/reminder.tsx`, `app/calendar.tsx`, `src/lib/reminders.ts`, `DayField`, and `MonthGrid` (shared with the break calendar). Limits: 120 letters, 100 still to come, about a year ahead. Kept for a year, in the data download, deleted with the account.

**Opening it.** The inbox item carries the day and opens the calendar there. Since guide 199 a tap on the phone notification opens that day too.

**Interview points:**
- *How is a reminder sent exactly once, with two workers?* `FOR UPDATE SKIP LOCKED`: the second worker skips rows the first one holds. The inbox item and `sent_at` are saved in one transaction. The push goes out after it: a crash in between can lose a buzz, never the inbox item, and nobody is told twice.
- *Why store `remind_at` and not work it out each time?* The worker asks "what is due?" every minute. A partial index on `remind_at` where `sent_at` is empty holds only waiting rows, so it stays small. A CHECK keeps the two in step.
- *Why does the app make the id?* If the answer gets lost, the second try sends the same id and changes the same row. With an id from the server there would be two reminders.
- *Why do quiet hours not hold it?* The person chose that minute. Only the main notification switch turns the push off; the inbox always has it.
- *The worker was off for an hour. What happens?* The late ones are sent when it is back. The text says for when they were.
- *Why not in the same answer as the gigs?* Gigs belong to the jobs module, this table to notifications, and modules don't read each other's tables. The app asks for both; if one fails, the other still shows.

## 198. Receipts as PDF, and a page for every moment of a payment (2 Jan 2027)

**What it does.** Staff: Orders has "Receipt" on every paid order; the page has "Print or save as PDF". App: a payment has "Save as PDF" beside "Share receipt". Plan and boost payments now have the same full pages: opening, waiting for the bank, paid, not finished. A boost's receipt also shows its GST.

**How.** `GET /admin/v1/payments/{id}/receipt` returns what the person sees, plus their name (any staff; no migration). Console: `ReceiptPage.tsx` and print rules in `staff.css`. App: `PaymentView.tsx` (the pages), `receiptPdf.ts` (the PDF). New package: `expo-print`, so "Save as PDF" needs a new app build; an older build hides the button and still shares text.

**When something breaks between the bank and us:**

| What breaks | What happens |
|---|---|
| The phone loses internet or the app closes | The order stays on the server. My plan and the boost page show it on the next visit |
| Our server is down when the bank reports the payment | Every 15 minutes the worker asks Cashfree about orders older than 15 minutes, for 24 hours. Paid ones are granted |
| Cashfree doesn't answer | Nothing changes; asked again 15 minutes later |
| The bank reports after 24 hours | Still counted. An admin can also press "Ask the bank now" on Orders |
| The same payment is reported twice | Counted once (the payment's number is unique) |
| Paid twice, wrong amount, or the gig closed meanwhile | Refunded in full by itself |

**Interview points:**
- *Why let the browser and the phone make the PDF?* Both have a print window that saves PDFs. No PDF library on the server, no files to store, and Indian scripts are drawn with the phone's own fonts.
- *Why put `&lt;` for `<` in the receipt?* A gig's title is typed by a person. Without it, a title could run as code inside the page.
- *Why does "Try again" keep the same order, but not after a refund?* The same order can't be paid twice by mistake. An order that was refunded is over, so the next try must be a new one.
- *Why never say "nothing was charged" when the payment page is closed?* A UPI app can still finish it. The page offers "I paid, check it".

## 199. Phone notifications: clear, grouped, and the missing ones (2 Jan 2027)

**What it does.** Each notification has its kind, and a tap opens the page it is about (the chat, the gig day, the plan). If there is no such page, the inbox opens. Android shows six lines in the phone's settings: Messages, Your gigs, Reminders, New gigs near you, Account and payments, News from Gigssy.

**New alerts** (inbox and phone): your gig starts in 2 hours (hired workers and the client), not chosen, new rating, boost is on, plan is on or renewed by autopay, gig is full (people still waiting), free days from an invite, account open again. Clearer: "New message from Kavya" (first name only), and a nearby gig shows pay, day, Indian time and area.

**How.** `notifications/domain/push.py` maps a kind to a channel, how long the push stays useful, and its urgency. `adapters.py` sends that to Firebase with the kind and ids. `jobs/infra/hired.py` (worker, every 5 minutes) writes `GigSoon`. New events: `ApplicationDeclined`, `JobFilled`, `GigSoon`, `PlanPaid`, `ReferralRewarded`. App: `src/lib/push.ts` (channels, tap), `pushTarget` in `src/lib/notifications.ts`. No migration.

**Silent on purpose:** somebody hired inside the last 2 hours gets no "starts soon" (they have just been told).

**Interview points:**
- *Why several channels?* Android lets people silence one channel. With a single one, whoever mutes news also loses messages.
- *Why can't the app make a channel louder later?* Android gives that choice to the person once the channel exists. A louder one needs a new id.
- *How is "starts soon" sent once without a new column?* Its event id is made from the gig and the start time (`uuid5`), and the outbox allows each id once. A moved start gives a new id, so people are told again.
- *Why does "gig is full" not say "not chosen"?* The application stays open: when a hired worker withdraws, a place opens and the client can still choose them. It is told once per person and gig, also when the gig opens and fills again (the inbox id is made from the gig).
- *Why is there no message text, and no stars, in the push?* Lock screens are public.
- *Why check the ids in the push data?* It comes from outside the app and becomes part of a page address. Anything that doesn't look like an id is dropped.
- *What did the end-to-end and load tests add?* Real API, real worker, Firebase's address replaced by a stand-in: every alert of one whole gig arrived in under a second, and a worker restart lost and repeated nothing. Reading the query plan showed that "starts soon" read the whole gigs table; one extra condition (`ends_at > now`) lets it use the index of live gigs. With 200,000 old gigs: 15 ms before, 3 ms after.
- *100 people were too slow for one process. Why, and what helps?* One Python process uses about one processor core. 60 people tapping non-stop passed (95% of gig lists in 260 ms), 100 did not (3.6 s). Split over two processes, 100 pass (156 ms).
- *Two processes on one port froze for 17 seconds on Windows. A bug?* Not seen again with two processes on two ports, so most likely how Windows shares one port. The server runs Linux. Check the test setup before the system.
- *Why does a nearby gig expire after 3 hours?* If the phone was off, an old gig alert is noise. Google then drops it.

## 10. Troubleshooting: real errors we hit

### A test fails only when the PC is busy: `canceling statement due to statement timeout` (22 Dec 2026)

It looked like "the PC is slow", but repeating the test under the same load showed the same query both times. The admin categories
page had a correlated subquery: for each category, count its open gigs. `EXPLAIN ANALYZE` showed `loops=97`, one full read of the gigs
table per category (562 ms). Joining one `GROUP BY` result reads it once (8 ms).

**Interview point:** a flaky test is often a real slow query near its limit. Look for `loops=` in the plan: a cheap step times many loops is
the N+1 problem inside one SQL statement. It grows with categories x gigs, so production would have hit it as gigs grew.


**`cannot insert multiple commands into a prepared statement` on `alembic upgrade head` (18 Dec 2026, `0021`).**
Several SQL statements were in one `op.execute(...)`; asyncpg allows one per call. Nothing was changed (the
migration runs in a transaction). Fix: one `op.execute` per statement, then run `alembic upgrade head` again.

**`InsecureConfiguration: Set APP_ENV to 'staging' or 'production' on Railway` (17 Dec 2026).** The variable is
missing in Railway -> service -> Variables. Never answer it with `local`: that turns on fake payments.

**`npx expo install --fix` exits with code 1: "Cannot automatically write to dynamic config" (17 Dec 2026).**
The packages were installed; Expo only couldn't edit `app.config.ts`. Add the plugin it names to
`app/app.json` by hand, then `npx expo install --check` must say "Dependencies are up to date".

**Paid, but the plan still said "Free" (17 Dec 2026).** A paid month starts when the free days end, so on the
day of payment no paid month was *running* yet, and the check only looked for a running one. Fix: also count a
paid month booked for later. Found only when the DB tests ran: tests without a database can't check the SQL.

**`UndefinedColumn: column "address_enc" does not exist`, 500 on every sign-in (17 Dec 2026).** The
start-up line says it: "the database is at 0017...; this code needs 0019...". Restarting doesn't help. Run
`$env:DB_TARGET="supabase"; alembic upgrade head`, then open `/readyz`: it must answer `ready`.

| Error | Cause | Fix |
|---|---|---|
| Sign-up says "We couldn't send the email right now"; API log `email_rejected status=401` | MSG91 answers 401 for several problems. The log now adds its code: `msg91_error=418` = this computer's IP is not whitelisted for the key; `201`/`207` = wrong auth key | 418: add this computer's **IPv4** address (`curl.exe -4 https://ifconfig.me`) to the key's Whitelisted IPs; the API always uses IPv4 for MSG91 email. Home IPs change, so this can come back. Wrong key: fix `MSG91_AUTH_KEY` and restart the API |
| `column "voided_at" does not exist` / pytest stops with "Local test database is behind" | The DB is at an older migration than the code (9 Dec: `0012` vs `0013`) | In a **fresh** window (no `$env:DATABASE_URL`): `alembic upgrade head`; `/readyz` and the API's startup line show the schema state |
| `IndeterminateDatatype: could not determine data type of parameter $N` | A bare `:param` used where Postgres can't infer a type (inside `CASE WHEN`, `jsonb_build_object`) | Add `CAST(:param AS boolean/text/...)` |
| `value too long for type character varying(32)` on `alembic upgrade` | Revision id longer than 32 chars | Shorten the `revision` string (and the file name) |
| `port is already allocated` / port 5432 busy | Another project's Postgres (`ecommerces-postgres-1`) uses 5432 | `GIGSSY_DB_PORT=5434` in the root `.env`; `DATABASE_URL` uses `localhost:5434` |
| `KeyError: 'qualname'` from Alembic | `alembic.ini` logger sections were missing `qualname` | Fixed in `alembic.ini` |
| `cannot insert multiple commands into a prepared statement` | asyncpg sends SQL as prepared statements, which allow one command each | The migration now runs the schema file through asyncpg's simple-query path |
| `invalid interpolation syntax ... %40` | The password is URL-encoded (`@` → `%40`); Alembic's config parser treats `%` as special | `env.py` escapes `%` as `%%` |
| `password authentication failed` (Supabase) | Wrong or old password in `.env` | Reset it in Supabase → Project Settings → Database, then update `SUPABASE_DATABASE_URL` |
| `rejected ... (fetch first)` on `git push` | GitHub has commits you don't (for example a README created on the website) | `git pull origin main --allow-unrelated-histories`, fix the conflict, then commit and push |
| `refusing to delete the current branch` | You can't delete GitHub's **default** branch | Switch the default in GitHub Settings first |
| `/readyz` returns 503 | The DB isn't running or `DATABASE_URL` is wrong | `docker compose ps`; check `DATABASE_URL` in `backend/.env` |
| Many tests "skipped" | Docker Desktop stopped, so the DB tests skip themselves | Start Docker Desktop, then `docker compose up -d db` |
| `npm install` fails with `ETARGET ... @types/react-dom@^18.3.12` | `package.json` asked for a version that never existed | Fixed to `^18.3.7`; `package-lock.json` now pins every version |
| `Property 'env' does not exist on type 'ImportMeta'` | Vite's type declarations were missing | Added `web/src/vite-env.d.ts` |
| `/admin/kyc` shows `{"detail":"Not Found"}` in dev | `vite.config.ts` proxied **all** `/admin` paths (including the console's own pages) to the API | Proxy only `/admin/v1` |
| Admin console says "Not authorised" | Your account has no `reviewer` / `admin` role | Grant it in SQL (section 9.2), then **sign out and in** |
| Badge stays `in_review` after approval | The worker isn't running, so events wait in `ops.outbox` | Run `python -m gigssy.workers` in a second terminal |
| `403 FORBIDDEN` on `/admin/v1/...` | Your token has no `reviewer` role | Grant the role in SQL, then **log in again** (roles are read at login) |
| `422 KYC_MEDIA_INVALID` | A `media_id` isn't yours, doesn't exist, or is in the wrong slot | Upload with the right `purpose` (`kyc_id_front`, `kyc_selfie`, …) |
| Worker log is empty | Python buffers `print` when stdout isn't a terminal | Fixed with `flush=True`; in Docker, `PYTHONUNBUFFERED=1` |
| `create_account` prints `Database : localhost` when you meant Supabase | `$env:SUPABASE_DATABASE_URL` is empty in a new window (it's only a line in `.env`), so `DATABASE_URL` fell back to local | Use the `Select-String` line from section 32.4 step 1 in that window; check `Database :` shows the Supabase host |
| `Not accepted: the password needs ...` / `this is one of the most common passwords` | The password broke one of the rules printed above the prompt (section 47) | Use the shape `Monsoon@Kite42`: 8-64 chars, no spaces, A-Z, a-z, 0-9 and a symbol |
| `KeyboardInterrupt` traceback from `getpass` | Ctrl+C at the hidden password prompt | Harmless, nothing was written. The tool now just prints "Cancelled" |
| `tsc`: `Type '"/onboarding"' is not assignable to type ...` | `app/.expo/types/router.d.ts` (generated, git-ignored) is from before the new screen | Run `npx expo start` once (it rewrites the file), or delete that file; CI never has it |
| `test_dpdp` fails now and then with `files: 1 != 0` | Two clocks: Postgres `now()` wrote `delete_after`, the app clock read it | Fixed 4 Dec 2026 (section 34) |
| Phone: "Couldn't upload the photo" on KYC | API started before 4 Dec 2026 (fake upload links) or `APP_ENV` is not `local` | Restart the API with `APP_ENV=local`; links then start with `/v1/dev-storage/` |
| Admin KYC review: "Image not available" | The 60-second link expired, or the upload was made before the local file storage existed | Close and reopen the submission; old test submissions have no files |
| Every sign-in gives `401 Unauthorized`, even with the right password | The API runs in a window without the Supabase `DATABASE_URL`, so it reads the **local** database, where the account doesn't exist (401 is the same for "no account" and "wrong password") | Look at the API's first lines: `[gigssy] database: ... (LOCAL Docker)` or `(Supabase)` (added 4 Dec 2026, also in the worker's start line). Start uvicorn in the window where you ran the `Select-String` line |
| Red screen in Expo Go: `Android Push notifications ... removed from Expo Go` | `Constants.executionEnvironment` didn't identify Expo Go on SDK 58, so the push listener started | Fixed 15 Dec 2026: `push.ts` uses `isRunningInExpoGo()`. Interview point: use the same check as the library that throws, so the two can't disagree |
| `WinError 1225 ... refused` from Alembic, or API 500 `connection timeout` on port 5434 | Docker Desktop is off and the window uses the local DB | Start Docker Desktop + `docker compose up -d db`, or set `$env:DB_TARGET = "supabase"` in that window |
