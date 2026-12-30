# Gigssy: project overview

**What it is:** a two-sided, hyperlocal, same-day gig marketplace. People who need help
("Need help", clients) post short local jobs; nearby verified workers ("Find work",
freelancers) apply. One account can switch between both roles. Gigssy is open across India (since 17 Dec 2026; the pilot was Bengaluru).

**How it earns:** a worker needs an active **plan** to apply (Cashfree): Rs 59 for 1 month,
Rs 299 for 6 months or Rs 529 for 1 year, GST included, after 30 free days. Looking at gigs is
free, and opening the client's contact is free once accepted. Clients can pay to **boost** a
job (URGENT, wider alert radius). Admins set all prices in the console.

**Trust and safety:** phone verified by OTP; KYC (ID + selfie) reviewed by staff before
applying; ratings after a gig; no-show strikes
and apply bans; reports, blocks and suspensions (3 reports from different people in 24 h
auto-hides); DPDP-compliant data export and account deletion (7-day undo).

**Users of the system**

| Who | Uses | Where in the repo |
|---|---|---|
| Freelancers and clients | Mobile app (Android first, iOS later) | `app/` |
| Staff: reviewers and admins | Admin and ops console in the browser | `admin/` (`/admin/*`) |
| Everything | One API + one worker | `backend/` |

**Core loop:** post job -> nearby workers alerted -> apply (needs a plan) -> client accepts ->
worker opens the contact and address, free -> chat -> gig done -> both rate each other.

**Repository map**

| Path | What |
|---|---|
| `backend/` | FastAPI modular monolith, Alembic migrations, worker, tests |
| `app/` | Expo / React Native mobile app |
| `admin/` | React + Vite staff console |
| `website/` | React + Vite public website (gigssy.com) |
| `contracts/openapi.json` | The API contract both frontends are generated from |
| `infra/terraform/` | Google Cloud deployment (written, not yet applied) |
| `DEVELOPER_GUIDE.md` | Commands, explanations, diagrams and interview points, one section per step |
| `docs/architecture/*.pdf` | Original design specs 01-10 (confidential, not in git) |
| `docs/BUILD_PHASES.md` | The phase plan with per-item status (not in git) |

**Read next:** `docs/ARCHITECTURE.md`, then `docs/DEVELOPMENT_STATUS.md`.
