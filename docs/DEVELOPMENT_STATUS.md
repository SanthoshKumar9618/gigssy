# Gigssy: development status

**Last updated:** 4 Dec 2026, 21:20 IST · branch `feature/marketplace` · last commit `12f99cb` (pushed)

Keep this file current at the end of every significant task: replace stale lines instead of
only adding. Per-item phase status lives in `docs/BUILD_PHASES.md`; the full how and why
of each step is in `DEVELOPER_GUIDE.md`.

## Where we are

- **Backend B0-B4 done**; B5 code done (MSG91, GCS, FCM, Razorpay adapters, boosts,
  admin-managed prices, Terraform written). Real use waits for those outside accounts.
- **Frontend F0: phone sign-in works** (owner, 4 Dec 2026). Still open for sign-off:
  1. Nothing since `12f99cb` is committed (next step 1).
  2. No EAS build yet (needs `eas init` with your Expo account). Not required for F0 sign-off;
     Expo Go is enough until Razorpay/push need a dev build.
  F0 as doc 10 defines it ("Expo project with design tokens + generated API client, EAS
  profiles; admin shell with staff login") is all in the code. The admin pages for jobs,
  police checks, dead letters and prices are **F2-F5** in `docs/BUILD_PHASES.md`, not F0.
- **Frontend F1 Onboarding & KYC: DONE (owner signed off 4 Dec 2026, ~08:00, after the phone test).**
  Part 1 (guide 34): `PATCH /v1/me` + `profile_complete`; onboarding gated in the tabs;
  edit profile + skills; admin `/admin/users` search + detail.
  Part 2 (guide 35): KYC works from a phone in local dev (`DiskObjectStore`, signed
  `/v1/dev-storage/...` links, files in `backend/.local-storage/`); KYC consent + upload
  progress + reason texts + "Submit again" / "Check again"; `KycDecided` -> inbox + push.
  Part 2.1 (guide 35.1): the backend refuses KYC without an active `kyc_processing`
  consent (`422 KYC_CONSENT_REQUIRED`).
  Part 3 (guide 36): profile photo. `PUT/DELETE /v1/me/avatar`, `avatar_url` on `/v1/me`
  and public profiles; app Edit profile "Take/Choose photo" + "Remove", photo on Profile.
  Not committed yet (next step 1).
- **F2.1 Feed and F2.2 Job detail: code + tests done (4 Dec 2026, guides 37-38), both
  awaiting the owner's phone check.** F2.1: filters, cursor paging, honest states, poster
  photo (feed items carry `client_id`). F2.2: detail with poster photo and police badge,
  optional note, and a reason card with the fix for every refusal (new codes `OWN_JOB`,
  `ALREADY_APPLIED`, `JOB_NOT_OPEN`; contract unchanged). Owner asked for F2.2 in the same
  chat as F2.1 ("if F2.1 is done go to next").
- **F3.1 Unlock screen: code + tests done (4 Dec 2026, guide 46), awaiting the owner's phone
  check; real payment 🔒 Razorpay keys + app build.** App only. Price from the category's
  `unlock_paise` before paying (order amount wins once created), "what you get" list,
  polling while the bank confirms, clear messages for checkout not switched on /
  `PAYMENT_UNAVAILABLE` / `NOT_ACCEPTED` / `PRICE_NOT_SET`, `ALREADY_UNLOCKED` treated as
  success, contact card after unlock (photo, name, badges, exact address, chat). No phone
  number: no API reveals it (PII), chat is the contact channel. Jest 172 passed (one
  unexplained single failure in one run, not reproduced in three reruns: watch for a flaky test).
- **F2 Marketplace: DONE (owner, 4 Dec 2026: "f2 completed").** F2.1-F2.9 signed off; F2.6 phone push still 🔒 Firebase.
- **F2.9 F2 exit test: prepared 4 Dec 2026, run by the owner (script under "Next steps").**
  Pre-checks done: backend **293 passed with Docker up** (first DB run since F2.2), ruff +
  mypy clean, app Jest 156, web Vitest 49. Fixed on the way: `test_create_account` reused a
  fixed email the local DB already held (now unique per run); two ruff E501 lines in
  `passwords.py` (shared with the "Supabase auth errors" session, which also edits
  `config.py`, `passwords.py`, `main.py`). **Bug found in F2.6:** the settings screen said
  "nearby" follows the phone; the server alerts only people with a saved alert spot. The
  screen now says "Not set yet: no new-gig alerts until you set a spot".
- **F2.8 Admin user detail: code done (4 Dec 2026, guide 44), awaiting the owner's browser
  check.** Web only. New "Posted jobs (as a client)" section (`/admin/v1/jobs?client_id=`,
  newest 50, total from status counts); applications now link to the job and use status
  colours. Vitest 49 passed, tsc + lint clean.
- **F2.7 Admin Jobs page: code + tests done (4 Dec 2026, guide 43), awaiting the owner's
  browser check.** Web only (API B2d existed). `/admin/jobs`: status chips with counts,
  title/area search (both in the URL), cursor "Load more". `/admin/jobs/:jobId`: gig facts,
  applicants, status history, staff actions, admin-only cancel with a 5-300 character reason
  (audited `job.cancel` by the server). Vitest 48 passed, tsc + lint clean.
- **F2.6 Notifications: inbox + settings done in code (4 Dec 2026, guide 42); phone push
  still blocked 🔒.** App only. `src/lib/notifications.ts` `inboxTarget` maps every inbox
  type to its screen (accepted -> unlock, KYC, profile for account warnings; nothing to open
  -> card not tappable). New `notification-settings.tsx` (job alerts on/off, radius, alert
  location fixed/follow, quiet hours) on `GET/PUT /v1/me/notification-prefs`; linked from the
  inbox and Profile. **Not done: push permission + `POST /v1/me/devices`**: needs
  `expo-notifications` (not installed) plus Firebase `google-services.json` and a dev build;
  the screen says so honestly. Jest 156 passed.
- **F2.5 Applications tracker (freelancer): code + tests done (4 Dec 2026, guide 41),
  awaiting the owner's phone check.** App only. `src/lib/myApplications.ts` maps status +
  job status to a label (applied, accepted, unlocked, declined, withdrawn, expired, gig
  cancelled, ...); Active/Past filter, withdraw with confirm, "Unlock contact" on accepted,
  card opens the gig. Jest 149 passed, tsc + lint clean.
- **F2.4 Client side of applications: code + tests done (4 Dec 2026, guide 40), awaiting
  the owner's phone check.** App only (API already had list/accept/decline/cancel). Applicant
  card with photo, rating, gigs done, badges, note; pending first; slots counter; Accept
  hidden when full/not open; decline asks first; `SLOTS_FULL` refreshes; cancel needs a
  reason (sent as `reason`). Jest 142 passed, tsc + lint clean, Android export OK.
- **F2.3 Post a job + My posts: done (4 Dec 2026, guide 39), owner phone check passed.** App only (no backend or contract change). Shared rules in
  `src/lib/postJob.ts` (same limits as `PostJobBody`), visible map pin with "Pin my exact
  spot" + "Check in Maps", optional pay note, success screen `jobs/posted.tsx`, My posts
  status labels + Active/Past/All filter. Jest 134 passed, tsc + lint clean.
- **Databases:** local Docker at `0012_password_login` (head). **Supabase: `0005` as last known** (if you upgraded it since, `alembic current` in the Supabase window will say `0012_password_login`).

## Done but NOT committed yet (on top of `12f99cb`)

| Work | Guide section |
|---|---|
| Password login next to OTP: `identity.credentials` (migration `0012`), Argon2id, 5 tries -> 15 min lock, `/v1/auth/signup`, `/v1/auth/password/{login,forgot,reset}`; app screens login, otp-login, signup, forgot-password | 31 |
| F0-A step 5: `app.config.ts` (development/preview/production), `eas.json` profiles, release builds refuse unsafe API URLs, `expo-dev-client` | 32.1 |
| New sign-in screen design (app) | 32.2 |
| Admin console on real data only: KPIs from real rows (`admin/infra/kpis.py`), Refunds and Reports on the real API, fake landing-page jobs removed | 32.3 |
| `python -m gigssy.create_account` (first admin and test accounts, hidden password, audited) | 32.4 |
| Admin console password sign-in (Password + One-time code tabs) | 32.5 |
| Pre-commit audit fixes: sign-up without a code -> `INVALID_OTP` (was 404); role + audit row in one transaction; EAS project id lives in `app.config.ts` | 32.6 |
| `create_account` friendlier after a failed first run: prints the password rules first, says which rule failed, refuses the guide's placeholders (`"Your Name"`, `@example.com`), warns when the database is localhost, Ctrl+C cancels without a traceback | 32.4, 10 |
| Admin console labels made honest: sidebar said "STAFF 2FA" (there is no 2FA) -> "STAFF DECISIONS AUDITED"; menu "Orders, Refunds & DLQ" (page only shows refunds) -> "Refunds" | 33 |
| F1 part 1: `PATCH /v1/me` (+ `bio`, `profile_complete` on `/v1/me`), app `onboarding.tsx` + `edit-profile.tsx` + KYC business proof, admin Users search + detail | 34 |
| Fix: `media.erase_user` used two clocks, so `test_dpdp` failed about 1 run in 3 | 34 |
| F1 part 2: dev disk storage + `/v1/dev-storage` routes, KYC screen rework (consent, progress, reasons), `KycDecided` alert, `Checkbox`, `apiUrl()` / `storageUrl()` | 35 |
| F1 part 2.1: `SubmitKyc` requires an active `kyc_processing` consent (Trust port, Identity provides, wired in `composition.py`) | 35.1 |
| F1 part 3: profile photo: `PUT/DELETE /v1/me/avatar`, `avatar_url`, avatar uploads photo-only, Media `discard()` for replaced photos; app `Avatar` component + photo editor (contract changed: types regenerated) | 36 |
| F2.1 feed: `client_id` on `GET /v1/jobs` items; app infinite feed query, distance filter, "Load more", refresh/next-page errors that keep the tickets, poster `Avatar` via `usePublicProfile` | 37 |
| F2.2 job detail: precise apply refusal codes (`OWN_JOB`, `ALREADY_APPLIED`, `JOB_NOT_OPEN`, `SLOTS_FULL` on a full job); app `applyGate.ts`, reason card + fix, note to the client, poster photo, police badge; `PosterAvatar` component | 38 |
| F2.3 post a job: `src/lib/postJob.ts` (validation, body, status labels, filter), pin card + pay note in `jobs/new.tsx`, `jobs/posted.tsx` success screen (route in `_layout.tsx`), My posts filter in `(tabs)/post.tsx`; tests `post-job.test.ts`, `my-posts-screen.test.tsx` | 39 |
| F2.4 applications (client): `src/lib/applicants.ts`, `ApplicantCard`, `CancelGigCard`, wired in `jobs/[id].tsx`; test `applicants.test.tsx` | 40 |
| Test accounts tool: `python -m gigssy.seed_test_accounts` makes Asha (test) `9000020001` (4 open gigs) and Ravi (test) `9000020002` (1 application), both ID verified (audited `kyc.verified_for_testing`), one hidden password; `create_account.write_account()` now shared; tests `test_seed_test_accounts.py` | 41 |
| F2.5 applications tracker: `src/lib/myApplications.ts`, rewritten `(tabs)/applications.tsx`; test `applications-screen.test.tsx` | 41 |
| F2.6 notifications: `src/lib/notifications.ts`, `notification-settings.tsx` (route + Profile link), inbox routing + settings link, `useNotificationPrefs`; test `notifications.test.tsx` | 42 |
| F2.7 admin Jobs: `web/src/pages/JobsPage.tsx`, `JobDetailPage.tsx`, `pages/jobs/logic.ts` (+ test), client `listAdminJobs` / `getAdminJob` / `staffCancelJob`, types, route + nav link | 43 |
| F2.8 admin user detail: posted jobs section + linked, coloured applications in `UserDetailPage.tsx`; client-filter test | 44 |
| Docker/Supabase switch: `DB_TARGET=local\|supabase` (`config.py`), Supabase pooler tenant-id + port check, dev-only `[DEV] 401 ...` reason line, `tests/conftest.py` refuses a non-local DB; tests `test_db_target.py` + new cases in `test_passwords.py` | 46 |
| New password rules (owner, 4 Dec): 8-64, no spaces, A-Z/a-z/0-9/special, not common, not phone/email name; `models.py` `password_problems()`, router sign-up/reset `max_length=64` (login keeps 128), contract + `gen:api`, app `passwordProblems()` in `identifier.ts` used by signup + forgot-password, tool prompts; tests updated | 47 |
| F3.1 unlock: `src/lib/unlock.ts`, rewritten `unlock/[applicationId].tsx` (price, contact card); test `unlock-screen.test.tsx` | 46 |
| Session-continuity docs: `CLAUDE.md`, `docs/PROJECT_OVERVIEW.md`, `docs/ARCHITECTURE.md`, this file; `.gitignore` lets these three through | — |

**Last test runs (4 Dec 2026):**
- ~21:25 (new password rules), Docker DB: backend **307 passed**, ruff + mypy clean; app
  **165 passed**, tsc + lint clean; web **49 passed**, tsc + lint clean.
- ~21:20 (Docker/Supabase switch), Docker DB up: backend **296 passed**, ruff + format +
  mypy + import-linter clean; app **156 passed**, tsc + lint clean; web **49 passed**, tsc +
  lint clean.
- ~08:20, Docker DB up: backend **267 passed** (full run), ruff + format + mypy +
  import-linter clean; web **41 passed**, tsc + lint clean.
- ~14:50 (F2.2), **Docker Desktop was off**: backend **154 passed, 114 skipped** (every DB
  test skipped, including the new F2.2 checks in `test_jobs.py`), ruff + format + mypy +
  import-linter clean, contract re-exported and unchanged. App **121 passed** (35 new),
  tsc + lint clean, Android bundle exported (3.1 MB). **Still to run: the full backend suite
  with Docker up** (next step 1 below).

## Next steps (owner runs these by hand, in order)

1. Start Docker Desktop, then `docker compose up -d db` and run the backend tests (command in
   `CLAUDE.md`). Expect about 268 passed, 0 skipped. If any fail, paste the output in a chat.
2. Commit everything (F0 + F1 parts 1-3, both signed off; F2.1 after its phone check, or
   in the same commit if you prefer one). `docs/` stays ignored apart
   from the three files `.gitignore` lets through. No new migration in F1, so Supabase
   needs nothing for it.

**Phone check (owner), after restarting the API (both steps changed the backend):**

F2.1 Feed tab:
1. Tickets show distance ("Indiranagar • 1.2 km") and the poster's photo (initials if none).
2. Category chip, then "Within 2 km" / "Within 25 km": the list changes; an empty result
   offers "Show all categories" or "Look within 25 km".
3. Pull down: it reloads. With more than 20 gigs in range, "Load more" adds 20; at the end
   "That's every open gig within N km".
4. Stop the API and pull down: tickets stay, red "Couldn't refresh" line.
5. Location off for Gigssy: "Location is off for Gigssy" with "Allow location" / "Open settings".

F2.2 Job detail (tap a ticket), best with two accounts (A posts, B applies):
6. B sees pay with unit ("per day"), time, area with a lock (no address), "1 of 2 slots left",
   the poster's photo, "ID verified", "Police check needed" on tuition-type gigs.
7. B types a note and taps "I'm interested": "Application sent"; A sees the note in Applicants.
8. B taps the same gig again: "Your application" with status + Withdraw (no second button).
9. A opens their own gig: Applicants list, no "I'm interested".
10. An unverified account (KYC not done) sees "Verify your ID to apply" -> KYC screen.
11. A full gig (accept the last slot first) shows "All slots are taken" -> "Find other gigs".
F2.3 Post a gig (Post tab -> "Post a new gig"):
12. Leave everything empty and tap "Publish gig": every field shows its own message.
13. Stand at the place, tap "Pin my exact spot", then "Check in Maps": Maps opens on that spot.
14. Fill in a gig for later today and publish: the "Your gig is live" screen shows; Back can't re-post.
15. "View gig" opens it; "Back to My posts" shows it under Active with an "Open" badge.
16. Cancel a gig (or wait for one to expire): it moves to Past with its status.
F2.4 Applicants (A posts a 1-slot gig, B and C apply; A opens the gig):
17. Each applicant shows photo (or initials), name, rating or "No ratings yet", gigs done, badges, note.
18. "0 of 1 filled · 1 left" line; accept B: counter says "all slots taken", C has no Accept.
19. Decline C: a confirm dialog first; C's badge becomes "Declined".
20. "Cancel this gig": pick a reason (button stays off until you do), cancel; B is notified.
F2.5 Applications tab (as B from the F2.4 test):
21. A pending application shows "Applied" + "Withdraw"; withdraw asks first, then shows under Past as "Withdrawn".
22. An accepted one shows "Accepted" + "Unlock contact" (opens the unlock screen; payment refuses until Razorpay keys exist).
23. A declined one, or one whose gig was cancelled, is under Past with that label. Tapping a card opens the gig.
F2.6 Notifications:
24. Inbox: tap a "new applicant" alert -> the gig; "accepted" alert -> the unlock screen; KYC alert -> KYC.
25. Profile -> Notification settings: change radius to 10 km, set quiet hours 22:00-07:00, Save -> "Saved."; reopen: values kept.
26. Fill only one quiet-hours box and Save: a clear message, nothing saved. Untick job alerts, save; post a gig from another account nearby: no "new gig" alert.
F2.7 Admin Jobs (web, signed in as an admin; `npm run dev` in `web/`):
27. Sidebar "Jobs": every gig with status, client, slots, applied; the status chips show counts and filter; search "Indiranagar" narrows it; the URL keeps both (Back from a job keeps them).
28. Open a job: facts, applicants (links to users), status history, staff actions.
29. Cancel with a 3-letter reason: refused with a message; with a real reason + confirm: status becomes cancelled and a `job.cancel` line appears under staff actions. A reviewer account sees "Only admins can cancel jobs".
F2.8 Admin user detail: open account A (posted gigs) and B (applied): A shows "Posted jobs" with status, slots, applied; B shows applications; every gig title opens the admin job page.
F3.1 Unlock (B accepted on A's gig): B opens Applications -> "Unlock contact":
30. Price "Pay ₹29 to unlock" (the category's price) and the what-you-get list show before paying.
31. Tap Pay: "Online payment isn't switched on yet ... Nothing was charged." (expected until Razorpay).
32. (Only with a dev unlock granted, e.g. later via F3.7) the screen opens on the contact card with address + "Chat with the client".
F2.3 checks passed (owner, 4 Dec 2026). Then say "F2.1 done", "F2.2 done", "F2.4 done", "F2.5 done", "F2.6 done", "F2.7 done" and "F2.8 done" (or which item failed).

**F2.9 F2 exit test (owner) - PASSED 4 Dec 2026.** (script kept below for reference) Two phones: A = client (area 1, e.g. Indiranagar),
B = freelancer (area 2, 3-8 km away, e.g. Koramangala). API + worker running
(`python -m gigssy.workers`), admin console open. Write down every failure as "step, what
you saw".
E1. B: KYC verified, a skill that matches the gig's category, Profile -> Notification
    settings -> standing in area 2, "Use where I am now", radius 10 km, Save.
E2. A (KYC verified): post a gig in that category for later today, pinned in area 1. The
    "Your gig is live" screen shows; My posts -> Active shows it as Open.
E3. Within ~1 minute (worker running), B's inbox has a "new gig nearby" alert. Tap -> the gig.
    No alert: check the worker terminal, B's alert spot and radius, B's skills.
E4. B: "I'm interested" with a note. B's Applications tab -> Active -> "Applied".
E5. A: inbox "new applicant" -> the gig; applicant card shows B's photo/name, badges, note.
E6. A: Accept B. Counter shows the slot filled; B's inbox "accepted" -> unlock screen
    (payment refuses until Razorpay keys exist: expected, F3).
E7. Admin console: Jobs -> the gig (applicants, history open -> filled); Users -> A shows
    it under Posted jobs, B shows the application.
E8. Edge: set B's radius to 2 km and post another gig from A: B gets no alert.
**Next step: F3.2 (location block + 360° viewer/upload).** Start a new chat with:
`Read CLAUDE.md, docs/DEVELOPMENT_STATUS.md and docs/BUILD_PHASES.md. Do step F3.2 only.`
Commit F2.1-F2.8 before the test (eight steps of work are uncommitted).
At the end of each step, update this line to the next step. Note: old test accounts that submitted KYC before
consent was enforced have no consent row; the app records it on the next submit.
Earlier items still open: Supabase `0012` + first accounts (guide 32.4) if not done yet, the
firewall rule if the phone can't reach the API, `eas init` (needs an Expo account).

## Test accounts for the phone (4 Dec 2026)

In Supabase (owner's query, 4 Dec ~17:20 IST): **Asha (test)** and **Ravi (test)** exist (ID
verified, both roles), and **Santhosh** (admin + reviewer + both app roles, email on file).
Owner asked for one shared test password for all three: `python -m gigssy.set_password`
(it must meet the new rules, guide 47: `Moon1234` is refused, use e.g. `Moon@1234`)
(guide 41.1), run by the owner in the Supabase window. The numbers look like real mobiles:
never use OTP / "Forgot password" on them once MSG91 is live; delete them before launch, and
give the admin a strong password of its own before real staff use it.

## Found along the way (outside the current step)

- F2.1: the feed ticket ignores `pay_unit` (an hourly gig shows "₹200", not "₹200/hr") and
  doesn't show `client_rating` (the detail screen shows both). Candidate for F4.5 polish.
- F2.2: there is no police-verification screen in the app yet (F4.3), so the police refusal
  can only point to other gigs. The apply-ban card can't say the end date: the API only
  returns a yes/no ban flag to Jobs.
- F2.2: `jobs/[id].tsx` has three older lines over 120 characters (pay line, "Mark gig as
  done", "Unlock contact"); left alone, they're outside this step.
- F2.1: the poster photo costs one `GET /v1/users/{id}/public` per distinct poster. Fine for
  the pilot; if it shows up in latency, add a batch endpoint (guide 37).

## Blocked on outside accounts

MSG91 + DLT template (real SMS) · Razorpay keys (unlock/boost payments; the app refuses
checkout until then) · Google Cloud project (GCS uploads, Cloud Run) · Firebase (push) ·
Expo/EAS project · email provider (email reset and verification).

## Startup commands (local)

```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle; docker compose up -d db
```
```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\backend; .venv\Scripts\activate; uvicorn gigssy.main:app --reload --host 0.0.0.0 --port 8080
```
```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\backend; .venv\Scripts\activate; python -m gigssy.workers
```
```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\web; npm run dev
```
```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\app; npx expo start
```
**Use Supabase instead of Docker** (API, worker, alembic, seed tools): in that window run
`$env:DB_TARGET = "supabase"` first; the startup line must say `(Supabase)`. A new window is
back on Docker. Never run pytest in a Supabase window (it refuses anyway).
Dev OTP codes are printed in the uvicorn window as `[DEV OTP]` until MSG91 is set up.
Test commands are in `CLAUDE.md`.

## Known issues and debugging notes

- **4 Dec 2026, ~15:30: every phone/admin sign-in gave 401.** The API ran on the local DB
  (fresh window) while the accounts (`gigssy@gmail.com`, the seed accounts) were made in
  Supabase. The API and worker now print `[gigssy] database: <host> (LOCAL Docker|Supabase)`
  at startup (`shared/db.py` `database_label`, test `test_database_label.py`).

- **4 Dec 2026, ~21:00: password login 401 again** for Asha (test), Ravi (test) and the
  admin. Same cause (API on Docker, accounts in Supabase; Supabase `failed_attempts` stayed 0).
  Fix: `DB_TARGET=supabase` switch, and the API terminal now prints why a login was refused
  (`[DEV] 401 INVALID_CREDENTIALS: no account ... (database: localhost:5434 (LOCAL Docker))`).
  Guide 46.

- If DB tests show as skipped, Docker Desktop is off: start it, then `docker compose up -d db`.

- **3 Dec 2026, about 23:20 (time not observed): first `create_account` run went to localhost** (it printed
  `Database : localhost`), used the guide's placeholder name and email, refused two
  passwords as "too easy", and Ctrl+C showed a traceback. Nothing was written. Cause:
  `$env:SUPABASE_DATABASE_URL` is empty in a new window, so `DATABASE_URL` fell back to
  `.env`'s local URL. Docs and tool fixed (guide 32.4 and troubleshooting).

- **Phone can't reach the API:** the Wi-Fi profile is Public and there is no inbound rule
  for port 8080 (curl from the PC works). Fix in step 3 above.
- **Local DB is full of pytest data** (e.g. "Flaky Farhan"): expected, it is the test
  database. Supabase stays clean as long as pytest never points at it.
- **`test_dpdp.py` flake: fixed 4 Dec 2026.** Cause: `media.erase_user` wrote
  `delete_after` with Postgres `now()` and the purge compared it with the app clock; the
  Docker DB clock is about ±2 ms off Windows. Now one clock; 8/8 runs pass.
- **Stale Expo typed routes:** `tsc` rejects a new screen's href until `npx expo start`
  rewrites `app/.expo/types/router.d.ts` (git-ignored; CI doesn't have it).
- **Expo Go shows its own icon**; the real icon and splash appear only in an EAS build.
- **A stale PowerShell PATH can hide git**; open a new tab or reload `$env:Path`.
- Emails are not verified yet (someone can take an email first; reset still goes to the
  phone). `LOGIN_LOCKED` reveals that an account exists. Both accepted for now (guide 32.6).
- Supabase database password was once exposed in chat: rotate it.

## Architecture decisions log

See "Key decisions" in `docs/ARCHITECTURE.md`. Add new ones there with the date.
