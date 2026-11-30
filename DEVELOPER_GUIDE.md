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

## 10. Troubleshooting: real errors we hit

| Error | Cause | Fix |
|---|---|---|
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
