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
$env:DATABASE_URL = $env:SUPABASE_DATABASE_URL; .venv\Scripts\alembic upgrade head; Remove-Item Env:DATABASE_URL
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

**Fonts:** Space Grotesk (headings), Inter (text), IBM Plex Mono (money), loaded with `expo-font` in `app/_layout.tsx`. The splash screen stays up until they're loaded, so text doesn't flash in the system font. If a font fails, the app still opens with the system font.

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

**The logo.** `Gigssy logo.pdf` holds one 3600×1920 picture (not vectors). `app/scripts/brand_assets.py` cuts the app images from it, without redrawing:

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
$env:DATABASE_URL = $env:SUPABASE_DATABASE_URL; alembic upgrade head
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

## 10. Troubleshooting: real errors we hit

| Error | Cause | Fix |
|---|---|---|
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
