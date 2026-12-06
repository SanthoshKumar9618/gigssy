# Gigssy: development status

**Last updated:** 6 Dec 2026, 20:49 IST · branch `feature/marketplace` · last commit `a54f888`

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
- **F4.6 Admin reports + police checks: code + tests done 6 Dec 2026 (guide 58), awaiting the owner's check.**
  New console page Police checks (audited 60 s certificate view, clear with a date, reject with a note).
  Reports: Open / Warned or suspended / Dismissed tabs, filter by user, "still hidden" notice; admins
  suspend and reinstate on the user page. The person now gets an inbox alert for a police decision.
  Bugs fixed: a timed suspension of an auto-hidden user never ended; a dismissed report left the user
  hidden with no way back in the console; the user page counted everybody's jobs; disabled console
  buttons looked clickable. No migration.
  Checks: backend 346 passed, ruff + mypy clean; web 66 passed; app 277 passed; tsc + lint clean; Android
  export OK. Tried in a browser on the local DB without the worker (clear, reject, dismiss, reinstate);
  a staff suspension, reviewer-only view and the alert on a phone were not tried by hand.
- **F4.5 Polish pass: code + tests done 6 Dec 2026 (guide 57), awaiting the owner's phone check.
  App only, no API change, no new package.** Offline banner above the content of every screen (`Connectivity`: judged
  from real requests + a `/healthz` check every 8 s while down; refetches when back). Loaded data and
  half-filled forms survive a failed refresh (`failedToLoad`; a 403/404 still replaces them). Unlock
  shows an error, not "Pay", when the gig didn't load. Accessibility: text contrast at least 4.5:1
  (teal and faint grey are darker), real 48 dp targets, text up to 200%, headings and alerts for
  screen readers, buttons no longer nested in the application cards. Tickets show the pay unit and
  the client's rating. Checks: app Jest 277 passed (31 suites), tsc, lint, Android export OK.
  Not checked: how it looks at large text and with TalkBack/VoiceOver on a real phone.
- **F4.4 Privacy: code + tests done 6 Dec 2026 (guide 56), awaiting the owner's phone check.
  App only, no API change.** Profile -> Privacy & your data (`/privacy`): consents on record
  (agreed/withdrawn, date, notice version) with Withdraw for the optional ones; "Download my data"
  (`GET /v1/me/data-export`) opens the phone's share sheet; "Delete my account" needs DELETE typed,
  then shows the erase date and "Undo: keep my account" (7 days, also after signing in again).
  Checks: app Jest 243 passed (30 suites), tsc, lint and Android export OK; `test_dpdp.py` 4 passed.
  Limits: the export is shared as JSON text, not a file (a file needs `expo-file-system` +
  `expo-sharing`, not installed), so a very large export may not fit Android's share sheet. After
  reopening the screen the exact erase date isn't shown (`/v1/me` only has the status).
- **F4.3 Police verification: code + tests done 6 Dec 2026 (guide 55), awaiting the owner's
  phone check. App only, no API change.** Profile -> Police verification (`/police-check`):
  status (not started / in review / verified until <date> / not accepted / expired), warning
  30 days before expiry with a renew upload, certificate photo (camera or gallery, 2000 px so the
  text stays readable) -> `uploadPhoto(..., "police_certificate")` -> `POST /v1/police-checks`;
  409 = already in review, explained. Apply gate on flagged categories: "Get police verified"
  opens the screen; "being checked" while a request is open (the profile badge only changes when
  a reviewer decides, so the job page also reads `/police-checks/me`); "expired" asks to renew.
  Not done: PDF upload (needs `expo-document-picker`, not installed; photos only for now).
- **F4.2 Report and block: code + tests done 6 Dec 2026 (guide 54), awaiting the owner's phone
  check.** Backend: Safety's `hidden_from(user)` (blocked either way) is passed by the
  composition root to Jobs (feed, applicant list) and Chat (chat list), so blocked people
  disappear from BOTH sides; Jobs/Chat never read `safety.blocks` themselves. Test
  `test_blocked_people_disappear_from_both_sides`. Contract re-exported (one docstring) +
  `gen:api` in app and web. App: "Report or block" on the gig's Posted-by card, each applicant
  card and the chat header -> `/report/[userId]` (reason chips, details, "Also block" on by
  default, separate Block with confirm, 112 line); new-gig and boost alerts also skip people
  blocked either way (`notifications.hidden_from`, test `test_no_gig_alert_across_a_block_either_way`);
  Profile -> Blocked people (`/blocked`,
  Unblock with confirm); every list refetched after a block. Error hit: the contract test
  failed after the docstring change; fixed by `python -m gigssy.openapi_export` + `gen:api`.
- **F4.1 Finish a gig + "Rate your gig": code + tests done 6 Dec 2026 (guide 53), awaiting the
  owner's phone check. App only, no API change.** Client: "Mark gig as done" asks first (open
  with a worker / filled / in progress); "Didn't show up" on an accepted worker from start
  + 30 min (BR-14) with a confirm that explains the penalty, and a hint until then. Both sides:
  "How did it go?" card on a completed gig while ratings are pending; new screen `/rate/[jobId]`
  (stars 1-5 + optional comment <= 500, one card per person, ALREADY_RATED / 72 h closed shown
  plainly); the inbox's `rate_gig` item opens it. Files: `src/lib/finishGig.ts`,
  `app/rate/[jobId].tsx`, `usePendingRatings` in queries, `ApplicantCard`, `jobs/[id].tsx`,
  `notifications.ts`, `_layout.tsx`; tests `finish-gig.test.tsx` (+ mock in job-detail test).
  Note: only workers who UNLOCKED become `completed` on the server; an accepted-but-unpaid
  worker can't be rated (server rule, unchanged).
- **F3.7 F3 exit test: Part A (chat) NOT run on phones yet. Part B (₹1 unlock + refund) is
  BLOCKED on Razorpay test keys.** Automated checks for Part A (6 Dec 2026, local DB):
  backend `test_chat.py` 7 passed (X1 live delivery + ack + read, X2 masking, X3 same
  `client_msg_id` = one message, bad token -> 4401); app `chat-socket.test.ts` +
  `chat.test.tsx` 17 passed (reconnect backoff, fresh token after 4401, heartbeat, ack/REST
  fallback, push dedupe, retry with same id). One run of 10 had 1 failing test that did not
  come back in 9 reruns (cause unknown; watch for it). Not covered by tests, phones only:
  real network drops, AppState background/foreground (X4), API restart over Wi-Fi (X5),
  React Native's own WebSocket. Checked (no values
  printed): local `PAYMENT_GATEWAY` resolves to `fake`, `RAZORPAY_KEY_SECRET` is not set, the
  `razorpay` SDK is not installed, and the app's `openCheckout` refuses on purpose until an EAS
  build with `react-native-razorpay` exists. Pre-flight: backend 341, app Jest 216, web 59 passed;
  ruff, mypy, tsc, lint clean.
- **F3.6 Admin refunds + dead letters: done 6 Dec 2026 (guide 51).** Orders page: admins get
  "Refund…" on a paid order (amount in rupees up to what is left, reason, audit note) =
  step 1; Refunds page: a different admin approves (step 2), new "Approved, sending" filter,
  Retry on failed refunds, reviewers see but can't act. New Dead letters page
  (`/admin/dead-letters`, open/all, admin Replay with confirm, 409 = failed again). Backend:
  `admin_read.orders` now also returns `payment_id` + `refundable_paise` (read-only, dict, no
  contract change; test in `test_refunds.py`).
- **F3.5 Admin orders & payments: done 6 Dec 2026 (guide 50), web only, no API change.**
  New pages Orders (`/admin/orders`, status chips + user id filter in the URL, paid total) and
  Webhook log (`/admin/webhooks`, problems only / all); "Unlocks (as a worker)" section on the
  user page. Logic in `web/src/pages/payments/logic.ts` (tested). The API returns plain dicts
  for these three endpoints, so the row types are written by hand in `web/src/api/types.ts`.
- **F3.4 Live chat (WebSocket): code + tests done (6 Dec 2026, guide 49), awaiting the
  owner's two-phone check.** App only. The old `src/hooks/useChatSocket.ts` (never used,
  never sent the auth frame, so the server would have closed it) is replaced by
  `src/realtime/chatSocket.ts` (token in the first frame, backoff 1-30 s with jitter, 4401 ->
  fresh token, ping 25 s / pong 10 s, ack-matched sends) and `ChatSocketProvider` (signed in +
  foreground only, closes in background, catch-up refetch on every "ready", pushed messages
  merged once by message_id). Thread sends over the socket, falls back to REST with the same
  `client_msg_id`; polling runs only while the socket is down. `api.socketToken()` added.
  Jest 216 passed, tsc + lint clean, Android export OK.
- **F3.3 Chat list + thread: code + tests done (6 Dec 2026, guide 48), awaiting the owner's
  phone check.** App only (REST polling stays; live socket is F3.4). `src/lib/chatOutbox.ts`:
  per-message `client_msg_id` kept through retry (before: a new id per attempt, so a retry
  could post twice), pending rows merged with server rows without doubles, mask detection,
  unread badge. Thread: Sending… / Sent / "Not sent. Tap to retry", masked-contact note with
  "Unlock contact" for the worker only, empty state. List: avatar, role, bold unread. Chat
  tab badge with total unread. Jest 206 passed, tsc + lint clean, Android export OK.
- **F3.2 Location block + 360°: code + tests done (6 Dec 2026, guide 47), awaiting the
  owner's phone check.** App only. `usePano` (signed link, refreshed every 4 min), new
  `pano/[jobId].tsx` viewer (drag sideways; `PANO_LOCKED` explained), `PanoManager` on the
  client's live gig (add/replace from the gallery as `job_360` at 4096 px, view, remove with
  confirm), `LocationBlock` takes `hasPano` + `onOpenPano` (button only after unlock and only
  if a photo exists), unlock contact card and the "gig posted" screen point to it.
  Jest **199 passed**; the flaky test was `feed-screen` going over Jest's 5 s default under
  parallel load: `testTimeout` 15000 in `app/package.json`. Note: typed routes regenerate
  only when `expo start` runs; a new screen fails `tsc` until then.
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
| Phone and email rules (owner, 4 Dec): phone 10 digits, `+91` optional (API `IndianPhone`/`Identifier`, `normalise_indian_phone`, app + console `toIndianE164`, CLI tools); email required at sign-up, stricter format (server, app, console); tests `test_contact_rules.py`, `phone.test.ts`, `identifier.test.ts`, `logic.test.ts` | 48 |
| F3.2 360°: `usePano`, `pano/[jobId].tsx`, `PanoManager`, `LocationBlock` props, wiring in job detail / unlock / posted / `_layout`; jest `testTimeout`; test `pano.test.tsx` | 47 |
| F3.3 chat: `src/lib/chatOutbox.ts`, rewritten `chat/[conversationId].tsx`, list avatars in `(tabs)/chat.tsx`, unread badge in `(tabs)/_layout.tsx`; test `chat.test.tsx` | 48 |
| F4.6 admin: backend `safety` (service, postgres, router), `notifications` (police alert), `trust` (audit note), `jobs/infra/postgres.py` (count per client), `composition.py`; web `PoliceChecksPage`, `police/`, `safety/`, `ReportsModerationPage`, `UserDetailPage`, `Notice`, `App`, `Layout`, `global.css`, API client; app `lib/notifications.ts`; contract + both `schema.d.ts`; tests | 58 |
| F4.5 polish: `src/api/connectivity.ts`, `online.ts`, `queryState.ts`, `client.ts`/`instance.ts` (`onReachable`), `src/ui/OfflineBanner.tsx`, `src/components/RefreshNote.tsx`, `theme/tokens.ts`, UI kit (Text, TextField, Button, Chip, TextLink, PasswordField, Avatar, Screen), `JobTicketCard`, most screens; tests `polish.test.tsx`, `ui`, `unlock-screen`, `applications-screen` | 57 |
| F4.4 privacy: `src/lib/privacy.ts`, `app/privacy.tsx`, `useConsents`, Profile link, route; test `privacy.test.tsx` | 56 |
| F4.3 police: `src/lib/policeCheck.ts`, `app/police-check.tsx`, `usePoliceCheck`, `applyGate.ts` (police fix, in-review/expired cards), `jobs/[id].tsx`, Profile link, route; tests `police-check.test.tsx`, `job-detail-screen.test.tsx`, `apply-gate.test.ts` | 55 |
| F4.2 report/block: backend `safety` `blocked_either_way`/`hidden_from`, `jobs` feed + applicants filter, `chat` list filter, `composition.py`, test in `test_safety.py`, contract + both `schema.d.ts`; app `src/lib/safety.ts`, `app/report/[userId].tsx`, `app/blocked.tsx`, `useBlocks`, links in `ApplicantCard`/`jobs/[id].tsx`/chat thread, Profile link, routes; test `safety.test.tsx` | 54 |
| F4.1 finish a gig: `src/lib/finishGig.ts`, `app/rate/[jobId].tsx`, `usePendingRatings`, `ApplicantCard` no-show, confirm + rate card in `jobs/[id].tsx`, inbox `rate_gig`, route in `_layout.tsx`; test `finish-gig.test.tsx` | 53 |
| F3.6 admin: `web/src/pages/payments/RefundForm.tsx`, `DeadLettersPage.tsx`, refund + retry in `OrdersPage.tsx`/`PaymentsRefundsPage.tsx`, client `requestRefund`/`retryRefund`/`listDeadLetters`/`replayDeadLetter`, logic + tests; backend `payments/infra/admin_read.py` orders query, `tests/test_refunds.py` | 51 |
| F3.5 admin: `web/src/pages/OrdersPage.tsx`, `WebhooksPage.tsx`, `pages/payments/logic.ts` + test, client `listOrders`/`listUserUnlocks`/`listWebhooks`, types `AdminOrder`/`AdminUnlock`/`WebhookEvent`, routes + nav, unlocks section in `UserDetailPage.tsx` | 50 |
| F3.4 live chat: `src/realtime/chatSocket.ts`, `ChatSocketProvider.tsx` (in `_layout.tsx`), `api.socketToken`, socket-aware `useMessages`, socket send in the thread; old `useChatSocket` hook removed; test `chat-socket.test.ts` | 49 |
| Session-continuity docs: `CLAUDE.md`, `docs/PROJECT_OVERVIEW.md`, `docs/ARCHITECTURE.md`, this file; `.gitignore` lets these three through | — |

**Last test runs (4 Dec 2026):**
- ~22:05 (phone + email rules), Docker DB: backend **341 passed**, ruff + format + mypy
  clean; app **192 passed**, tsc + lint clean, Android export OK; web **49 passed**, tsc + lint clean.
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
F3.2 360° (A = client, B = accepted freelancer):
33. A: take a photo in the camera's Panorama mode; open your live gig -> "Add 360° photo" -> pick it: card says "Replace photo", "View" opens the viewer; drag sideways.
34. B before unlock: Location says the 360° photo appears after unlock, no button. (After an unlock: "360° entrance view" opens it.)
35. A: "Remove" asks first; afterwards the card offers "Add 360° photo" again.
F3.3 Chat (A and B after an accept):
36. B sends "call me 98765 43210": both see "[phone hidden until unlock]" and the note; B has "Unlock contact", A doesn't.
37. Turn on airplane mode, send: "Sending…" then "Not sent. Tap to retry"; airplane off, tap: it sends once (A sees one copy).
38. A's Chat tab shows a red badge with the unread count; opening the chat clears it within ~15 s.
F3.4 Live chat (two phones in one chat, API running):
39. Messages appear on the other phone within a second (no "Offline" line under the name).
40. Airplane mode on one phone: the line says "Offline: checking ..."; send fails -> retry after airplane off; it reconnects by itself and shows missed messages, no duplicates.
41. Put the app in the background for a minute, message it from the other phone, come back: the message is there.
F3.5 Admin orders (console, API running):
42. Orders: chips filter by status; paste a user id + Apply filters; a bad id shows "Paste the full user id"; Clear resets.
43. A user who paid an unlock: their page shows "Unlocks (as a worker)" and the link opens Orders filtered to them.
44. Webhook log: "Problems only" is empty on a clean DB; "All events" lists webhooks once Razorpay test keys exist.
F4.6 Admin (console as an admin, with the API **and the worker** running):
71. Send a police certificate from the phone. Console > Police checks > Review: the photo shows and the link expires after 60 s.
72. Clear it with a future date: the phone gets an inbox alert, and tapping it opens the police-check screen.
73. Send one from another account and reject it with a note: that phone's alert says it was rejected, without showing the note.
74. Report a test user, then suspend them for 1 day from Reports: the report moves to "Warned or suspended".
75. On that user's page, reinstate them: after the worker runs and you refresh, the badge is active again.
F4.5 Polish (one phone, one open gig in the feed):
66. Open Jobs, then turn on airplane mode and pull down: the gigs stay, the amber "No connection to Gigssy" strip shows. Turn it off: the strip goes within about 10 seconds by itself.
67. Profile -> Edit profile, type a new name, airplane mode on, switch to another app and back: the typed name is still there.
68. Phone settings -> largest font: check Jobs, a gig page, Applications, Chat and Sign in for cut-off or overlapping text.
69. TalkBack on: on Applications, swipe reaches "Unlock contact" and "Withdraw" separately; a gig ticket reads the pay with "per hour" or "fixed".
70. Look at the new darker teal buttons, taller chips and star rating: say if you don't like the look.
F4.4 Privacy (one phone; use a throwaway test account for 64-65):
62. Profile -> Privacy & your data: the consents you gave are listed; Terms/Privacy have no Withdraw. Withdraw "ID verification" (if listed) -> it shows "Withdrawn".
63. "Download my data" -> the share sheet opens; save it and check it holds your own profile.
64. "Delete my account" stays disabled until you type DELETE; then the card shows the erase date, 7 days ahead.
65. Sign out, sign in again: the screen still says "Deletion requested". Undo -> the delete form is back and the account works.
F4.3 Police verification (one phone with verified KYC; admin console for the decision):
58. Open a tuition (flagged) gig: "This gig needs a police verification" -> "Get police verified" opens the screen ("Not started").
59. Take a photo of a certificate -> preview -> "Send for review" -> "We're checking your certificate"; the tuition gig now says "being checked".
60. Console (reviewer) clears it with a valid-until date: the screen shows "Verified until <date>" and the tuition gig shows "I'm interested".
61. Reject one instead: the screen shows "Not accepted" with "Upload again".
F4.2 Report and block (two phones, A = client with an open gig, B = worker who applied and chats with A):
54. B: gig page -> "Report or block" -> Send without a reason says "Choose what happened"; pick a reason, untick "Also block", Send -> "Thanks for reporting"; console Reports shows it.
55. B: "Report or block" -> Block -> confirm -> "is blocked". B's feed no longer shows A's gigs; B's chat list no longer shows A. A posts a new gig near B's alert spot: B gets no "New gig near you".
56. A (without doing anything): B is gone from the applicant list and from A's chat list.
57. B: Profile -> Blocked people lists A -> Unblock -> confirm: A's gigs and the chat come back on both phones.
F4.1 Finish a gig (two phones, a gig where B is accepted AND unlocked; for no-show use a gig
that started 30+ min ago; API + worker running):
49. A on the gig: before start + 30 min each accepted worker shows "you can mark a no-show from <time>".
50. After start + 30 min: "Didn't show up" -> confirm explains the penalty -> worker shows "No-show"; B gets a no-show inbox item.
51. A: "Mark gig as done" asks first; after confirming the gig shows completed and a "How did it go?" card.
52. Both inboxes get "How was <gig>?"; tapping opens Rate your gig. Send without stars -> "Tap the stars"; 4 stars + comment -> "Thanks for rating".
53. Open the rate screen again: "Nothing to rate". B's rating shows on A's profile (and the reverse).
F3.6 Refunds and dead letters (console, two admin accounts):
45. Admin 1: Orders -> a paid order -> Refund… -> "39.01" on a ₹39 order says "more than is left"; a 3-letter note is refused; a valid request says a second admin must approve.
46. Admin 1 on Refunds: the row says "Needs another admin". Admin 2: Approve -> status approved, then processed once the worker runs (needs Razorpay test keys; with the fake gateway it processes locally).
47. A reviewer account sees Refunds and Dead letters but no Approve / Retry / Replay / Refund buttons.
48. Dead letters: "Open" is empty on a clean DB ("Nothing is parked").
F2.3 checks passed (owner, 4 Dec 2026). Then say "F2.1 done", "F2.2 done", "F2.4 done", "F2.5 done", "F2.6 done", "F2.7 done" and "F2.8 done" (or which item failed).

**F3.7 F3 exit test (owner). Part A not run on phones yet; Part B waiting for keys.** Write down failures as "step, what you saw".
Part A, chat (now): two phones, A = client, B = worker, B accepted on one of A's gigs; API +
worker running (`python -m gigssy.workers`).
X1. A and B open the same chat. Each sends 3 messages: each appears on the other phone within
    ~1 s, once, in order; no "Offline" line.
X2. B sends a phone number: both see "[phone hidden until unlock]" and the explanation card;
    B sees "Unlock contact", A does not.
X3. B: airplane mode, send "test 1": "Not sent. Tap to retry". Airplane off: the line goes back
    from "Offline" to nothing by itself (no app restart); tap retry: A sees "test 1" exactly once.
X4. B: home button for 2 minutes; A sends 2 messages. B reopens: both are there, once each;
    the Chat tab badge shows the unread count and clears after opening the chat.
X5. Stop the API for 30 s while both chats are open, start it again: both phones reconnect by
    themselves within ~30 s; send one message each way: no duplicates.
X6. Kill and reopen the app on A: history loads, no duplicate bubbles.
Part B, money (BLOCKED until Razorpay test keys; then follow these in order):
Y0. Owner setup: Razorpay dashboard in Test mode -> API keys + webhook secret into
    `backend/.env` (`PAYMENT_GATEWAY=razorpay`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`,
    `RAZORPAY_WEBHOOK_SECRET`); `pip install -e ".[razorpay]"` in `backend/`; a public tunnel to
    `/v1/webhooks/razorpay` as the dashboard webhook URL; admin Prices: unlock = ₹1 for the test
    category; app: EAS dev build with `react-native-razorpay` and `openCheckout` wired (a code
    step for Claude when the keys exist).
Y1. B: Unlock contact -> pays ₹1 with a Razorpay test card/UPI. The screen polls and shows the
    contact card only after the webhook (not on the checkout's success callback).
Y2. Console: Orders shows the order `paid`; Webhook log "All events" shows `payment.captured`
    handled; B's user page lists the unlock.
Y3. Admin 1: Orders -> Refund… ₹1, reason goodwill, note. Admin 1 cannot approve it.
Y4. Admin 2: Refunds -> Approve. The worker sends it; status becomes `processed`; the order
    shows `refunded`; Razorpay dashboard shows the refund.
Y5. Console: Dead letters "Open" is empty; KPI ledger check shows 0 unbalanced.
When Part A passes say "F3.7 A passed"; F3 closes when Part B passes too.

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
**Next step: F4.7 (admin: no-show disputes, deletion tracker, KPI page).** Owner still to run: F3.7 Part A (chat), F4.1 checks 49-53,
F4.2 checks 54-57, F4.3 checks 58-61, F4.4 checks 62-65, F4.5 checks 66-70 and F4.6 checks 71-75; F3.7 Part B waits for Razorpay test keys. Start a new chat with:
`Read CLAUDE.md, docs/DEVELOPMENT_STATUS.md and docs/BUILD_PHASES.md. Do step F4.7 only.`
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
