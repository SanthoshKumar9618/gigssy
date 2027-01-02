# Gigssy: development status

**Last updated:** 2 Jan 2027 IST · branch `feature/marketplace`; `master` and `main` are on the same commit `e281529` (A2 to A5), pushed 31 Dec after all GitHub tests passed; API and worker are live on Railway with it. Newest migration: `0046_reminders`: on local and demo (checked 2 Jan); Supabase: run by the owner 2 Jan, output not seen. `0045_staff_notes`: on Supabase since 31 Dec (owner), on local and demo (checked 2 Jan). Before it `0041_staff_second_step` (A5): on local `gigssy` and `gigssy_demo` (checked 31 Dec); Supabase: run 31 Dec (owner's output: `0040 -> 0041`, DONE); on Railway since 31 Dec, 15:19. Before it `0040_contact_changes` (A4): on local `gigssy` and `gigssy_demo` (checked 31 Dec); Supabase: run 31 Dec (owner's output: `0039 -> 0040`, DONE); on Railway since 31 Dec, 15:19. Before it `0039_legal_holds` (A3): on local `gigssy` and `gigssy_demo` (checked 31 Dec); Supabase: run 31 Dec (owner's output: `0039_legal_holds (head)`); on Railway since 31 Dec, 15:19. Before it `0038_cases_without_a_gig` (A2): on local `gigssy` and `gigssy_demo` (checked 31 Dec), Supabase: `alembic upgrade head` found nothing left to run on 31 Dec (owner's output), so it has it too; three tries before that timed out while connecting, cause unknown, just try again; before it `0037_list_indexes`: on local `gigssy` and `gigssy_demo` with all 12 indexes (checked 31 Dec); Supabase: the owner says it is run, not checked by Claude. `0036_completed_filled_slots`: local `gigssy` and `gigssy_demo` have it (checked 31 Dec); the owner ran it on Supabase on 31 Dec (their report, not checked by Claude); Railway has both since the deploy of 31 Dec, 10:14

Keep this file current at the end of every significant task: replace stale lines instead of
only adding. Per-item phase status lives in `docs/BUILD_PHASES.md`; the full how and why
of each step is in `DEVELOPER_GUIDE.md`.

## Where we are

- **Phone notifications: grouped, clearer, missing ones added (2 Jan 2027, guide 199, no migration, not committed).**
  Six groups in the phone's settings; a tap opens the right page; "New message from <first name>"; nearby gigs show pay, day, time and area. New alerts: gig starts in 2 hours, not chosen, new rating, boost on, plan on, plan renewed by autopay, gig is full (people still waiting, once per gig), free days, account open again.
  Decided: no message text and no stars in a push.
  Checks: app 1,119 passed (94 suites), types, lint and Android bundle clean. Backend in two halves: 1,275 passed, 0 failed, 8 skipped (they need Redis, not running). An older test failed first: its stand-in phone took 3 values, a push now has 4 (`test_staff_messages.py`, fixed). ruff, format, mypy and import contracts clean.
  **End-to-end, speed and traffic (2 Jan, on this PC, throwaway database, Firebase replaced by a stand-in):** one whole gig with real API and worker: all alerts arrived, under 1 s each (reminders within a minute), a worker restart lost and repeated nothing. Gig list, 95% of requests: 30 people 125 ms, 60 people 260 ms, 100 people 3.6 s on one process (too slow) and 156 ms on two. 40 gigs at once: 95% announced in 8 s. Console 327 and website 47 tests passed.
  Found and fixed: the "starts soon" search read the whole gigs table (`hired.py`, uses an index now). Open: 100 people on one process; the 8 Redis tests.
  **Not checked:** a real push on a phone; the seven group names in Hindi, Kannada and Telugu (native reader); whether the live server has Firebase switched on. Server texts are English only, as before.
  **Needs:** a Gigssy development build made with `google-services.json` (Expo Go can't receive pushes), API and worker restarted. Firebase is set up in the local `backend/.env`.
- **Receipts as PDF and payment pages (2 Jan 2027, 09:07, guide 198, no migration of its own, not committed).**
  Console: "Receipt" on paid orders, print or save as PDF (`GET /admin/v1/payments/{id}/receipt`). App: "Save as PDF" (new package `expo-print`, needs a new build), full pages for opening, waiting, paid and not finished, for plans and boosts. Boost receipts show GST.
  Checks: app 1,108 passed, console 327 passed, types, lint and Android bundle clean; backend types and lint clean.
  **Backend tests NOT run:** the local database is at 0045 and the code needs `0046_reminders`. After `alembic upgrade head`: `python -m pytest -q tests/test_my_money.py tests/test_boosts.py tests/test_order_check.py` (3 new checks: staff receipt, GST on a receipt, a boost whose webhook was lost), then all.
  **Not checked:** on a phone; real or sandbox payment; the nine new texts in Hindi, Kannada and Telugu.
- **Calendar, part 2: own reminders (2 Jan 2027, 09:05, guide 197, migration `0046_reminders`, not committed).**
  Calendar, a day, "Add reminder": text, day, time, told at that time, 1 hour or 1 day before. Purple dot, "My reminders" list, change and delete. The worker sends due ones every minute to the inbox and the phone. Endpoints: `GET /v1/me/reminders`, `PUT` and `DELETE /v1/me/reminders/{id}`.
  Decided: quiet hours don't hold a reminder, the main notification switch does; 100 still to come per person; kept a year; deleted with the account. A tap opens that day (guide 199).
  Checks: app 1,115 passed (94 suites), types, lint and Android bundle clean; console types clean. Backend in two halves on throwaway database copies: 1,266 passed, 8 skipped, 2 failed when the database connection dropped on a busy PC (`test_plan.py`, `test_routes.py`); both pass alone. Migration tried up, down and up again on a copy. Looked at as pictures drawn from the real pages.
  **Not checked:** on a phone; 19 new texts each in Hindi, Kannada and Telugu (native reader). Phone notifications need a Gigssy development build, not Expo Go (Firebase itself is set up locally); without it only the inbox. On the live server the calendar says "Couldn't load your reminders" until the update around 22 Jan.
  **Next (owner):** restart API and worker, try one reminder on the phone.
- **Payment screens: six fixes (2 Jan 2027, 08:30, guide 196, app only, no migration, not committed).**
  Receipt opens directly; after a paid boost "Back to my gig" and "See the receipt"; slow boost payment "Check again" and "Get help"; "GST included" on the boost page; "Refund rules" on both payment pages; My plan shows a payment that is still waiting. Also: a boost whose gig closed while paying now says that the money comes back, and the "Paid" badge on a receipt is centred.
  Checks: app 1,097 passed (93 suites), types, lint and Android bundle clean. Looked at as pictures drawn from the real pages.
  **Not checked:** on a phone; the seven new texts in Hindi, Kannada and Telugu (native reader); any real or sandbox payment (needs a new app build and the Cashfree webhook).
- **"What do you need?" on My gigs, part 2 of ready-made jobs (2 Jan 2027, guide 195, app only, no migration, not committed).**
  Five category tiles and "All categories" under the applicants card; each opens `/jobs/new?category=<code>`. Same five first on the Post page.
  Bug found and fixed: after the ID check, "Post again" did not come back to its form (`again` was not an allowed return address).
  Checks: app 1,090 passed (93 suites), types, lint and Android bundle clean. Looked at as a picture drawn from the real page.
  **Not checked:** on a phone; "What do you need?" in Hindi, Kannada and Telugu (native reader). **Next:** owner's phone check.
- **Ready-made jobs in "Post a gig", part 1 (2 Jan 2027, guide 194, app only, no migration, not committed).**
  Step 1: category row with "Change", three jobs per category (20 categories), "Write my own", detail chips, pay type under the amount. Asks before it replaces the client's own text.
  Checks: app 1,080 passed (93 suites), types, lint and Android bundle clean. Error met: "BHK" was left in English letters and the language test refused it; now in each script. Looked at as pictures drawn from the real page (English, Telugu).
  **Not checked:** on a phone; the Hindi, Kannada and Telugu words (about 180 each, native reader). Category names come from the server in English, as before.
  **Next:** owner's phone check of part 1 (no result recorded here yet).
- **My gigs tidied, calendar beside the bell, paging (2 Jan 2027, guide 193, no migration, not committed).**
  Owner: the page wasted space. Title and count row removed, one line for ended gigs, 20 gigs a page with "Load more". `GET /v1/me/jobs` got `limit` and `after`.
  Checks: app 1,056 tests, types, lint; backend all tests passed once (run in two parts on a busy PC: 3 tests failed there and pass when run again: one test read only the first 50 gigs of its spot, fixed; one hit the 3 s query limit; the boost test's cause is unknown, watch it). Looked at as a picture drawn from the real page. **Not checked:** on a phone. With the live server (no paging yet) the app shows its 50 newest gigs, as before.
  **Owner's rule:** don't ask about committing; they will say when.
- **Post again (2 Jan 2027, guide 192, app only, no migration, not committed).**
  Button on a client's completed, expired or cancelled gigs (list and gig page): opens the post form filled in, asks only day and time.
  Checks: app 1,053 tests, types, lint and Android bundle clean. Error met: one new test lacked the query client; it now uses the file's `show()` helper.
  **Not checked:** on a phone; the button's Hindi, Kannada and Telugu words (native reader). Works with the live server as it is.
- **Calendar, part 1 (2 Jan 2027, guide 191, no migration, not committed).**
  Calendar button beside the bell and on Applied: a month with dots, and per day the gigs you work on, posted or saved, what was earned, and days off. New endpoint `GET /v1/me/calendar`.
  Checks: app 1,053 passed (with Post again), admin 323; types, lint, import rules and Android bundle clean; backend full run 1,259 passed, 8 skipped. Looked at as pictures drawn from the real page.
  **Not checked:** on a phone; the new Hindi, Kannada and Telugu words (six each, native reader). The app needs the new API version, so on the live server the calendar shows an error until the update around 22 Jan.
  **Next:** part 2 is built (see above). Then the owner's 10 screens.

- **Keyboard no longer covers the box being typed in (1 Jan 2027, guide 190, no migration).**
  Android only, all forms, gig chat and help case: `app/src/ui/Keyboard.tsx`. App 1,034 tests passed, types, lint and Android bundle clean.
  **Not checked:** on a real phone. Owner: sign-up, tap Password then Confirm password; the box must stay above the keyboard. Also send a chat message.
- **Live server still runs `e281529` (1 Jan 2027).** `66c148e` is on `main` and `master` with green checks. Railway refused the update: "Deploys on free and trial plans are paused temporarily."
  Owner (2 Jan 2027): paid plan after the free trial, around 22 Jan; don't ask before. Then: Redeploy the API first (it runs migrations 0042-0046), then the worker, both at commit `66c148e` or newer.

- **Password reset by email only; new sign-in, sign-up, reset and 18+ terms pages (1 Jan 2027, guide 189, no migration).**
  The reset code never goes by SMS (owner's decision: no DLT yet). Sign-up fields unchanged. One layout for all of them: `app/src/components/AuthPage.tsx`.
  Checks: app 1,034 passed, tsc and lint clean; backend: types and lint clean, every test passed, run in two parts (last part: 807 passed, 8 skipped). Met: two tests in `test_b5_adapters.py` failed because production now needs a real email sender and their settings had none; added there. Looked at all eight screens as pictures drawn from the real screen code.
  **Not checked:** on a phone or emulator (under 1 GB of memory free on the PC); the keyboard over the longer forms; the new Hindi, Kannada and Telugu lines (two each, native reader).
  **Before release:** `EMAIL_PROVIDER` on the server must be `msg91`, or the new version refuses to start; an account without an email can't reset its password itself; it must write to support.

- **Final logo in the app, admin and website (1 Jan 2027, guide 188, no migration, pushed as `c059297`, on `main` and `master`, all four GitHub checks passed).**
  New ticket icon, lettering and tagline "Post your work, Find your gig." All files come from `app/scripts/brand_assets.py` + `brand/`. App: icon, splash, sign-in, headers, and new one-colour icons for Android. Admin: logo and its first browser-tab icon. Website: header, footer, tab icon, share picture.
  Decided (owner, 1 Jan): only the logo, icons, splash and browser bar use the new blue and orange; buttons and text keep the old colours.
  Checks: app 1,029, admin 323, website 47 passed; tsc, lint, Android export clean; website and admin sign-in page seen in the browser.
  **Not checked:** the app on a phone. The new app icon and splash need a new build (Expo Go shows its own icon). `Gigssy_Admin_Guide.pdf` has the new logo on its cover (its pictures never showed a logo).

- **Console: clearer Plans and GST page and Overview (1 Jan 2027, guide 186, 187, no migration, console only, pushed as `7aa7b47`).**
  Plans as cards (price, GST, fee, what is left), change button at the top. Overview (second try, the owner did not like the first): five coloured tiles, "Needs attention" with "All clear" and "Good to know" beside it, two charts of 12 weeks (admins only); each queue shown once. No number is calculated differently. Checks: admin 323 passed, tsc and lint clean; seen in the browser at computer and phone width on a copy of the demo database.
  **Guide for the admins (12:15): `Gigssy_Admin_Guide.pdf`** in the main folder, 16 pages: why each page is there, how to use it, how to read each graph, and a checklist (Clear / Too much / Not good per page, six questions). Made from demo screenshots. Git ignores `*.pdf`, so it is only on this PC. **Next:** the admins fill in the checklist; change the console from their answers.

- **A7 to A10, share buttons, demo data, load and security tests, guide (31 Dec, 17:08, guide 180-185, migrations `0044`, `0045`, pushed as `78c4189`, not live).**
  A7: remove one photo, name or text that breaks the rules (person's page). A8: "Ask the bank now" (Orders). A9: a message to one person; announcements to a city or role, a second admin approves, 2 a day, sent by the worker in batches. A10: staff notes; page "To decide" with every waiting item and who is on it. Share: gig and own profile in the app; every page in the console (no phone, email or ID details).
  **What each section is for and how its numbers are worked out: `APP_AND_ADMIN_GUIDE.md`** (new, in the main folder).
  Demo data: `seed_demo` was broken by A5 (staff code) and by "police checks off"; fixed, run in full on a copy, and it now has one example of each new tool. `--online` keeps six people online. `run_demo` turns the staff code off for the local demo only.
  Security finding, fixed: `GET /v1/users/{id}/public` answered without signing in; it needs a token now. The new test `test_every_endpoint_is_guarded.py` checks all endpoints by itself.
  Load (one process, this PC, 100,000 people): 500 people in chats at a normal pace + 100 browsing: 757 of 757 messages live, 95% under 195 ms, no errors. 500 people typing non-stop + 150 browsing is too much for one process (8 to 18 s). About 14,000 open gigs within 10 km make the gig list 0.2 s.
  Checks: full runs, all green: backend 1,254 passed, 8 skipped; app 1,029; admin 322; website 47; ruff, mypy, import contracts, tsc, lint, Android export. Console tried in the browser on a demo copy.
  **Not checked:** anything on a phone; the new Hindi, Kannada and Telugu words (native reader); load on the real server. The app's share text has no link: add the store link at release.
  **Next (owner):** run the four migrations on local and demo, fill the demo again, look at it; then merge `feature/marketplace` to `main` and `master` (that puts it live).
- **A6: undo "done", hide a gig, client no-show (31 Dec, 16:12, guide 179, migration `0043_gig_corrections`, not committed).**
  Console, a gig's page (admins): "Not done yet…" (within 48 hours, not when rated or when a worker marked the pay as received), "Hide…" and "Show again…", each with a reason. Disputes: when agreeing with a worker, "the client didn't come: count it". No-shows lists both kinds. App: the client sees "Gigssy is checking this gig" and can't boost it; inbox messages for all of it.
  Decided: the reason is never shown to the person; a client no-show blocks nothing by itself, the third in 30 days goes to the reports queue; "No-shows" in the numbers keeps meaning workers.
  Checks: backend 1,226 passed, 8 skipped, 3 not passed on a busy PC (two connection timeouts of the tests' own helper, one 3 s query limit); all three pass alone, and the helper now waits 15 s. App 1,024, admin 307. Tried in the browser.
- **Online, offline, last seen (31 Dec, 15:40, guide 178, migration `0042_presence_hidden`, not committed).**
  App: green "Online" or red "Last seen ..." in the chat list, chat header, a person's page, applicants and favourites. Settings: "Show when I'm online" (on by default); off = nobody in the app sees it. Console: Users has the column "App", the tabs Online and Offline and "N online now"; also on a person's page. Admins always see it, with "hidden in the app"; reviewers see what other people see.
  Decided: online = the app is open and gave a sign in the last minute, so a closed app turns red after a minute or so. The console doesn't count as the app. Hidden, blocked and "never opened" look the same to others. The person can still see others while hiding (WhatsApp doesn't allow that; easy to change).
  Checks: backend 1,216 passed, 8 skipped, 2 failed in one full run on a busy PC (`test_partitions_created_ahead_and_idempotent`, `test_my_work_is_counted_from_my_gigs`); both passed when run again alone on both test copies, cause not found (the error text was not kept), so watch them in the next full run. App 1,022, admin 304, website 47 passed; types, lint and the Android bundle fine. Tried in the browser with real connections. Not tried on a phone.
  **Not checked:** the app on a phone; Hindi, Kannada and Telugu words (native reader). The privacy page has a new line about it: for the same lawyer check as A3, before the website upload.
  **Next (owner):** run `0042`, restart API and worker, commit. Then A6.

- **Step A5: second sign-in step for staff (31 Dec, 15:03, guide 177, migration `0041_staff_second_step`, commit `e281529`).**
  After the password, staff enter a code from an authenticator app; without it every `/admin/v1` endpoint answers 403 `SECOND_STEP_NEEDED`. Set up at the first sign-in, ten recovery codes, asked again after 12 hours, five wrong codes = 15 minutes. "My sign-in code" (link at the name in the menu): new recovery codes, another phone. Staff page: who has set it up, and "Reset code" for a colleague. The mobile app doesn't ask for it.
  Only admin, phone and codes lost: on the server `python -m gigssy.staff_role --phone 98... --reset-second-step`.
  Setting `STAFF_SECOND_STEP` (on by default); `false` only works locally, staging and production refuse to start. New package in `admin/`: `uqr` (QR code, no dependencies).
  Decided: TOTP and not SMS (our SMS is not reliable yet, and a number can be taken over). **Known gap:** until a person has set it up, or after a reset, the password alone lets somebody set it up; they are told by inbox and email, and the Staff page shows "not set up". So: everybody sets it up on the day it goes live.
  Error met: ten tests of "good production settings" failed, because the test setup turns the step off; those settings now turn it on.
  Checks: backend: full run 1201 passed, 8 skipped, 10 failed for the reason above; those 10 pass after the fix (the affected files were run again, not the whole suite); `0041` up, down, up on a throwaway copy; admin 300; app 1010; ruff, mypy, import rules, tsc, lint 0; Android bundle built. Website not touched. In the browser on a copy of the demo data: set up, recovery codes, asked again after 12 hours, wrong code, Staff page, audit log. The QR code was read back with a separate decoder; the code came from a script, **not from a real authenticator app**. Resetting a colleague is covered by API and page tests, not by the browser try. Copies deleted.
  **Next (owner):** restart API and worker; set up your own code with a real phone. The email needs the same MSG91 template as A4 (`{{changed}}` = "staff sign-in code"). Then A6.

- **Step A1: support contact (31 Dec, 14:14, setting only).** `SUPPORT_EMAIL` is set on the Railway service `gigssy`; the live `/v1/meta` returns it (checked), so the app and website show it. No phone and no reply time (owner's choice); add `SUPPORT_PHONE` / `SUPPORT_REPLY_HOURS` there later. A5 is built since.

- **Step A4: new phone or email, lost both, number of someone else (31 Dec, 14:10, guide 176, migration `0040_contact_changes`, commit `e281529`).**
  App: Settings, Mobile number / Email: code to the new one plus the password; other phones are signed out. Console: "Phone and email changes" on a person's page (lost both / number is someone else's) and a page "Phone and email" where a second admin decides. Inbox and push always; an email to the old address too, once its template exists.
  Decided: staff only set a new email, which also takes the lost number and the password off; the person proves a new number themself. A number only typed at sign-up goes to whoever proves it. Staff accounts are changed on the server only. Accounts without a password are told in the app how to get one.
  Found while trying it: "Forgot password" ignored accounts without a phone. Fixed.
  Checks: backend 1194 passed, 8 skipped (throwaway copies; `0040` up, down, up); admin 292; app 1010; ruff, mypy, import rules, tsc, lint 0; Android bundle built. Website not touched. Copies deleted. In the browser on a copy of the demo data: one admin asked, the other approved, inbox and email notice came. The removal of the old number was added after that browser try and is covered by an API test only.
  **Not checked:** the app on a phone with a real SMS; Hindi, Kannada and Telugu words (native reader).
  **Next (owner):** restart API and worker. For the warning email: make an MSG91 email template with `{{changed}}` ("mobile number" or "email address") and set `MSG91_EMAIL_NOTICE_TEMPLATE_ID` for the worker (and API); without it only inbox and push are sent and the worker logs `contact_notice_not_sent`. A lawyer should see the 180 days together with the A3 text.

- **Step A3: evidence holds (31 Dec, 13:05, guide 175, migration `0039_legal_holds`, commit `e281529`).**
  An account isn't erased while an admin holds it (reason, 1-180 days, released only by another admin), a report for harassment, fraud or unsafe is open, or a case about the person runs (30 days at most when it waits for an answer). It goes on by itself afterwards. An admin can read the chat of one report's gig; each look is audited (`report.chat_view`).
  Console: "Keep from being erased" on a person's page, "Read their chat" on a report, tab "On hold" on Deletions. Fixed there on the way: the "Undone" tab was always empty (the API says `cancelled`), and the module `trust` was missing from the erasure steps.
  Decided: the held person isn't told by the app (it would warn them), other than the plan's "tell the user" rule; the privacy page, delete page and the app's delete screen (4 languages) say in general that erasing can wait. Holds are not in their data export.
  Checks: all backend tests passed, 1182, 8 skipped (throwaway copies; `0039` up, down, up). Two failed in the full run and passed after: the list of known tables needed the new one; weekly metrics hit the statement timeout while other suites ran. Admin 287, app 1003, website 47; ruff, mypy, import rules, tsc, lint 0; Android bundle built. In the browser on a copy of the demo data: hold placed, chat read, held account kept while another due one started. Copies deleted.
  **Not checked:** the app on a phone; Hindi, Kannada and Telugu words (native reader). A report filed in the very instant the erasure starts can miss it; its message texts are still kept. ID photos follow their own retention, a hold doesn't change that.
  **Next (owner):** restart API and worker. **Before the website is uploaded and before launch:** a lawyer reads the new privacy text, the 180 days, and if holds must be in the data export; then raise `LEGAL_VERSION`. Then A1 or A4.

- **Step A2: help cases without a gig (31 Dec, 11:53, guide 174, migration `0038_cases_without_a_gig`, commit `e281529`).**
  Anyone, a suspended person too, can ask about a suspension, the ID check, a payment, the account or the app: from Help, the suspended page, a refused ID check and a payment without a gig. One running case per person and kind. Console: Disputes has a filter (gig / account), the new kinds, and for an appeal the staff note behind the suspension.
  Decided: the person never sees that note (it can point to who reported them), so the plan's "show the reason" became "staff explain it in the answer". "Agree" lifts nothing by itself; the page links to the person's page (Reinstate).
  Checks: backend 1174 passed, 8 skipped (throwaway copies at `0038`, up, down and up again); admin 280; app 1003; ruff, mypy, import rules, tsc, lint 0; Android bundle built. In the browser with a copy of the demo data: a suspended person's appeal opened, seen, decided. Copies deleted. **Not checked:** the app on a phone; the Hindi, Kannada and Telugu words need a native reader.
  **Next (owner):** see A3.

- **Admin console speed and paging (31 Dec, 10:04, guide 173, migration `0037_list_indexes`, commit `63d4ffa`, live on Railway).**
  Measured on a throwaway copy with 41,000 people, 60,000 gigs and 409,000 notifications (all dropped again). Feedback 1.6 s to 0.1 s, growth 1.5 to 0.35 s, metrics over 52 weeks 1.8 to 0.8-1.0 s, users page 600 0.4 to 0.04 s, live numbers 0.2 to 0.06-0.1 s, gig feed 0.4 to 0.25 s with 18,000 open gigs in one radius.
  How: JIT off on every connection (`shared/db.py`), 12 indexes, and less work thrown away (feed, users, growth, cohorts). `offset` on 12 staff lists that stopped at 100 or 200 rows; "Load more" on all of them (`usePagedList`, `LoadMore`). The console reuses an answer for 10 s (growth and metrics 5 minutes); any staff action makes everything old.
  Error met: the live numbers hit the 3 s statement timeout once while two test suites ran; three of the indexes are for that.
  Checks: backend 1169 passed, 8 skipped; admin 278; app 999; ruff, mypy, import rules, tsc, lint 0; every console page opened in the browser. Three of the indexes were added after the backend run; the migration was then run down and up again.
  Not measured: Railway and Supabase, where the distance to the database adds time to every query. Still slowest: weekly metrics; it reads the whole range.
  31 Dec, 10:15: committed and pushed by Claude at the owner's request (3 commits up to `df4fb37`, `main` = `master` = branch). Railway deployed from `main` then (`master` since 31 Dec, 15:32): API and worker up, no errors. Simple live requests: 0.2-0.3 s from the PC, of which the server takes 0.01-0.07 s; the rest is the distance to Singapore. The first request to some paths after a deploy takes up to 0.9 s. **Admin pages not timed live:** the console is not hosted and the live server has had no staff request in 7 days. **Next:** first admin on Railway, then console hosting (the owner said not now). What the console still lacks, in steps A1 to A10: `docs/ADMIN_GAPS_PLAN.md` (31 Dec; A2 and A3 built).

- **The three bugs from the console test are fixed (30 Dec, 14:47, guide 172, migration `0036_completed_filled_slots`, not committed).**
  (1) A completed gig keeps its number of hired people (it was saved as 0) in the console, Excel and the app; `0036` corrects the gigs already saved and leaves `updated_at` alone, because saved gigs are hidden by it.
  (2) Plan, free days and suspend for an unknown user id: 404 instead of 500. (3) The console no longer asks again after a 4xx: a wrong link shows its message in under 0.2 s instead of 7 s.
  Checks: backend 1153 passed, 8 skipped (on throwaway copies at `0036`); admin 274; ruff, mypy, import rules, tsc, lint 0; seen in the browser with real API data. The app's code didn't change and was not looked at on a phone.
  31 Dec: the owner ran `0036` on `gigssy` and `gigssy_demo`; every completed gig has the right number. Met: `WinError 1225` = Docker Desktop was off. Supabase: done by the owner. **Next (owner):** restart API and worker, commit.

- **Admin console tested end to end (30 Dec, 14:25, no code changed).** Real browser + API + worker on a throwaway copy of the demo data at `0035` (copies deleted afterwards; `gigssy` and `gigssy_demo` untouched, `gigssy_demo` is still at `0033`).
  All 25 pages load at desktop and 375 px width; staff actions (KYC, reports, disputes, no-shows, ratings, signals, suspend, free days, gig cancel, categories, prices, plan, refund with a second admin, staff, dead letter, CSV, 14 Excel reports) work; visitors, normal users and reviewers are refused where they should be.
  Checks: backend 1150 passed, 8 skipped; admin 272; ruff, mypy, tsc, lint 0.
  Not tested: real Cashfree, MSG91, Google storage and push (stand-ins used), "lift apply ban", retry of a failed refund, the Railway site.

- **Website redesigned, more pages, on the live API (30 Dec, guide 171, no migration, not committed).** The first version is live: the owner uploaded it, and prices, cities and links were checked on gigssy.com.
  **Second version, not uploaded yet:** "What is Gigssy?", "Why Gigssy is for you" and "How to use Gigssy" near the top of the home page (`WhatIsGigssy.tsx`), because the name is new to people.
  **Also in it: the site in English, Hindi, Kannada and Telugu** (choice in the header, `?lang=hi` in links, else the browser's language), and one inspiring line for each of the 21 kinds of work (`categoryLines.ts`). Terms, privacy, delete account and refunds stay English until a lawyer has read them; city names, page titles and Google texts are English too. **The Hindi, Kannada and Telugu words need a native reader.**
  New home (map of the open cities with a search), `/for-clients`, `/for-workers`, `/cities`, contact email `gig@gigssy.com` on Help, Refunds and in the footer (no form). A built site, and `npm run dev`, use `https://gigssy-production.up.railway.app`; for a local API set `API_PROXY`.
  **Found:** gigssy.com is already served by another host (LiteSpeed, files of 29 Dec), not Railway, and the API refused its address. **Changed on Railway:** `CORS_ORIGINS` of service `gigssy` is now admin.staging, admin, gigssy.com and www. The old value could not be read (Railway hides it); only admin.staging was seen working before. If another address stops working, add it there.
  An empty Railway service `website`, made before that was known, was deleted on 30 Dec (owner's decision). The site stays on its own web host.
  Checks: website 47 tests, tsc, lint 0, build; 11 pages at 360, 768, 1280 px without sideways scroll. Not on a real phone.
  **Next:** upload `Claude outputs/gigssy-website.zip` (unpacked) to the host, keep its `.htaccess`, commit.

- **Live on Railway since 30 Dec, 12:04: `a21a023`, `MSG91_WIDGET` on. SMS codes do NOT work there yet: MSG91 error 418, Railway's IP is not allowed.** API ready, database and migration ok, worker online, all GitHub checks green.
  The outbound IP changed between two deploys one minute apart (152.55.188.7, then .79), so allowing one address is not enough. **Fix:** service `gigssy` -> Settings -> Networking -> Enable Static IPs (Railway Pro), redeploy, allow every address shown in MSG91.
  Emailed codes use the same MSG91 key, so they are probably refused too (not tested). Photos: check that the storage buckets exist, or people without a photo are stuck on the profile page. "Not committed" in the entries below is out of date up to guide 170.

- **Suspended people can no longer hire, chat or use the staff pages (backend, small app and console texts, 30 Dec, guide 170, no migration, committed as a21a023).**
  Staff pages ask the database on every request: a suspension by staff, or a role taken away, counts at once. Three user reports (automatic hide) do NOT take staff access, or three people could lock the console. Nobody can suspend themselves.
  Hiring is refused while the client (`ACCOUNT_SUSPENDED`) or the worker (`WORKER_UNAVAILABLE`, new text in 4 languages, needs a native reader) is suspended. A suspended person can read chats, not write; both sides here include the automatic hide.
  Older bug fixed on the way: a suspension lifted before the worker had handled it could stick, because the two events had different aggregate ids; both now use the user id, so the relay keeps their order.
  Checks: whole backend suite 1149 passed, 8 skipped (Redis off), plus one reviewer/former-admin test added after it started, run on its own; app 998, console 272; ruff, mypy, import rules, types, lint. Not checked on a phone. Restart the API and the worker.
  **Owner decided 30 Dec:** a suspended worker can't open a client's contact, and one already open closes again: address, map pin, route and entrance photo (`address_hidden_because` = `suspended`, new text in 4 languages). It comes back when the suspension ends. Chat messages already received stay readable.

- **Applying no longer uses up the database connections (backend, 30 Dec, guide 169, no migration, committed as a21a023).**
  Found in the audit of 29 Dec: 10 people making their first application at once, to 10 gigs, all got a 500 after 10 s. `ApplyToJob` now asks Identity, Safety and Payments before it locks the gig, then checks the gig again under the lock.
  Checks: whole backend suite on the local database 1141 passed, 8 skipped (Redis off), with the new 10-at-once test; no request in the suite holds more than two connections.
  **Also found in the audit, not fixed:** (1) hiring works after a gig's end, and a no-show can be marked at once (two = 7 days without applying); (2) an upload link still works for up to 10 minutes after the photo was cleaned, so GPS data can come back (shown with a stand-in store, not real Google storage).

- **Phone codes with the MSG91 widget (backend, app, 29 Dec, guide 165, no migration, not committed). Works locally: the owner signed up with a real SMS code on 30 Dec.** Built, removed and built again the same day.
  The app sends, resends (`retryOTP`) and checks the code with MSG91; our server asks MSG91 whose number it was (`POST /v1/auth/otp/widget`) before anyone can sign up or in. "Forgot password" stays on email.
  Sign-up sends one code by SMS and a different one by email; either is enough (owner's choice). With the emailed one the phone stays unproved.
  **Still on in the MSG91 panel (30 Dec):** Invisible OTP and captcha; turn off.
  30 Dec, not committed: cache keys moved to `app/src/api/queryKeys.ts`, which ends the "Require cycle" warning (queries <-> SessionContext). App 998 passed, tsc and lint 0, bundle built.
  "BiometricAuth is undefined" in Expo Go is harmless: the MSG91 package's native part (fingerprint, Truecaller) isn't in Expo Go and we don't use it.
  Met 30 Dec, 13:45: no SMS, MSG91 answered `IPBlocked` = the widget token's throttle limit (too many sends from one public IP; MSG91's example: 3 in 300 s, then a 24 h block). Unblock: MSG91 -> OTP -> Tokens -> Settings -> IP. Not the same as 418 (auth key whitelist).
  The app now stops at once with "Too many codes requested" (a blocked tap used to send two requests) and prints MSG91's reason in the Expo terminal, dev only. **Before launch:** set the throttle limit with care: people on one mobile network or Wi-Fi can share an IP.
  30 Dec, 14:03: `IPBlocked` is gone, but the owner's SMS still didn't arrive. With Invisible OTP on, MSG91 sends each request through a mobile-network check (Zumigo) first, and it answers `success` even for the invalid number 9100: success = accepted, not delivered. Look in MSG91's OTP report. 418 still open for the PC's IP.
  Met: MSG91 error 418 when the PC's public IP changed; the new one had to be allowed for the auth key. The same will happen on Railway if its outbound IP changes.
  **To switch on:** `MSG91_WIDGET=true` in `backend/.env`; `EXPO_PUBLIC_MSG91_WIDGET_ID` and `_TOKEN` in `app/.env`; in the MSG91 panel Mobile Integration on, Invisible OTP and captcha off, OTP length 6. Restart both.
  No own DLT needed while the widget uses MSG91's default template (no Gigssy name in the text). For production: allow the server's IP in MSG91, or it can't confirm codes, and set the widget's monthly cap.
  Checks: backend 1138 passed, 8 skipped; app 997 (after the two-code sign-up), admin 272; ruff, mypy, import rules, tsc, lint 0, Android bundle built. Phone tests by the owner, 30 Dec: right, wrong and resent SMS codes and the emailed code passed. **Next:** commit; then mobile data with Invisible OTP off, an expired code and sign-in by SMS (not reported), and the Railway settings.

- **`web/` split into `admin/` and `website/`, and a new public website (29 Dec, guide 168, no migration, not committed).** Older lines below still say `web/`: read `admin/`.
  `admin/` is the staff console as it was (port 5173); only its links to the public site and its start address changed. `website/` is new (port 5174): home, `/pricing`, `/help`, `/refunds`, a rewritten `/safety`,
  and the same terms, privacy and delete-account pages. Prices, free days, categories and support contact come from `GET /v1/meta`.
  Start: `cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\website; npm run dev` (API on 8080). CI: `admin.yml` and `website.yml` replace `web.yml`.
  Checks: website 34 tests, admin 272, app colour test 87; tsc, lint 0 and builds pass in both. Seen in a browser at 360, 768 and 1280 px; not on a real phone, not deployed, Docker images not built.
  Met: with the API down, the error box asked for the data again each time it appeared, so the page switched between "Loading" and the error for ever; the list now hands it the retry.
  **To put it live:** two hosts (for example gigssy.com and admin.gigssy.com; gigssy.com/admin now shows the home page), `VITE_API_BASE_URL` and `VITE_PLAY_STORE_URL` as build settings, and both addresses in the API's `CORS_ORIGINS`.
  **Owner decides:** refund for an unused plan, for a running boost when the gig is cancelled, and time limits for refunds. The refund text needs a lawyer.

- **Sign-up journey, phase 4 of 4: server part tested, phones NOT tested yet (29 Dec, guide 167, no code changed).** Checklist and set-up: `docs/PHONE_TEST_ID_CHECK.md` (not in git).
  Real Cashfree sandbox through our own API on a scratch database: a link is made, the status stays `pending` while the page is open or closed, and after 10 minutes Cashfree says `EXPIRED` and we answer `ended_reason: expired`.
  **Found:** (1) the sandbox opens the **real** government DigiLocker page, so a full test needs a real Aadhaar (the owner's own); (2) closing the page is not a cancel for Cashfree, only "Deny" is:
  until the 10 minutes are over the app says "Finishing verification… a few seconds", which is misleading; (3) we always send `user_flow=signup`; Cashfree doesn't say what happens to people who already have a DigiLocker account.
  Builds: Android "Gigssy Dev" of 23 Dec works for this (not for payments); there has never been an iPhone build, so use Expo Go (App Store has SDK 58). The emulator `gigssy_shots` was not started: under 1 GB of memory free.
  **Set up 29 Dec, 15:35:** `cloudflared` 2026.12.2 installed; tunnel, API and worker run from the Claude session with `KYC_RETURN_URL` set in the window only (`.env` unchanged). The return page opens from the internet, and Cashfree makes a link with it. **Waiting for the owner:** the 13 checks on both phones, then close the tunnel and decide on (2) and (3).
  Error seen 29 Dec: worker job "forgotten gigs marked done" stopped once with `statement timeout` (3 s limit) on a busy PC; the query takes 0.06 s, a rerun was clean, no code changed. The job tries again every 15 minutes by itself.
  The PC sleeps after 3 minutes without use (Windows power setting), which cuts phones off from API, tunnel and Expo; set sleep to Never (plugged in) for phone tests.
  17:12: the phone could not open the PC's Wi-Fi address, so Expo now runs through a tunnel too. Start (from `app/`, addresses change each time cloudflared starts):
  `$env:EXPO_PACKAGER_PROXY_URL="https://<expo tunnel>"; $env:EXPO_PUBLIC_API_URL="https://<api tunnel>"; $env:EXPO_PUBLIC_WS_URL="wss://<api tunnel>/v1/ws"; npx expo start --dev-client --clear`
  Checked from the PC: the app downloads through the tunnel and holds the public API address. The owner opened it on Android at about 17:18.
  **Sign-in opens on password first (owner's decision, 29 Dec):** mobile or email + password, "Forgot password?" under it; signing in with a code is one tap away (`login.tsx`). Forgot password: mobile or email -> code -> new password twice -> signed in. The reset code goes to the account's EMAIL, also when a mobile number is typed, because an email sign-up's number is not proven. Sign-up sends two different codes (SMS from MSG91, email from us); either works. App tests 997 pass. Not yet tried on a phone.
  **30 Dec morning (home Wi-Fi, API on Supabase):** the phone reaches the API directly and sign-in works. `POST /v1/kyc/hosted/start` gave 503, two causes:
  (1) `backend/.env` had `KYC_RETURN_URL=https://gigssy.com`, which is not the return page. Now `https://gigssy-production.up.railway.app/v1/kyc/return`: permanent, no tunnel needed (two new cloudflared addresses never appeared in DNS). It opens `gigssy-staging://`, so with Gigssy Dev the person closes the browser page by hand; the result still comes from `/v1/kyc/status`.
  (2) Cashfree answers 403 `ip_validation_failed`: the whitelist has the old network's IP. It must be updated at Cashfree each time the network changes.
  11:05: on another Wi-Fi, so a new public IP, still 403; API, worker and Expo were not running. Cashfree's docs: the IP whitelist is mandatory for Secure ID (a public key does not replace it), IPv4 only, up to 25 addresses, active about 5 seconds after adding. Place: Secure ID, test mode > Developers > Two-Factor Authentication > IP Whitelist, in the account that owns the client id. Production needs a fixed outgoing IP.
  **Railway and Cashfree (30 Dec):** Static Outbound IPs need Railway's Pro plan; the workspace is on the trial, so it is off. The API's start command prints its outgoing address (`OUTBOUND_IP` in the logs; last value from the 29 Dec deploy), but it can change without a fixed IP. Railway also has no `CASHFREE_KYC_*` variables or `KYC_RETURN_URL` yet, so the Cashfree ID check can't run there.
  11:16: owner added the IP; the Cashfree sandbox gave a DigiLocker link 6 times out of 6 from this computer.
  **Next:** start API, worker and Expo (all were stopped), then the 13 checks on this same Wi-Fi.

- **Sign-up journey, phase 3 of 4 (backend, app, 29 Dec, guide 166, migration `0035_kyc_end_reason`, not committed).** When a DigiLocker check is cancelled, runs out of time or is left for a day, the ID page now says so and offers both ways again
  (`ended_reason` in `GET /v1/kyc/status`; empty for checks that ended before this). `profile_complete` now needs a photo too: members without one see the profile page once; it keeps their role, skills and side.
  **Order matters:** migration first, then restart API and worker. Until then tests stop with "database is behind". **Don't deploy this to Railway before its photo buckets exist:** nobody could add a photo, so every account without one would be stuck on the profile page.
  Checks: backend 1120 passed, 8 skipped (Redis 6380 off); app 963, console 275; ruff, mypy, import rules, tsc, lint 0, Android bundle built. Not on a phone; new Hindi, Kannada, Telugu words need a native reader.
  Met: `test_gig_invites` failed because old invited gigs in the local database had become due; the test now clears them first. A run stopped for 28 minutes when the PC slept, and two sessions testing at once caused `statement timeout`.
  **Next:** phase 4 (phone test with the Cashfree sandbox; needs an https address that reaches the API), then legal hold.

- **Sign-up journey, phase 2 of 4 (app only, 29 Dec, guide 163, no migration, not committed).** New page `app/why-id.tsx`: after the profile step and from the home reminder, before the ID page; "Do this later" skips it, and who already started never sees it.
  After approval the ID page offers "Back to the gig" or "Continue with your gig" (`src/lib/idReturn.ts`: the gig's address stays on the phone for up to 7 days, also if Android closed the app; gone after use and on sign-out).
  Opened from an alert, the ID page now has "Open Gigssy" instead of no way out. **Not seen on a phone;** the new words need a native reader. Checks: app 955 passed, tsc and lint 0, Android bundle built.
  Met: a test without a `Stack` layout drops the pages underneath, so an open form looked lost; the app itself keeps it.

- **Sign-up journey, phase 1 of 4 (app only, 29 Dec, guide 162, no migration, not committed).** Both home pages show an ID reminder until the person is verified (`src/components/IdCheckCard.tsx`).
  "Post a gig" explains the ID check before the form (`PostIdGate.tsx`); "Write the gig now, post later" still opens it, and a gig the server refuses with `KYC_REQUIRED` is kept as a draft.
  A phone with no saved side opens on the account's own side, and signing out forgets the side (`RoleContext.tsx`). The app now asks `/v1/me` again when the ID answer changes: before, an approved person could still be told to verify.
  Checks: app 946 passed, tsc and lint 0, Android bundle built. **Not seen on a phone.** The new Hindi, Kannada and Telugu words need a native reader.

- **Everything retested on `102e14c` (29 Dec, afternoon, no code changed).** Backend 1105 passed, 0 failed, 8 skipped (they need Gigssy Redis on port 6380: `docker compose up -d redis`);
  app 934, console 275; ruff, import rules, mypy, tsc 0. `main`, `master` and `feature/marketplace` are the same commit on GitHub.
  Run the suite one process per database: two at once on the same database take each other's outbox events and fail by chance (28 Dec: 3 such failures, none on separate copies).
  **Real Cashfree sandbox (29 Dec):** the PC's IP is allowed; DigiLocker, Face Liveness and Face Match all answer, and our own adapter reads the answers correctly.
  The sandbox passes the face checks even for a plain grey picture (always 98 and 75), so it proves the connection, **not** that a fake face is caught: that needs production keys.
  **Next:** launch task 1 still needs an https address that reaches the API (`KYC_RETURN_URL` now names gigssy.com, which is the website, without the path), then the phone check. Then task 2 (legal hold).

- **Lost updates in the worker fixed (backend, 29 Dec, guide 161, no migration, committed `102e14c`).** Found by an end-to-end run (real API + worker + Postgres + Redis):
  two events about the same person at the same moment (gig done + rating) clashed, and the loser went to "Dead letters" after one try, so the rating average never changed.
  An ID approval or a suspension could be lost the same way. Now `StaleWrite` (`shared/kernel.py`) is retried after about 10 s. End to end: 47 checks pass (sign-up, ID, gig, hire, chat, done, ratings, plan, refund, cancel, report, dispute, Excel, deletion request); payments, SMS, push and storage were the local stand-ins.
  Done 29 Dec: the two lost ratings on local replayed, worker started on local (85 waiting events delivered, no new dead letters). Supabase: no dead letters, no wrong averages.

- **Excel reports, full contacts for admins, police checks off (backend, app, console, 29 Dec, guide 160, no migration, committed `102e14c`).**
  Admins see the whole phone number, email and "Name on ID"; reviewers still see the last digits. New console page "Excel reports" (`/admin/excel`): 13 reports and "everything",
  with dates, status, city and category; "Excel" buttons on Users, Jobs, Orders, Reports, Disputes; "Download records" on a person's page. Each view and download is in the audit log.
  Not in any file: chats, ID photos or digits, exact addresses. Police screens deleted from app and console; `POLICE_CHECKS_ENABLED=false` switches the server rule off, tables and rows stay.
  New package: `xlsxwriter` (`pip install -e .` where it is missing). API: `GET /admin/v1/excel`, `POST /admin/v1/excel/{kind}`.
  Checks (29 Dec, Docker on): backend 1113 passed, 0 skipped (four parts on scratch databases, Redis on 6380); app 934, Android bundle built; web 275; ruff, mypy, import rules, tsc, lint 0.
  Seen in a browser on a copy of the demo data (Users, Jobs, Excel page, one full download). Not seen on a phone.
  Failures met: a relay test waited a fixed 0.2 s and lost the race on a busy PC (now waits for the connection to come back); the app test for `google-services.json` failed on any PC that has the file (now asks git);
  6 old mypy messages about Google's optional packages (one override in `pyproject.toml`).
  **Next:** owner: restart API and worker; a lawyer reads the changed privacy text (admins can now see phone and email); a new app build.

- **Launch audit written (28 Dec, no code changed): `docs/LAUNCH_AUDIT_2026-12-28.md`.** 7 launch blockers: deletion destroys evidence (no legal hold),
  banned people can return after deletion, no second login step for staff, no police-request tool, phone unverified while codes go by email, KYC never run for real, legal sign-off.
  **Order approved 28 Dec. Task 1 (prove the ID check for real) has started.** Found by calling the real Cashfree sandbox: (1) all four calls answer
  `403 ip_validation_failed`: this PC's address is not allowed at Cashfree yet, so whether DigiLocker, liveness and face match are switched on is still unknown;
  (2) `KYC_RETURN_URL` in `backend/.env` is only the address, without `/v1/kyc/return`, so nobody would get back to the app. The code now refuses that
  (`shared/links.py` `is_kyc_return_page`, used by `config.py` and `kyc_providers.py`).
  **Waiting for the owner:** allow the PC's IP at Cashfree, fix `KYC_RETURN_URL`. **Then:** sandbox call again, phone check. Lawyer questions (Aadhaar/Cashfree roles, Karnataka gig Act, keeping times) go out at the same time.

- **DigiLocker and face check fixed (backend, app, console, 28 Dec, guide 159, migration `0034_kyc_identity`, committed `102e14c`, run on local on 29 Dec or before).**
  All ten audit findings fixed. DigiLocker KYC is now: selfie in the app -> Aadhaar on Cashfree's page -> server checks liveness and selfie against the Aadhaar photo -> a person decides.
  Staff see both photos, the name on the ID next to the profile name, 18+, the three results and "same ID on another account". The server refuses an approval without all of it
  (`KYC_EVIDENCE_MISSING`, `KYC_DUPLICATE_IDENTITY`). New: "Remove" on an approved person, the name is locked while verified (`NAME_LOCKED`), unfinished uploads are refused,
  a verified person can't submit again, unfinished checks are closed after a day and their selfie deleted. Consent text is `2026-12c`: everyone verifying from now on agrees to the new text.
  Checks: backend without a database: all pass; 379 database tests skipped then (Docker off), **all run and passed on 29 Dec**; app 946 passed, 1 fails only because `app/google-services.json` is on this PC; console 280;
  ruff, tsc, lint, Android bundle clean; mypy shows 6 old messages in files not touched here. **Never tried against the real Cashfree, on a phone, or in a browser.**
  **Next:** (1) owner: restart API and worker;
  (2) ask Cashfree to switch on Face Liveness and Face Match for the account (price per check); without them staff can't approve DigiLocker checks and must ask for ID photos;
  (3) one real sandbox check on a phone; (4) a lawyer for keeping the Aadhaar photo up to 30 days after the decision; a native reader for the new Hindi, Kannada, Telugu texts.
  Known limits: photo KYC still has no liveness and no sure duplicate check (only ID type and last 4); liveness looks at one still photo; the profile photo is not locked;
  DigiLocker checks already waiting for review lack the new evidence, so they can only be rejected.

- **Code audit + new demo data (26 Dec, guide 67.1).** `gigssy` (local) and `gigssy_demo` were erased and rebuilt at `0033`;
  `gigssy_demo` has 41 people and 60 gigs. Reload: `python -m gigssy.seed_demo --reset`; start: `python -m gigssy.run_demo`, and `python -m gigssy.run_demo worker` in a second window.
  Checks: backend 1050 passed, 8 skipped, then 4 new tests; app 943, web 277; ruff, mypy, import rules, tsc, lint 0. App not opened on a phone.
  **The 7 bugs it found are all fixed (28 Dec, guide 157 and 158, no migration):** (1) hired and waiting workers are told when a gig is cancelled;
  (2) the client is told when a hired worker withdraws; (3) a boost paid twice is refunded; (4) every hired worker is credited when the gig is marked done (or can be a no-show),
  contact opened or not; (5) `GIG_NOT_STARTED` for done before the start, `GIG_OVER` for a client's cancel after the end; (6) a lost refresh answer can be asked again for 10 minutes;
  (7) the worker process marks a forgotten gig done 24 hours after its end, and a running full gig reads "In progress" in the app and console.
  First worker start on an old database: every old gig with hired people that nobody closed is marked done and both sides are asked to rate.
  Checks 28 Dec: backend 1069 passed, 8 skipped, 1 old test failed on a fixed past date (test corrected, its file passes); app 945; ruff, mypy, import rules, tsc, lint clean.
  Console 277 (only one fraud-signal title changed). Not opened on a phone. Restart the API and the worker to pick it up.
  The "Contact unlocked" notification no longer says "Payment received" (contacts are free).

- **Three worker plans instead of a fee per contact (backend, app, console, 24 Dec, guide 155, migration `0032_plan_options`, not committed).**
  Plan: `docs/SUBSCRIPTION_BUILD_GUIDE.md`. ₹59 / 30 days, ₹299 / 182 days, ₹529 / 365 days, GST inside; 30 free days for a new account; applying needs an active plan
  (402 `PLAN_REQUIRED`), looking is free, the contact is free after being accepted. An invite gives both 30 days when the new person's ID is approved (12 rewards a year).
  Removed: the fee per contact, free-unlock credits, the model switch, and code nothing used (draft gateways, use cases, 9 app texts x 4 languages, unused exports and types).
  Kept: every order, payment, refund, ledger and credit row, and the handling of a late payment on an old order.
  Console: "Plans and GST" (three prices, GST number, free days). Website, Terms section 5 and store listing say plans. `LEGAL_VERSION` stays `2026-12-24` (not released yet).
  Checks (24 Dec, 18:18): backend 1046 passed, 8 skipped, 0 failed (6 parts, scratch databases); app 943, Android bundle built; web 275; ruff, mypy, import rules, tsc, lint 0.
  Failures met: `checkout.test.ts` and one tsc error = the Cashfree package was in the lock file but not installed (now installed, lock unchanged);
  five console page tests ran out of time because six heavy checks ran at once (alone: 275 passed).
  **Next:** (1) owner: `alembic upgrade head` on local and Supabase; (2) a new development build; (3) one sandbox payment for a plan; (4) set the GST number, if there is one.
  Not seen on a phone or in a browser. No real or sandbox payment made. 
  **Refunds take the days back (24 Dec, guide 156, migration `0033`):** a full refund of a plan removes its unused days once the money has gone back; later days move forward; a part refund changes nothing.
  Fixed with it: an order paid twice no longer says "refunded" after the extra payment goes back; a payment arriving after a refund goes back too.
  Checks: backend 1050 passed, 8 skipped, 0 failed (one address test took 286 s inside the full run, 5 s alone); web 277 passed, tsc and lint 0; the app was not changed.
  To decide or check: a CA about GST invoices (receipts say "Not a tax invoice"); a native reader for the Hindi, Kannada and Telugu texts;
  one ID on two accounts is refused for DigiLocker since 28 Dec, not for ID photos (only the last 4 digits are kept).

- **Payments: Cashfree adapter rewritten (backend, app, 24 Dec, guide 151, no migration, not committed).** All 9 problems of the audit fixed; `PAYMENT_GATEWAY=cashfree` turns it on.
  Auto-pay hidden (`AUTOPAY_ENABLED=false`). API: orders send `payment_session_id`, the plan sends `autopay_available`. New worker job: pending refunds, every 15 minutes.
  Tested against a simulated Cashfree only, never the real one. Sandbox keys are in `backend/.env` since 24 Dec (they load; no real call made yet).
  **App checkout written (24 Dec, not committed):** `app/src/payments/checkout.ts` opens Cashfree's page (`react-native-cashfree-pg-sdk` 2.6.1). The package is installed on this PC (24 Dec); it needs a NEW development build; Expo Go still says "not switched on". Not seen on a phone. Checks: app 946 passed, tsc 0, lint 0.
  **Next, in order:** (1) owner: a new development build; (2) one sandbox payment, webhook (needs a public https address) and refund; (3) try closing the page and paying again;
  (4) before real users: a lawyer's check of the legal texts, Google's answer about Play Billing.
  Privacy page and Play data-safety draft name Cashfree and the mobile number it gets. `LEGAL_VERSION` is `2026-12-24`: everyone is asked to accept again. Deploy API and web together.
  Railway: `RAZORPAY_*` is no longer needed once `PAYMENT_GATEWAY=cashfree`; set `CASHFREE_PG_*` on API **and** worker.
  Checks: backend 991 passed, 8 skipped (four parts, scratch databases; 6 of them failed at first from one test leaving a refund in the shared queue, fixed, then passed); app 888, web 260; ruff, mypy, import rules, tsc, lint 0.
  Error hit: a few tests failed with `statement timeout` while two sessions ran suites at once; the query takes 8 to 17 ms alone and the rerun passed.

- **Railway staging is LIVE (S6, 29 Dec, 13:03 IST).** `https://gigssy-production.up.railway.app/readyz` answers `ready` (database and schema ok, `0034`);
  the worker started with its 17 jobs. Commit `102e14c`, `APP_ENV=staging`. The owner typed the secrets on both services; Claude set `MSG91_TEMPLATE_ID` and `GCS_BUCKET_PREFIX`.
  Settings: Cashfree sandbox; codes by email only (`MSG91_TEMPLATE_ID=dlt-pending` is filler: the SMS sender needs some value to start); photo KYC (`KYC_PROVIDER=none`).
  **Not working yet:** photos. The 3 buckets `gigssy-staging-kyc-private`, `-jobs-media`, `-avatars` don't exist: Google refuses until billing is linked to the Firebase project.
  **Email codes: MSG91 accepts them from Railway since 29 Dec, 13:42** (`/v1/auth/email/code` answers 202). Before that, error 418: the allowed IP was not the server's real one. The owner got the code in the inbox (29 Dec). The IP can change with a deploy; before real users, turn on Railway's Static Outbound IPs (Pro plan).
  **Temporary endpoint (29 Dec, guide 164, not committed or deployed):** `GET /internal/diagnostics/outbound-ip`, admins only, shows and logs the server's public IP. It needs an admin account, and Railway has none yet. **Delete it once MSG91 and Cashfree allow the IP.** Quicker way used 29 Dec, 13:40: the start command of `gigssy` on Railway now prints `OUTBOUND_IP` in the log at every start, then runs gunicorn. The IP can change with a deploy. Put back `gunicorn gigssy.main:app` when done.
  **Not tested on Railway:** a Cashfree payment, its webhook, push, the app on a phone.
  **Next:** (1) sign-up email test (done); (2) billing, then the buckets; (3) Cashfree webhook; (4) domain `api.staging.gigssy.com` (the app's preview build uses it, no DNS yet); (5) first admin; (6) console hosting; (7) backups.
  Error hit: `DefaultCredentialsError` = `GOOGLE_CREDENTIALS_JSON` empty; "must be the key file's JSON, or base64" = wrong text pasted. Railway can show the worker "Online" while it restarts in a loop: read its log.
  Project "Gigssy Project" (made by hand, not the account of the CLI on this PC): `gigssy` (API), `worker`, `Postgres` 16, `Redis`, Singapore. **Do not run `railway config apply`:** the names differ
  from `.railway/railway.ts`, so it could make second copies. Both deploy **`master`** since 31 Dec, 15:32 (`main` is no longer used by Railway: push `master` only). Reason: GitHub's tests run on `master`, and Wait for CI holds the deploy until they pass. Changing the branch switched Wait for CI off; the owner turned it on for both on 31 Dec and sees it on after a refresh, but the connector still reads it as off. **Proof still open:** on the next push to `master` that touches `backend/`, Railway must show Waiting until GitHub's tests finish. Open: the environment is named `production` while `APP_ENV=staging`;
  the worker needs `REDIS_URL` before `APP_ENV=production` (missing there and in `railway.ts`); the runbook lists wrong bucket names.

- **Console: lists of what was decided (backend, console, 24 Dec, guide 149, no migration, not committed).** The owner asked that the console lists
  everything. KYC review has a "Decided" panel under the queue (Approved, Rejected); Police checks too (Approved, Rejected, Expired); Users lists
  everyone, newest first, with tabs per account status. API: `GET /admin/v1/kyc/decided`, `GET /admin/v1/police-checks/decided`, and
  `GET /admin/v1/users` with optional `q`, `status`, `offset`. 50 rows at a time with "Load more". Shared part: `web/src/components/DecidedPanel.tsx`.
  The lists hold no ID image, ID digits or certificate, so reading them writes no `pii.view`. Reports, Disputes, No-shows, Orders, Refunds, Deletions
  and Dead letters already had tabs for finished items. **Not listed:** KYC tries still open on the provider's page (`pending`) or abandoned (`superseded`).
  Checks: backend 943 passed, 8 skipped, 0 failed (3 parts on scratch databases at `0028`, with the unfinished 6.7 code in the folder), ruff 0, mypy 0; web 260 passed (30 files), tsc 0, lint 0; app tsc 0. Seen in a browser on the local database; the owner saw both approvals on Supabase after a page refresh (24 Dec).

- **Redesign from the design canvas: steps 1 (colours + fonts), 2 (shared parts), 3 (tab bar, header, role switch), 4.1 ("Before you start"), 4.2 (jobs feed + job card), 4.3 (gig page), 4.4 (apply sheet), 4.5 (unlock), 4.6 (my gigs/applicants), 4.7 (post a gig/boost), 4.8 (applications/rate), 4.9 (chat/inbox), 4.10 (profile group), 4.11 (ID/safety group) and 4.12 (sign-in group) done 22 Dec 2026, NOT committed, NOT seen on a phone (guide 120 to 134).**
  Design: https://claude.ai/artifact/PwitwDovRoyLQ9zLcc21x2 (each board is `project/<Name>.dc.html`). One step per chat:
  1 colours + fonts (**done**) · 2 shared parts in `app/src/ui` (**done**) ·
  3 tab bar with a raised middle button, header, role switch (**done**) · 4 phone screens, one per chat (4.1 `terms.tsx` **done**, 4.2 feed + `JobTicketCard` **done**, 4.3 gig page **done**,
  4.4 apply sheet **done**, 4.5 unlock **done**, 4.6 my gigs/applicants (done), 4.7 post a gig/boost (done), 4.8 applications/rate (done), 4.9 chat/inbox (done), 4.10 profile group (done), 4.11 ID/safety group (done), 4.12 sign-in group (done)) · 5 admin console: 5.1 menu, top bar, sign-in, overview (**done**), 5.2 trust and safety: KYC, police checks, reports, no-shows (**done**), 5.3 users + jobs (**done**), 5.4 orders, refunds, prices (**done**), 5.5 metrics + system pages (**done**). **Steps 1 to 5 are finished.** Step 6 (saved gigs, availability, goals, drafts, disputes, ...) needs backend work and approval.
  Before each step look at what exists: `AppHeader`, `CategoryIcon`, `FloatingDock`, the staff sidebar and the KYC split view are already built.
  Step 1: `amber` is terracotta `#C2521D` with white text (`onPrimary`), headings are Anek Latin (new package `@expo-google-fonts/anek-latin`).
  `web/src/styles/tokens.css` now holds the app's values; `staff.css` no longer repeats them. An app test compares the two files.
  Step 4.1: three promises on a ticket card, small Terms/Privacy links, tick box + button pinned at the bottom, "Saving…". The box starts EMPTY
  (the board draws it ticked): consent has to be the person's own act.
  Step 2: a busy button keeps its words next to the spinner; new `TicketDivider` (used by `terms.tsx`; the job card gets it in 4.2, with `bleed` = the card's padding);
  new `SkeletonList` (gig feed and My gigs while loading; everywhere else keeps `LoadingState`); `Avatar` initials get one of 4 pastel pairs by name;
  neutral `Badge` is cool grey (`neutralSoft`/`neutralInk`, as on the web); empty and error pages have a big icon tile (`EmptyState` takes `Icon`); cards have radius 22.
  Already matched, not touched: `Chip`, `CategoryIcon` (21 categories; the job card needs a 44 px size in 4.2).
  Step 3: worker bar = Jobs · Applied · (Nearby) · Chat · Profile; client bar = My gigs · (Post) · Chat · Profile. The side is picked with `RoleSwitch` in `HomeHeader`.
  `app/applications.tsx` moved to `app/(tabs)/applications.tsx` (same address `/applications`); its number = accepted, waiting for the unlock.
  Nearby is the Jobs page with `?view=map`; Expo Go shows "Map not available" and a way back to the list. An alert that leads to a tab now returns to the open tabs.
  **Left out: the "Insights" tab and the header's performance button.** No page or API exists for them; they need step 6. The client bar has 3 tabs + Post until then.
  Error hit: Jobs after Nearby + Chat reopened the map, because Expo Router's `navigateToTab` reuses the params from before the press. The Jobs press now cancels it and navigates itself.
  Step 4.2: search + round button (whole category list) in the header; `CategoryStrip` (All, own skills first, 10 at most, the picked one always there);
  distance pill next to "Starting soon near you"; row, title and pill scroll away with the gigs. Card: 44 px tile, category in its colour, "area · ~km" on one line,
  "Today, 3:30 pm" (`formatStart`, Indian day), `TicketDivider`, pay next to its unit. The List/Map choice shows only on the map: Nearby opens it.
  **Not as the board:** its filter button also promised pay and start time (built in 6.5). The pill says the distance only: the app doesn't know the person's area name.
  Step 4.3 (`jobs/[id].tsx`, board `JobDetail`): the page draws its own top (`headerShown: false`): back + "Report or block" stay while scrolling, then a hero panel with
  icon, badges, title, pay. Three fact tiles with icons ("Today, 3:30 pm", "until 8:30 pm"), client card, bottom bar with an arrow. All rules and requests unchanged.
  `HeroGradient` has `straight` (one colour along its top edge). Loading and error states have the back button too.
  **Not as the board:** no distance in "Where" (the gig API doesn't send it) and no "12 gigs posted" (no such number in the API).
  Step 4.4 (new `components/ApplySheet.tsx`, boards `ApplySheet`, `CantApply`): "I'm interested" opens a sheet (gig, note, what an unlock costs, Send application / Not now);
  nothing is sent before "Send application". A network error or a refusal shows inside the sheet; a refusal then stays as a card on the page. The fix ("Verify my ID",
  "Find other gigs") is now the bottom-bar button. "Application sent" shows in the bottom bar. Same request, retry key and refusal codes.
  **Not as the board:** no "You can apply again 29 Dec" or progress bar (the API doesn't send the end of the pause), no list of other reasons (each person sees their own).
  Step 4.5 (`unlock/[applicationId].tsx`, boards `Unlock`, `PaymentPending`): own top with a close button, "Priya accepted you" panel, the list of what the fee buys, and the fee
  with its buttons in a bar that never scrolls away. While the bank confirms, the whole page says so and nothing can be paid again. Payment calls, plan and free unlocks unchanged.
  Shared now: `components/RoundButton.tsx` (back/close; also in `AppHeader` and the gig page) and `ui/BottomBar.tsx` (also the gig page).
  **Not as the board:** "Pay ₹29 to unlock", not "with UPI" (Razorpay also takes cards); no "Paid with UPI" row (the API doesn't say) and no "Get help" (no help page yet).
  Board `GigDay` ("I've arrived", progress) was built in 6.7.
  Step 4.6: applicants have their own page `app/applicants/[jobId].tsx`; My gigs, the owner's gig page and
  the "new applicant" alert lead there. Cancel and "Mark done" are sheets on the shared `src/ui/Sheet.tsx`
  (the apply sheet uses it too). Mark done asks who came: no-shows are sent first, then complete; it is
  refused when nobody came. Left out, no API: category and faces on My gigs, performance card, distance.
  Step 4.7: post a gig has category tiles (`CategoryTiles`, "All categories" opens the old search list),
  pay and people side by side, the pay unit moved to step 2, and a review drawn like the ticket workers get.
  New shared `src/ui/Stepper.tsx`. "Boost after publishing" only opens the boost page; paying stays there.
  Boost: choose one card, one button pays; after paying nothing is chosen, so a second tap can't buy more.
  Left out: "Save as draft" (step 6, needs the server), "Pick a date" (today to day after tomorrow, as
  before), "within 5 km" (wrong: each worker chooses their own alert distance).
  Step 4.8: applications say "Waiting" (was "Applied") and "Today, 3:30 pm"; past ones keep the full date.
  Rating shows one person at a time; for a team the names on top choose who, and half-filled ratings are
  kept. Bug fixed: when the 72 hours were over, the app still said "Thanks for rating"; now it says why.
  Left out, not in `MyApplicationOut`: category icon, pay, client's name, unlock price; and the "this week"
  earnings card (step 6).
  Step 4.9: chat list with search (in the loaded 50 chats; the API has no search); chat page with its own
  header (person, gig, time, options menu) and, for the worker, the address when the server sends it;
  day lines between messages. Alerts keep their "new" dot until you leave; ID and police answers show a
  shield, not a tick, because they can be refusals. Left out: gig title in the chat list and "Seen" (not
  in the API; step 6), "Mark all read" (opening the page already does it).
  Step 4.10: Profile, new Settings page (`app/settings.tsx`: language, alerts, location, account), Edit
  profile, Invite and Alert settings. The language choice moved from Profile to Settings (a Language row
  on Profile opens it). New parts: `MenuRow`/`MenuCard`, `StatTile`, `LanguageList`. Skills stay a
  searchable list (21 categories; owner's choice of 17 Dec). Left out: no-show count, KYC date,
  performance link (not in the API; step 6), changing the mobile number (no flow exists).
  Step 4.11: ID check, Police check, Report, Blocked and Privacy rebuilt; new pages `app/delete-account.tsx`
  (moved out of Privacy) and `app/suspended.tsx` (from the "on hold" alert and Profile). Left out: reason
  and end date of a suspension and the ID's last 4 (not in the API). "Contact support" has no address or
  number anywhere in the app: the owner must choose one.
  FIXED 23 Dec (guide 135): a suspended person who asked for deletion could post and apply at once, and undoing it made
  the account active. Jobs' gate and the undo now ask Safety (`SafetyServices.is_suspended`). No migration, no API change.
  Backend after the fix: 875 passed, 8 skipped, ruff 0, mypy 0, import-linter 2 kept.
  Step 5.1 (web): real logo (`StaffLogo`, PNGs copied from `app/assets/images`), white top bar with Live / Can't load state and a bell that opens
  Overview, straight sign-in gradient, coloured tile icons, targets as a small line under each number. Board items without a page here are left out:
  Growth, Disputes, Feedback, Fraud signals, Boosts, Staff and roles, Audit log, System health, Settings, and rupees unlocked today.
  Checks after step 5.1: web 190 passed (23 files), tsc 0, lint 0, build 0. Seen in a browser at 1440 and 390 px with made-up API answers, not with the real API.
  Step 5.2 (web, 23 Dec, guide 136): KYC, Police checks, Reports and No-shows match their boards. Police checks is now a list with a
  review panel like KYC. New shared parts `ListTabs`, `HideTimer`, `.panel`. ID pictures are shown whole, no longer cropped. Not in the
  API, so left out: counts on tabs that aren't open.
  Checks after step 5.2: web 199 passed (24 files), tsc 0, lint 0, build 0. Seen in a browser at 1440 and 390 px with made-up API answers.
  Names (23 Dec, guide 137): the KYC and police queues send `display_name`; no-shows send `user_name`, `job_title`, `client_name`, and the
  page has a search over the loaded rows. Null once a person is hidden or suspended: the page then shows the id. No migration.
  Checks: backend 875 passed, 8 skipped, ruff 0, mypy 0, import-linter 2 kept; web 201 passed, tsc 0, lint 0, build 0; app tsc 0.
  Step 5.3 (web, 23 Dec, guide 138): Users and Jobs lists are one panel each (search, rows, count; Jobs has a number on every tab).
  A user's page and a gig's page have the main tables on the left and short facts on the right. New on a user: no-shows in 30 days, open
  reports, running apply ban (both from existing endpoints). "Suspend…" and "Cancel job…" are buttons that open the old forms. New shared
  part `components/Section.tsx`. Same endpoints and rules, no backend change.
  User tabs and the full list came on 24 Dec (guide 149). **Not as the board, no API for it:** Export CSV, Reveal mobile, Warn, Reveal address, Hide job, a
  user's audit trail, a gig's Money card, filters by area/category/start/role/joined, applicants' ratings.
  Checks after step 5.3: web 213 passed (26 files), tsc 0, lint 0, build 0. Seen in a browser at 1440 and 390 px with made-up API answers.
  Error hit: one backend test failed with "statement timeout" while the web tests and build ran on the same laptop; alone it passes. Don't
  run the full backend suite next to other heavy commands.
  Step 5.4 (web, 23 Dec, guide 139): Orders, Refunds and Prices match their boards. Orders has one search box: typing filters the loaded
  rows, Enter on a full user id asks the server for that person. Refunds got the tabs Done and Rejected, the tab is in the address
  (`?status=failed`), and "Done recently" shows under the queue. Prices shows which categories need a police check. Two-person rule, forms,
  confirms and endpoints unchanged; no backend change.
  **Not as the board, no API for it:** Export CSV, the gig's title in an order, counts on tabs that aren't open, names of the admins and
  payers on Refunds (the API sends ids).
  Checks after step 5.4: web 222 passed (27 files), tsc 0, lint 0, build 0. Seen in a browser at 1440 and 390 px with made-up API answers.
  Step 5.5 (web, 23 Dec, guide 140): Weekly metrics has four tiles, three charts and a funnel (new `components/WeekChart.tsx`, plain HTML,
  no chart package); "View as table" shows the old table; cohorts, both CSVs and "How each number is counted" stay. Deletions, Webhook log
  and Dead letters are one panel each. Webhook log opens on All (it was Problems only); the filters are now `?show=problems` and, on Dead
  letters, `?show=retried` or `?show=all`. "Replay" is called "Retry" on screen; the endpoint is the same. No backend change.
  **Not as the board:** no Close button and no Duplicate tab (no API; a repeated webhook isn't stored), no search by order id in the webhook log,
  no "application to hire %" (hires in a week can come from earlier applications). A retry runs at once, not "within a minute".
  Worker plan and Categories have no board and were not changed.
  Checks after step 5.5: web 237 passed (28 files), tsc 0, lint 0, build 0; app colour test 72 passed. Seen in a browser at 1440 and 390 px with
  made-up API answers.
  Step 6 is split in 10 parts (suggested order; the owner started 6.1 on 23 Dec): 6.1 public profile, update page, permission reasons (**done**) · 6.2 help + disputes (**done**) ·
  6.3 audit log + staff (**done**) · 6.4 drafts + edit gig (**done**) · 6.5 saved gigs + feed filters (**done**) · 6.6 money (**done**) · 6.7 gig day (**done**) · 6.8 favourites, rehire, compare (**done**) ·
  6.9 stats, goals, availability (**done**) · 6.10 more admin pages (**done**). Lost-phone recovery is planned separately. Each part needs the owner's go.
  Step 6.1 (app only, 23 Dec, guide 141): `app/people/[userId].tsx` shows anyone's public card and reviews; opened from an applicant, the client on a
  gig, a chat's header and "See my public profile". `UpdateGate` covers the app when the server answers 426 (`MIN_APP_VERSION`).
  The phone's location question no longer opens by itself: the feed, Post a gig and the city box give the reason first (`PermissionIntro`,
  new location state `ask`). New last sign-up step `app/allow-notifications.tsx`, skipped where push can't work (Expo Go, iPhone, no Firebase).
  **Not as the boards:** no no-shows, on-time %, tags, skills, "since" date or gig name in reviews (not in the API); Accept/Decline stay on the
  applicants page; no "Choose my area by hand" (the feed needs a point); "TOP RATED" has no rule, so it isn't shown.
  **For a release:** raise `APP_VERSION` in `app/src/api/client.ts` together with `version` in `app.json` (a test compares them), and raise
  `MIN_APP_VERSION` only after the new build is in the store. An iPhone store button needs the App Store id.
  Checks after step 6.1: app 815 passed (76 suites), tsc 0, lint 0, Android export 0. Not seen on a phone.
  Step 6.2 (backend, app, console, 23 Dec, guide 143): a person opens a case about a gig and follows it; staff ask, agree or reject.
  Migration `0024_disputes` (`safety.disputes`, `safety.dispute_messages`). API: `/v1/disputes*` and `/admin/v1/disputes*`. App: `app/help/` (help page,
  new case, one case), opened from Profile, the gig page, a pending unlock and the inbox. Console: `/admin/disputes`, its menu count and overview queue.
  Rules: only the gig's owner or a worker the client accepted; one running case per person and gig; 5 new cases a day; admins decide, reviewers read;
  staff can't touch a case they are part of; a decision is final and moves no money (refund in Orders, void in No-shows).
  Settings in `backend/.env`: `SUPPORT_EMAIL`, `SUPPORT_PHONE`, `SUPPORT_REPLY_HOURS`. Empty = the app shows no contact and promises no time.
  **Not as the boards:** no photo in a reply; three steps, not four; the other person gets a separate message only if the admin writes one.
  Error hit: a test client without `gcTime: Infinity` (the hygiene test caught it).
  Checks after step 6.2: backend 883 passed, 8 skipped, and 1 failure (the table list in `test_db_integration.py`), fixed and passed on a re-run;
  app 834 passed (78 suites); web 244 passed (29 files); ruff, mypy, tsc, lint, web build, Android export 0. Console page used in a browser with a
  scratch database. App pages not seen on a phone. Tests ran on scratch copies, since dropped. The local `gigssy` database was found at `0024` at 08:44 (not run by this step's session).
  Step 6.3 (backend, console, 23 Dec, guide 144, no migration): `/admin/audit` shows `ops.audit_log` with filters, "Show older" and a CSV (newest 5,000 rows,
  the export is logged too). `/admin/staff` lists staff, adds and removes **reviewers** with a reason, and shows what each role can do. Admins only.
  API: `GET /admin/v1/audit`, `POST /admin/v1/audit/export`, `GET /admin/v1/staff`, `PUT /admin/v1/staff/{id}/reviewer`.
  Admins are made and removed only on the server: `python -m gigssy.staff_role --phone 98XXXXXXXX --give admin` (or `--take admin`). The last admin can't be removed.
  A role change counts from the person's next token refresh, at most 15 minutes.
  **Not as the boards:** two roles, not four; no two-step sign-in column and no "Invite staff" (neither exists: the person signs up in the app first);
  masked phone, not email; "kept for 3 years" isn't shown because no such rule was found.
  Checks after step 6.3: backend 894 passed, 8 skipped, 1 failed (`test_partitions_created_ahead_and_idempotent`, a statement timeout while three suites ran at
  once; its file then passed 3 of 3 alone); web 255 passed (30 files); ruff, mypy, import rules, tsc (web and app), web lint, build 0. The app changed only in its
  generated API types, so its tests were not run again. Both pages used in a browser with a scratch database, since dropped; the CSV button only in tests.
  Step 6.4 (backend, app, 23 Dec, guide 145): migration `0025_job_drafts` (`jobs.job_drafts`: one encrypted form per row, at most 10 per person,
  deleted 30 days after the last save by the daily clean-up, exported and erased with the account). API: `GET /v1/me/job-drafts`, `PUT`/`DELETE
  /v1/me/job-drafts/{id}`, `PATCH /v1/jobs/{id}`; `POST /v1/jobs` takes `draft_id` and deletes that draft; the gig detail has `can_edit`.
  Edit rule: own open gig, nobody accepted, not started (else `409 GIG_LOCKED`). Title, text, pay, people, start and end only. Applicants still waiting
  get an inbox item and push when pay or time changes (`JobChanged`). Old and new pay/time/people go to the audit log (`job.edit`), never the texts.
  App: `app/jobs/drafts.tsx`, `app/jobs/edit/[id].tsx`, "Save as draft" in `app/jobs/new.tsx`, a Drafts row on My gigs, "Edit gig" on the gig page.
  **Not as the boards:** steps 1 and 2 have a "Save as draft" link too (the board lists step-2 drafts, but shows the button only on step 3); Edit gig also
  has Hours; the note says only people still waiting are told; the Drafts page has no tab bar, like every page opened from a tab.
  Checks after step 6.4: backend 905 passed, 8 skipped; app 849 passed (79 suites); web 255 passed (30 files); ruff, mypy, import rules, tsc, lint,
  Android export 0; migration run down and up. Tests ran on scratch copies, since dropped. Not seen on a phone.
  Next: the owner runs `alembic upgrade head` on the local database and on Supabase **before** starting the new code, fills in the support settings, tries the
  pages on a phone, commits. The redesign plan (steps 1 to 6) is built.
  Step 6.5 (backend, app, 23 Dec, guide 146): migration `0026_saved_jobs` (`jobs.saved_jobs`: person + gig, at most 100 per person, exported and erased with
  the account). API: `GET /v1/me/saved-jobs`, `PUT`/`DELETE /v1/me/saved-jobs/{id}`, `saved` on the gig detail. Only open gigs of others can be saved
  (`409 JOB_NOT_OPEN`, `SAVED_FULL`); a closed gig stays in the list a day, then the list hides it and the daily clean-up deletes the row.
  Reminder: the worker (every 5 min) writes `SavedGigSoon` when a saved open gig starts within 2 hours: inbox + push, once per start time; not to someone
  who applied, saved it inside those 2 hours, or is blocked either way.
  Filters: `GET /v1/jobs` and `GET /v1/maps/clusters` take `starts` (soon, today, tomorrow, week) and `min_pay_paise`; `/v1/jobs` takes several categories. Same
  SQL (`_FINDABLE`) for list and map. Days are days in India; hourly pay counts all the gig's hours.
  App: `app/saved.tsx` (from Profile), heart on the gig page (`SaveButton`), `FilterSheet` behind the round button next to the search (with a count on it).
  **Not as the boards:** no "Only ID-verified clients" switch (posting already needs the check, so the sheet says that in one line); pay as chips, not a slider (no slider
  package); no reminder "before it fills up" (nobody can know that); no tab bar on Saved gigs; no sort menu or marked words from the SearchResults board.
  The whole-category list that opened from the round button is now the Categories part of the sheet.
  Error hit: a CHECK on `jobs.jobs.description` refused an empty text in the retention test's own row.
  Checks after step 6.5: backend 913 passed, 8 skipped; app 858 passed (80 suites); web 255 passed (30 files); ruff, mypy, import rules, tsc, lint,
  Android export 0; migration run up, down, up. Tests ran on scratch copies, since dropped. Not seen on a phone.
  Step 6.6 (backend, app, 23 and 24 Dec, guide 147): the Money page. Migration `0027_pay_received` (`jobs.applications.pay_received_at`, only on a completed one).
  API: `GET /v1/me/earnings?month=`, `PUT`/`DELETE /v1/me/earnings/{application_id}/received` (`409 GIG_NOT_FINISHED`), `GET /v1/me/payments?month=`,
  `GET /v1/me/payments/{payment_id}`. Months are months in India (`shared/months.py`). Hourly pay counts all hours (`WHOLE_PAY`, same text as the pay filter).
  **"Received" is the worker's own tick:** gig pay goes from the client straight to the worker; Payments and the ledger never read it.
  Fees are real payments only (a plan or credit unlock is none), less refunds. A refund is listed once approved; requested and rejected ones are not promised.
  App: `app/money/index.tsx` (from Profile), `app/money/[paymentId].tsx`, `src/lib/money.ts`. "Share this month" and "Share receipt" send plain text.
  The PaymentPending board was already built inside the unlock page (4.5).
  **Not as the boards:** month arrows (the board has only the current month); fees are listed only in their own tab; share as text, not a PDF download (no file package);
  "5 to 7 working days", not 3 to 5; no "UPI" (the payment method isn't stored); no "See graph" (6.9); no tab bar.
  Checks after step 6.6: backend 920 passed, 8 skipped (two tests failed when a restart stopped Docker mid-run; that part ran again, all passed); app 869 tests in 81 suites (one text test failed, was fixed and passed again), web 255 passed (30 files); ruff, mypy, import rules,
  tsc, lint, Android export 0; migration run up, down, up on a scratch copy. Not seen on a phone.
  Step 6.7 (backend, app, console, 24 Dec, guide 150): the page for the day of the gig. Migration `0028_worker_arrived` (`jobs.applications.arrived_at`).
  API: `PUT /v1/applications/{id}/arrived` (204; `409 NOT_ON_GIG`, `409 ARRIVAL_CLOSED`), from 2 hours before the start until the end, contact unlocked. Event `WorkerArrived`
  tells the client (inbox + push, opens the applicants list). The gig detail has `my_accepted_at`, `my_unlocked_at`, `my_arrived_at`; applicants (client and staff) have `arrived_at`.
  **It is the worker's word:** no position is sent or stored, no status changes, and a no-show can still be recorded.
  App: `app/gig-day/[jobId].tsx` (from the gig page and My applications once unlocked), `src/lib/gigDay.ts`. The client sees "Says they arrived" on the applicant, in "Mark as done" and before a no-show.
  Console: "Says arrived" on the gig page, and a line in a dispute's timeline.
  **Not as the board:** asks before sending (it can't be taken back); travel time is by car, not by bike; distance only when location is already allowed.
  Board `MarkDone` was built in 4.6; `Directions` is only the colour proposal, not a screen.
  Checks after step 6.7: backend 943 passed, 8 skipped; app 887 tests in 82 suites (one failed on a test-setup rule, was fixed and passed again); web 260 passed (30 files); ruff, mypy, import rules,
  tsc, lint, Android export 0; migration run up, down, up. Tests ran on scratch copies, since dropped. Not seen on a phone. With the API, worker and Expo running, three test runs at once
  fill this PC's 8 GB: run them one after another.
  Step 6.8 (backend, app, 24 Dec, guide 152): favourites, inviting them first, comparing applicants. Migration `0029_gig_invites` (`jobs.jobs.public_from`, `announced`; table `jobs.invites`).
  A favourite is computed, not stored: finished a gig for me and my newest rating for them is 5 stars. API: `GET /v1/me/favourite-workers`; `POST /v1/jobs` takes `invite` (at most 20)
  and answers `invited`, `public_from`. For 30 minutes only the invited find the gig (feed, map, gig page, save, apply); a gig starting within the hour is public at once.
  The worker opens it every minute ("gigs opened to everyone") and only then sends the nearby alerts, so **the worker must run**. No boost while held (`invite_only`).
  App: `app/favourites.tsx`, `app/compare/[jobId].tsx`, `src/lib/invites.ts`, `src/lib/compare.ts`; an invite card on the last step of Post a gig; notes on My gigs and the gig page.
  **Not as the boards:** no no-show count and no distance in Compare (never shown to clients; the owner decides); "Free today" waits for 6.9; an invited person says yes by applying.
  Checks after step 6.8: backend 1002 passed, 8 skipped (3 parts; the contract test failed once because the payment API changed in another session during the run, regenerated and passed);
  app 909 passed (83 suites); web 260 (30 files); ruff, mypy, import rules, tsc, lint, Android export 0; migration up, down, up. Not seen on a phone. hi/kn/te texts are drafts.
  Step 6.9 (backend, app, 24 Dec, guide 153): your performance, a monthly goal, when you can work. Migration `0030_goals_availability` (`jobs.goals`, `notify.availability`).
  Numbers are computed on each request (Indian weeks and months), only the goal and the availability are stored. API: `GET /v1/me/stats/work`, `GET /v1/me/stats/hiring`,
  `PUT`/`DELETE /v1/me/goal`, `GET`/`PUT /v1/me/availability`; `available_today` on the public profile and on favourites. New-gig alerts (also after a boost) skip people on a break and gigs
  outside the chosen times; night gigs (10 pm to 6 am) alert only people who chose no times. Applying and all other messages don't change.
  App: `app/performance.tsx`, `app/goals.tsx`, `app/availability.tsx`, `src/lib/stats.ts`, `src/components/{WeekBars,GoalSheet,BreakSheet,SwitchRow}.tsx`; links on Profile and Money.
  **Not as the boards:** the badge "Always on time" is "Always turned up" (5 gigs, no no-show): nobody checks the arrival time; no "last 4 filled in under 2 hours" (the median says it);
  no "Busy", only "Free today" from the person's own switch; no no-show number on Profile itself (it is on the performance page).
  Checks after step 6.9: backend 1027 passed, 8 skipped (3 parts, 25 new tests); app 941 passed (84 suites); web 260 (30 files); ruff, mypy, import rules, tsc, lint, Android export 0;
  migration up, down, up. Scratch databases dropped. Not seen on a phone. hi/kn/te texts are drafts.
  Step 6.10 (backend, web, 24 Dec, guide 154): System health, Boosts, Growth, Feedback moderation, Fraud signals, Settings, and "Paid for unlocks today" on Overview.
  Migration `0031_rating_moderation` (`reviews.ratings.moderation`, `safety.signal_dismissals`). API: `GET /admin/v1/{health,rules,boosts,growth,signals,feedback}`,
  `POST /admin/v1/signals/{kind}/{user_id}/dismiss`, `PUT /admin/v1/ratings/{id}/moderation` (both admins only, audited).
  Web: `pages/{SystemHealth,Boosts,Growth,Feedback,Signals,Settings}Page.tsx`, `pages/insights/`, `components/Tiles.tsx`; `WeekChart` also draws months.
  **Not as the boards:** Settings is read-only; no uptime or p95 (nobody records them); outside services are not called, only "set up / test mode / not set up"; no "Appealed" tab
  (no appeals in the app); no "many accounts on one phone" signal (needs device ids, so a privacy policy change). The swear-word list is short: use the tab All ratings too.
  Checks after step 6.10: backend 1040 passed, 8 skipped (3 parts, 13 new tests); web 275 (31 files, 15 new); ruff, mypy, import rules, web tsc, lint and build 0; pages seen in a browser at
  1440 and 390 px on a scratch database. App: 942 passed, lint 0, **but `checkout.test.ts`, `tsc` and the Android export fail on this PC**: `react-native-cashfree-pg-sdk` (Cashfree work,
  guide 151) is in `package.json` but not installed. Fix: `npm install` in `app/`, then run those three again.
  Step 4.12: Sign in, Enter code, Password sign-in, Create account, Forgot password and Onboarding rebuilt; new first page `app/language.tsx`,
  shown once on a new phone (nothing saved under `gigssy.language`); `sessionGate` lets it open without an account. New parts `PageIntro`,
  `ResendLink`. Create account and Forgot password now use the six code boxes. A phone that already has the app and never picked a language sees the page once.
  Kept although the board differs: confirm password, required email, photo/city/address/skills in onboarding, the 30 s wait for a new code.
  Checks after step 4.12: app 793 passed (73 suites), tsc 0, lint 0, Android export 0. Not seen on a phone.
  Checks after step 4.11: app 786 passed (72 suites), tsc 0, lint 0, Android export 0. Not seen on a phone.
  Checks after step 4.10: app 780 passed (71 suites), tsc 0, lint 0, Android export 0. Not seen on a phone.
  Checks after step 4.9: app 759 passed (70 suites), tsc 0, lint 0, Android export 0. Not seen on a phone.
  Checks after step 4.8: app 752 passed (69 suites), tsc 0, lint 0, Android export 0. Not seen on a phone.
  Checks after step 4.7: app 749 passed (69 suites), tsc 0, lint 0, Android export 0. Not seen on a phone.
  Checks after step 4.6: app 746 passed (69 suites), tsc 0, lint 0, Android export 0; web 188 passed twice
  under load, tsc, lint and build 0; backend (not changed) 867 passed, 8 skipped. Not seen on a phone.
  Errors debugged 22 Dec: (1) the web KPI test failed on a busy PC: the 1 s wait was too short, now 5 s in
  `web/src/testSetup.ts`. (2) Phone "Failed to download remote update": Expo worked out the fingerprint
  for every connect (14 to 23 s) and the phone stops at 10 s; development now has a fixed
  `runtimeVersion` in `app.config.ts` (2.7 s), preview and production keep the fingerprint.
  (3) SOLVED: "Cannot read property 'EventEmitter' of undefined" on one reload in the phone. It is in Expo's
  own start (expo -> expo-asset -> expo-modules-core: `globalThis.expo` missing) before any app file.
  The owner closed Expo Go fully and opened it again: the app opens (22 Dec). No code change. The new
  screens themselves are still not checked on the phone.
  Checks after step 4.5: app jest **736 passed, 68 suites**, tsc, lint, Android export clean.
  Checks after step 4.4: app jest **734 passed, 68 suites**, tsc, lint, Android export clean. Error on the way: three sheet tests failed because an edited test opened the
  sheet without sending, and its unused `mock...Once` answers leaked into the next tests (`clearAllMocks` doesn't empty that queue).
  Checks after step 4.3: app jest **729 passed, 68 suites**, tsc, lint, Android export clean.
  Checks after step 4.2: app jest **723 passed, 68 suites**, tsc, lint, Android export clean.
  Checks after step 3: app jest **720 passed, 68 suites**, tsc, lint, Android export clean. Error hit: the address search test in `post-gig-screen` failed once on a busy PC. The typing pause fired a second search and the test's fake answered only once; the fake now answers every time. App code was fine. After step 1: web **188 passed**; tsc, lint, web build, Android export clean. Seen in a browser: staff sign-in and the public home page only.
  Two web tests failed once while the app tests ran beside them (1 s waits); twice alone, all 188 passed.
  `@expo-google-fonts/space-grotesk` is no longer used; the owner may remove it.

- **Maps M8 (load, privacy, Android release checks): the part that needs no Railway or phone is done 22 Dec 2026, NOT committed (guide 127). M8 is NOT finished.**
  Load test (`gigssy/loadtest.py`) now also opens the workers' map and the gig map; fails over 300 ms p95 or when a map was never answered.
  `--provider-calls N` (default 0, at most 60, about 32 credits) also times real address search and routes (limit 1.5 s). The seeder has `--workers N`.
  Local run on this PC, 30 people, 1.5 min, 300 gigs, 20 workers, no Redis: feed p95 70 ms, gig map 50 ms, workers' map 65 ms, no errors.
  **That is not the staging number:** one PC, little data, no network. Provider calls were not timed.
  Privacy: the API's own log of that run (1,391 lines) has no position, search text, phone, name or token. Sentry gets no outgoing addresses.
  Android: the store build asks for location "while using" only, no background location. Worked out from the config; no build was made.
  Fixed: a preview or production build on EAS without `EXPO_PUBLIC_MAP_STYLE_URL` came out with no maps and no warning; now it stops with the
  command to run. `eas.json` names each profile's EAS environment.
  Checks: app 783, affected backend files 83 passed, ruff, mypy, import rules, tsc, lint clean.
  **Gig map polish (app only, 23 Dec, guide 142):** Nearby button centred, `WorkFilter` row (all work, my skills by name, categories), pay on single
  gigs, tapped circle marked, distance in the list, own dot from the start, "Show all work" on an empty filtered map. App 821 passed (77 suites), tsc 0,
  lint 0, Android export 0. Seen on the owner's phone after a reload (23 Dec): the new filter row; the centred button, pay on gigs and distance were not confirmed one by one. The new Hindi, Kannada and Telugu texts need a check.
  **Left for M8:** (1) phone check of M2-M6b with a dev build (`eas init` done 23 Dec 2026: Expo project `@santhosh6/gigssy`, id in `app.config.ts`; dev build installed, the owner confirmed on a phone: map, zoom, Nearby, address search, workers' map, offline message; and, with `MAP_ROUTING_PROVIDER=graphhopper` set, the route before unlock: right end point, Navigate, km and minutes, phone number still hidden). **M2-M6b phone check passed 23 Dec 2026.** `ADDRESS_VISIBLE_FROM` was for this test only and is out of `backend/.env` again, then a signed preview build; (2) staging load run after Railway (S6):
  `python -m gigssy.seed_load_users --users 200 --workers 150`, then
  `python -m gigssy.loadtest --base-url https://api.staging.gigssy.com --users 200 --minutes 5 --provider-calls 30`; (3) M7 tests on a real Redis.
  The local Docker DB now has 30 load users and 300 "Load test gig" gigs near Bengaluru (they expire in 1-5 days).

- **Maps M7 (limits for the map provider, usage numbers): code + tests done 22 Dec 2026, NOT committed (guide 120).**
  `maps/infra/allowance.py`, one Redis script shared by all API copies: pace (`GRAPHHOPPER_MAX_RPS`, default 1) and daily credits
  (`GRAPHHOPPER_DAILY_CREDITS`, default 500). Address search stops at 70 % of the day, lookup at 85 %, routes at 95 %. Log warning at 80 %.
  **Needs `REDIS_URL`; without it nothing is counted or limited** (only 3 calls at once, from M3). The owner's local `.env` has none.
  Changed from the design: a call over the pace waits its turn (search 1 s, lookup and route 2 s) instead of failing at once, because at
  1 per second one person typing quickly would have been refused.
  Keeping answers in Redis: built, **off** (`MAP_PROVIDER_CACHE_TTL=0`) until GraphHopper agrees in writing + privacy page names it. Routes never.
  Admin: `GET /admin/v1/maps/usage` (staff) and a "Maps" section on the console's first page. No migration. No app change was needed.
  Checks: app 688, web 188, ruff, mypy, import rules, tsc, lint clean. Backend, two full runs of 875: each 866 passed, 8 skipped (no Redis),
  1 failed, a different one each time; both explained and passing now, and the next full run (22 Dec, 23:02 IST) was **all green: 867 passed, 8 skipped**:
  (1) `test_admin_kpis`: 3 s database timeout while the whole PC stalled (Docker froze too); the query takes 0.2-0.3 s.
  (2) `test_safe_retries`: a bug in the test. It built "now" separately for each request, so when the clock passed a full second in between the
  bodies differed and the API rightly answered 422. Proven with a 1 s delay, fixed (one start time for all requests).
  The Redis tests ran on a stand-in server (fakeredis, outside the repo), **not on a real Redis yet**: `docker compose up -d redis`, then
  `python -m pytest -q tests/test_map_allowance.py`.
  Not known: at what hour GraphHopper's own day starts. We count from 00:00 UTC; its own limit holds either way.

- **Maps M6b (the way to a gig, distance, time, Navigate): code + tests done 22 Dec 2026, NOT committed, NOT seen on a phone (guide 119).**
  API: `POST /v1/maps/routes` (`job_id`, `lat`, `lng`; 10 a minute). Asks `jobs.destination_for`, which is the gig page's own rule, BEFORE the
  provider: 403 `ADDRESS_LOCKED` costs nothing. Over 150 km or no road: 422 `NO_ROUTE`. No migration.
  Switch: `MAP_ROUTING_PROVIDER=graphhopper` in `backend/.env` (default `none`; **not set yet, the owner adds it**). Same key as address search.
  While `ADDRESS_VISIBLE_FROM` is empty, only workers who unlocked get a route.
  App: `RoutePreview` in the location card (small map, km, minutes by car). Loads by itself only if location is already allowed; otherwise a
  button asks. Workers get **Navigate** where Open in Maps was; clients keep Open in Maps. Navigate works without GraphHopper.
  Privacy page now names GraphHopper and MapTiler.
  Checks: backend **860 passed, 3 skipped**; app jest **684 passed, 68 suites**; web **184 passed**; ruff, mypy, import rules, tsc, lint, Android export clean.
  One real route (MG Road to Koramangala) through our code: 5.6 km, 14 min, 1 credit. "No road" costs 0 credits.
  Limits: time is without live traffic; car only (free plan: car, bike, foot; scooter needs a paid plan); free plan = 500 credits a day,
  shared with address search. The pace and daily budget came with M7.

- **Maps M6a (address before the unlock): code + tests done 22 Dec 2026, SWITCHED OFF, NOT committed, NOT seen on a phone (guide 118).**
  Switch: `ADDRESS_VISIBLE_FROM` (backend env, date + time + zone; empty = off, today's rule). Applies only to gigs posted after it.
  Rule in one place: `jobs/application/address_access.py` `SeeAddress` (ID verified, not suspended, not blocked, gig open and not over,
  at most 60 different gigs per 24 hours). Views are logged in `ops.audit_log` (ids only), which also does the counting. No migration.
  API: gig page has `address_visible` + `address_hidden_because` (`unlock|verify_id|closed|daily_limit`); `address_revealed` still means "paid".
  `/v1/meta` sends `address_visible_from`; once it is set the posting form tells clients who can see the address.
  App: `alreadyUnlocked()` looks only at the application's status; the unlock screen never sells an address the worker already sees.
  Checks: backend **842 passed, 3 skipped**; app jest **673 passed, 67 suites**; web **184 passed**; ruff, mypy, import rules, tsc, lint, Android export clean.
  Error hit: `test_weekly_metrics...` failed once with a 3 s statement timeout while the app tests and Android export ran beside it; the query takes 0.15 s alone.
  **Before switching on:** publish the website and an app build with these texts; the app does NOT enforce `min_app_version`, so older
  test builds would still promise a private address. Set the date at least a day ahead (open apps re-read `/v1/meta` hourly).
  Owner decided 22 Dec: the hired worker keeps seeing the address (and route) until the gig is finished or cancelled, also without unlocking; the daily limit never hides their own job.
  Checked after that change: backend **860 passed, 3 skipped**, app 684, web 184.
  Error hit and fixed: `test_categories` failed with a 3 s database timeout. The admin categories query (`payments/infra/postgres.py`
  `SqlCategoryAdmin.all`) counted open gigs once PER category, reading the whole gigs table 97 times: 562 ms idle, over 3 s on a busy PC.
  Now counted once with GROUP BY: 8 ms, same numbers. The weekly metrics timeout earlier was a different query (0.15 s); it has not come back, cause not proven.

- **Maps M5 (gigs on the workers' map, no exact place given away): code + tests done 22 Dec 2026, NOT committed, NOT seen on a phone (guide 117).**
  Leak closed: the feed gave a locked gig's place away in FOUR ways, not only the distance: radius filter, sort order and the page
  cursor (it held the unrounded distance) also used the exact pin. All now use `approximate()` (middle of a fixed 0.005 degree square, up to 393 m off).
  API: `GET /v1/maps/clusters?kind=jobs` (counts to zoom 13, single gigs from 14, at most 200); list and map share one filter text (`_FINDABLE`).
  `category` takes several codes with commas. New `shared/map_grid.py`. No migration.
  App: List / Map switch on Find work (hidden where no map can be drawn), `JobMap`, `WorkerMap`, shared `ClusterMap` + `ClusterLayer`,
  `src/lib/clusterMap.ts`. "My kinds of work" is on at first, one tap turns it off. Distances show as `~1.2 km`, never under `~0.5 km`.
  Checks: backend **834 passed, 3 skipped**; app jest **664 passed, 67 suites**; web **184 passed**; ruff, mypy, import rules, tsc, lint, Android export clean.
  Speed (local, 50,000 made-up gigs, rolled back): feed 10-30 ms, map 6-100 ms, so gig counts are not cached (M7 can add it).
  Errors hit: an old feed test allowed only 0.1 km difference and passed by luck; its tolerance now matches the approximation.

- **Maps M4 (clients see how many workers are around): code + tests done 22 Dec 2026, NOT committed, NOT seen on a phone (guide 116).**
  API: `GET /v1/maps/clusters?kind=workers` (sign-in, 60 a minute). Fixed map squares of 0.02 degrees or more, bands `3+` to `50+`, nothing under 3.
  Counted: active account, freelancer, ID verified, alert spot set, app opened in 7 days, **accepted the new privacy notice**. No migration.
  App: `app/workers-map.tsx`, opened from the Need help tab (row hidden where no map can be drawn); `WorkerMap` (shared map parts: see M5).
  Privacy texts changed first: web privacy page, alert settings, feed location text (4 languages).
  **`LEGAL_VERSION` is now `2026-12-22`: after deploy everybody is asked to accept the terms again**, and the map stays empty until workers do.
  Publish the website together with the API, so people read the text they accept.
  Checks: backend **825 passed, 3 skipped, 0 failed, database tests included** (first full run with Docker on since the maps work began);
  app jest 654 tests: 653 passed, 1 expected the old location sentence, corrected and re-run green; web 184 passed; ruff, mypy, import rules, tsc, lint, Android export clean.
  Speed (local, 50,000 made-up workers, rolled back): street view about 26 ms, whole city about 250 ms; `preferences_alert_geo` used.
  Errors hit: the block check read the whole blocks table once per worker (city view 0.8-1.6 s); fixed, and later the check was removed.
  **Owner decided 22 Dec: blocked people ARE counted.** Leaving them out let a client block someone and watch a count drop, which hints at
  that person's square. A test proves a block changes nothing.

- **Maps M3 (job location picker with address search): code + tests done 22 Dec 2026, NOT committed, NOT seen on a phone (guide 115).**
  Both keys are in and work: the MapTiler style + a Bengaluru tile load, and our API code gets real GraphHopper addresses (0.15 to 0.7 s).
  App: `LocationSearch`, new picker in `PlacePicker.tsx` (fixed pin, live address), `src/lib/addresses.ts` (our API first, then the phone's search).
  MapLibre where the build has it; the Google map stays as second choice (Expo Go) until the phone check.
  Backend, after seeing real answers: a place's own name is its area, no "Ward 174" areas, a pin is not named after the nearest shop,
  addresses within 50 km first. `ota-update.js` refuses to publish without `EXPO_PUBLIC_MAP_STYLE_URL` (CI needs it as a repo secret).
  Checks: app jest **641 passed, 65 suites**; backend **598 passed, 209 skipped (Docker off), 0 failed**; ruff, mypy, import rules, tsc, lint, Android export clean.
  Errors hit: two test stand-ins were too simple (hidden preview, map without `animateToRegion`); the app code was right.
  **Next:** owner runs `eas init` (project id still empty) + dev build, checks M2 and M3 on a phone; then M4 (nearby worker clusters).
  Before release: name GraphHopper and MapTiler in the privacy policy; paid plans (GraphHopper's free plan is non-commercial).

- **Maps M2 (the map in the app): code + tests done 22 Dec 2026, NOT committed, NOT seen on a phone yet (guide 114).**
  New package `@maplibre/maplibre-react-native` 11.5.2 (+ its plugin in `app.json`; no new phone permission). `MapScreen`, `MapControls`,
  `src/lib/mapKit.ts`, developer page `app/map-check.tsx` (Profile > "Map check (dev)", not in store builds), 10 texts in 4 languages.
  Checks then: app jest **621 passed, 63 suites, 0 failed**; tsc, lint and Android export clean.
  Error hit: a test expected text that the key-hiding removes; the test was wrong, not the app.
  **Owner, to finish M2:** 1) MapTiler style address in `app/.env`: done; 2) `eas init`, paste the id into
  `app/app.config.ts`; 3) `npx eas-cli build --profile development --platform android`, install the APK; 4) `npx expo start --dev-client`,
  open Map check: map draws, zoom and my-location work, airplane mode shows the failure with retry.

- **Maps M3, backend part (address search API): code + tests done 22 Dec 2026, NOT committed (guide 113).**
  New module `gigssy/modules/maps/`: `GET /v1/geocoding/autocomplete` and `/reverse`, sign-in required, 40 and 20 a minute per user.
  Off by default (`MAP_GEOCODING_PROVIDER=none` = `503 MAPS_UNAVAILABLE`). No migration, no new package.
  Contract: additions only; types regenerated in app and web.
  Checks: `test_geocoding.py` all pass; backend **591 passed, 209 skipped, 0 failed**. **The 209 need the local database (Docker was off): run the
  full suite once with Docker on.** Ruff, format, mypy, import rules clean; app and web tsc clean, web lint clean. App jest not re-run (only generated types changed).
  Errors hit: mypy wanted `Field(default=...)` in the response models; my first design had fake addresses locally, against the no-dummy-data rule.
  **To try it:** GraphHopper key in `backend/.env` as `GRAPHHOPPER_API_KEY`, plus `MAP_GEOCODING_PROVIDER=graphhopper`; restart the API.
  **Next:** the M2 phone check, then the app part of M3.

- **Maps M0 + M1 (audit and architecture): written and approved 22 Dec 2026 (guide 112).**
  MapLibre + MapTiler for the map, GraphHopper for address search and routes, PostGIS for clusters. Read `docs/MAPS_PLAN.md`
  (audit, costs, phases M0-M8) and `docs/MAPS_ARCHITECTURE.md` (endpoints, errors, privacy, limits) first; both are git-ignored.
  **Owner decided 22 Dec: address and route are shown BEFORE unlock** (architecture section 3a, built in M6a; today's code still hides them).
  Trap: `alreadyUnlocked()` (`app/src/lib/unlock.ts`) reads `address_revealed` as "paid", so add a new field, never flip that one.
  Gigs posted before the change stay hidden; app, website, privacy and Play texts must change first.
  Owner decided 22 Dec: only **ID-verified** workers see the address before unlock.
  Working assumptions, owner to confirm: worker map shows grouped alert points,
  not live GPS, and needs new privacy wording in 4 languages first; paid plans (about EUR 69 + USD 30 a month) before release.
  Found then: feed distance was exact to 0.1 km from any point sent, so three requests located a locked gig. Fixed in M5.
  Baseline: backend 549 passed, 209 skipped (Docker off), 0 failed; ruff + mypy + import rules clean; app jest 609 passed, tsc clean.
  **M2 needs from the owner:** a MapTiler key and a way to make a dev build (Expo Go can't draw MapLibre; `eas init` is not done yet).

- **Mobile screens audit: code + tests done 22 Dec 2026, NOT committed; owner phone check pending (guide 111).** App only, no API change.
  Two features were broken: (1) **no chat message could be sent**: the app's message id was not a UUID, so the socket
  answered `BAD_FRAME` and REST `422` (new `src/lib/uuid.ts`; the old test mocked the id and hid it);
  (2) **"From gallery" never opened on Android 12 and older** in our builds: it asked for storage permissions that
  `app.json` blocks (the system picker needs none).
  Also fixed: endless "Loading" when the session ends above the tabs (`src/lib/sessionGate.ts`); own hidden phone number
  shown unmasked to its sender; refresh spinner appearing by itself (`src/lib/usePullRefresh.ts`); job page: withdraw now
  asks first, no paid unlock on a cancelled/expired gig, pull reloads applicants; location/camera refused for good leads
  to settings (`src/lib/links.ts`); typed code kept after a lost connection; 360 photo retry; four languages for the last English texts (hi/kn/te drafts).
  Checks: jest **609 passed, 62 suites, 0 failed**, tsc + lint clean, Android bundle exports. Nothing run on a phone.
  **Phone check:** send a chat message between two phones; "From gallery" on Android 12 or older; sign out on all phones
  from Privacy; does the Android keyboard cover the chat box? (suspected from the code, NOT confirmed, NOT changed).

- **S10 load test: tools done 22 Dec 2026, NOT committed; the real run waits for staging (S6) (guide 110).**
  `gigssy/seed_load_users.py`: fake users `+91900003xxxx` + gigs, refuses `APP_ENV=production`. `gigssy/loadtest.py`:
  sign-in paced under the 60/min/IP limit, feed + job details + meta with think time, chat sockets with pings;
  report p50/p95/p99; PASS = feed p95 < 300 ms and no 5xx; refuses any host but staging or this PC.
  Local smoke run (20 users, 1 min, 10 sockets, local DB): sign-in p95 177 ms, feed p95 53 ms, job p95 32 ms,
  chat ping p95 36 ms, 0 errors. Found: on Windows `localhost` adds ~2 s per new socket (IPv6 first); use 127.0.0.1.
  Checks: `tests/test_loadtest.py` **14 passed**; backend **755 passed, 0 failed, 3 skipped** (one clean run); ruff +
  format + mypy + import rules clean. Local DB has 23 load users (`+919000039970`-`9999`) from these runs.
  Errors hit (mine): two full suites overlapped on the local DB and 1-3 tests failed (alone and in one clean run they
  pass); and a status edit silently did nothing because this file is CRLF.
  **GitHub CI failed 22 Dec on `d51e912` (`master`): tests passed, `pip-audit` failed.** New advisory
  GHSA-rr9w-vmjp-9cg9 (CVE-2026-137940) in Pillow 13.0.0: crash in `ImageMath` divide/modulo on a crafted TIFF. Gigssy
  never calls `ImageMath` and accepts only JPEG/PNG/WebP (`media/infra/adapters.py`); no fixed Pillow exists yet.
  Fixed 22 Dec with the owner's OK (NOT committed): `pip-audit --ignore-vuln GHSA-rr9w-vmjp-9cg9` in
  `.github/workflows/backend.yml`, with the reason in a comment. **Remove the skip and upgrade Pillow when a fix ships.**

- **S9 safe retries: code done 18 Dec 2026, NOT committed (guide 109), committed in `d51e912`. Next: S10 (load test on staging; needs S6 first).**
  D12: `POST /v1/jobs` takes `Idempotency-Key`; the key row in `ops.idempotency_keys` (in the schema since 0001, unused
  until now) commits with the gig (`shared/idempotency.py`, `PostJob`), so a retry returns the same gig and no second
  `JobPosted` alert; same key + other body = `422 IDEMPOTENCY_KEY_REUSED`. App (`app/jobs/new.tsx`): keeps the key after
  a lost answer, a new one only after a real rejection; message in 4 languages. D9: payment and KYC webhooks run on a
  worker thread. D13: Razorpay session with a default timeout (3 s / 10 s) and every SDK call through
  `CircuitBreaker("razorpay")` (`shared/resilience.py` `Guarded`). Contract: header + descriptions; types regenerated.
  Checks: `test_safe_retries.py` **9 passed** (incl. two copies racing on one key against the DB: one gig, one alert);
  backend **741 passed, 0 failed, 3 skipped** after the fix below (the 3 need Redis on 6380); ruff + format + mypy + import rules clean;
  app jest **583 passed**, tsc + lint clean; console vitest **184 passed**, tsc + lint clean.
  The 1 failure was NOT from S9 but a real bug, fixed 22 Dec: reconciliation read only the 100 oldest unpaid orders,
  so 100 still waiting (115 leftover test orders here) blocked every newer one. Now it pages through all of them
  (keyset `(created_at, id)`, up to 2,000 per run, `reconcile_stopped_early` warning past that), 2 new tests.
  Not checked: a real Razorpay call (SDK not installed here, no keys).

- **S8 `/v1/meta` cache + ETag: code done 18 Dec 2026, NOT committed (guide 108).**
  `shared/meta_cache.py`: cities, categories with prices and plan kept in Redis 60 s (`meta:catalog:<migration head>`),
  deleted by the 5 admin routes that change prices, categories or the plan (`payments/api/admin_router.py`).
  `ETag` + `Cache-Control: public, no-cache`, `304` when unchanged; the app keeps the last public answer in memory and
  sends `If-None-Match` (`app/src/api/client.ts`). Redis down or no `REDIS_URL` = database as before. Response shape
  unchanged (contract: description only; `schema.d.ts` regenerated in app and web). Nothing per person is cached.
  `tests/conftest.py` now sets `REDIS_URL=""` so the suite never uses Redis.
  Checks: backend **730 passed, 0 failed, 3 skipped** (the 3 need Gigssy's own Redis on 6380); ruff + format + mypy +
  import rules clean; app jest **582 passed**, tsc + lint clean; console vitest **184 passed**, tsc + lint clean.
  The two-copies test ran on the local DB (admin price change on copy one seen by copy two at once).

- **S7 rate limits in Redis: code done 18 Dec 2026, NOT committed (guide 107).** `shared/rate_limit.py`, per minute:
  feed 60, reads 120, writes 30, staff 300 per user; sign-in endpoints 60 and other anonymous 600 per IP; health checks,
  webhooks and CORS preflight never. `429 RATE_LIMITED` + `Retry-After`; app text in en/hi/kn/te (hi/kn/te drafts).
  Redis down = requests pass (30 s pause, `rate_limit_store_down`). Production refuses to start without `REDIS_URL`.
  New package `redis` 8.2.1 (`uv.lock`; pip-audit: no known vulnerabilities). Redis in `docker-compose.yml` on port
  **6380** and in `.railway/railway.ts`. Found: port 6379 on the owner's PC is another project's Redis (`ll-redis`); the
  first test run used it by mistake, so the tests now only use 6380. Error hit: 3 older tests built a "good production"
  setup without `REDIS_URL` and failed the new check; added it to them. Full suite then **714 passed, 0 failed**.
  **Owner, to see S7/S8 live locally:** `docker compose up -d redis`, add `REDIS_URL=redis://localhost:6380/0` to `backend/.env`, restart the API.

- **S6 Railway staging: files done 18 Dec 2026, NOT committed, nothing created on Railway yet (guide 106).**
  Owner chose Railway Postgres 16 in Singapore. `.railway/railway.ts` (Railway Infrastructure as Code; `railway.json`
  is deprecated): services `postgres`, `api` (pre-deploy `alembic upgrade head`, health check `/readyz`,
  `api.staging.gigssy.com`), `worker`; deploys `master`; secrets only as `preserve()`, typed in Railway.
  Runbook with every command: **`infra/railway/STAGING_RUNBOOK.md`** (outside `docs/` so it is in git).
  Code: the worker waits up to 10 min for the API's migration before handling events (`workers/schema_gate.py`,
  5 tests). Google key on Railway: `GOOGLE_CREDENTIALS_JSON`, already in the code since `25dab4a` (11 Dec).
  Found: `SMS_PROVIDER=console` on staging would print phone password-reset codes into the logs; the runbook says msg91.
  Error hit (mine): I wrote a new `shared/google_credentials.py` over the existing one without reading it first;
  `config.py`'s import then failed in the tests. Restored both files from git before any other change.
  Checks (local DB at `0023`): backend **690 passed, 0 failed, 0 skipped**; ruff + format + mypy + import rules
  clean. No API or contract change, no migration, no new package. Not checked: `railway config plan` (3 `CHECK` lines in the file).
  **Owner (deferred 18 Dec and again 22 Dec, "later"; S10 and S11 wait on this):** follow the runbook from step 1; S6 is done only after `/readyz` says ready, a phone works and a backup restore worked.

- **S5 database indexes + daily clean-up: done 18 Dec 2026, committed in `ee6d334` (guide 105). S6 in progress (above).** Migration **`0023_retention_indexes`**: indexes for codes by IP, unpaid orders, refunds by payment,
  sessions by expiry, read inbox by age, handled-event marks by age. Worker job "old rows removed (retention)", daily
  (`gigssy/workers/retention.py`): delivered outbox events 7 days, handled-event marks 30 days, idempotency keys 24 h,
  codes 7 days, sessions 7 days after expiry, read inbox 90 days; batches of 1,000 with `SKIP LOCKED`. Money, ledger,
  webhook, audit and dead-letter rows are never deleted. No API change, no new setting, no new package.
  Checks (local DB at `0023`, applied by the owner): `test_retention.py` **11 passed** (EXPLAIN uses each new index;
  400-day-old money rows stay); backend **685 passed, 0 failed, 0 skipped**; ruff + format + mypy + import rules clean.
  Error hit: the owner's first `alembic upgrade head` did not reach the local DB (still `0022`; pytest's schema guard
  said so); a fresh window with `DB_TARGET` / `DATABASE_URL` removed fixed it. Supabase at `0023` (owner).

- **S4 worker relay: code done 18 Dec 2026, committed in `ecc7e45` (guide 104). S5 done (above).**
  Events are claimed in a short transaction and handled with no transaction open, on 4 threads (`RELAY_THREADS`);
  one job's or order's events stay in order. Short failures retry after growing waits (8 tries, about 3 h), a bug parks
  only its handler, nothing is sent twice (`ops.processed_events`). Worker opens up to 7 connections: deploy = 74 of 100.
  Migration **`0022_outbox_claims_retries`** (after the hosted-KYC `0021`).
  Checks: backend ruff + format + mypy + import rules clean, contract unchanged; backend suite: **673 passed, 1 failed** (local DB at `0022`); the failure was my own exact decimal compare in `test_relay.py`, fixed with `pytest.approx`, and that file then **8 passed**. One run took 6 min instead of 4 because the PC had 0.8 GB RAM free.

- **Face-score limits from the API: code done 18 Dec 2026, committed in `ecc7e45` (guide 103).** `GET /admin/v1/kyc/{id}` sends
  `face_match_limits` (80 / 50 from the domain rule); the console no longer keeps its own copy. Contract re-exported.
  Checks: backend RESULT_LIMITS; console **184 passed**, tsc + lint clean; app tsc clean.

- **KYC consent text `2026-12b`: code done 18 Dec 2026, committed in `ecc7e45` (guide 102).** One notice for DigiLocker and ID
  photos (the old one spoke only of photos). App only + seed scripts; no backend or API change (any version is
  accepted, old consents stay valid history). hi/kn/te wording is a draft for the native-speaker review.
  Checks: app jest **581 passed** (58 suites), tsc + lint clean, Android export OK; backend ruff + format clean.

- **K4 Cashfree adapter, DigiLocker only: code done 18 Dec 2026, committed in `ecc7e45` (guide 101). Worked end to end on the owner's phone against the Cashfree sandbox, 24 Dec 2026.**
  The keys and IP whitelist are accepted, a DigiLocker link was created, its page answers 200, and the status call says PENDING
  (14 good answers in a row, after a few 403s while the new whitelist entry took effect). **Not tested:** the webhook, and the
  automatic return to the app. **Found:** Cashfree refuses an app link as `redirect_url` ("should start with https"),
  so the API now has a return page `GET /v1/kyc/return` that opens the app (24 Dec, guide 148, NOT committed): set
  `KYC_RETURN_URL=https://<api>/v1/kyc/return`; new `KYC_APP_LINK` (default follows `APP_ENV`). Five KYC tests failed once `.env` had
  `cashfree`; `conftest.py` now pins the mock. KYC + settings tests: 95 passed; full suite **930 passed, 1 failed, 8 skipped** (20 min).
  The failure, `test_an_admin_adds_and_removes_a_reviewer`, is not from this change: `GET /admin/v1/staff` hits the database's
  statement timeout, because old test runs left about 5,500 staff roles in the local DB. Not fixed. ruff + mypy clean, contract unchanged.
  The sandbox link leads to the REAL DigiLocker site (Aadhaar number asked; Cashfree documents no test Aadhaar for it).
  Phone check by the owner 24 Dec (API on Supabase): Cashfree `AUTHENTICATED`, `digilocker=passed`, approved by staff. **Next:** the
  automatic return, which needs an https address that reaches the API. Railway's outgoing IP needs whitelisting too. Cashfree's public docs show no single hosted page with liveness + face match, so the owner chose
  DigiLocker only for now: every Cashfree result goes to the reviewer queue, never auto-approved. `GET /v1/kyc/status`
  also asks Cashfree while a check is pending (no webhook needed). New settings `CASHFREE_KYC_CLIENT_ID`,
  `CASHFREE_KYC_CLIENT_SECRET`, `CASHFREE_KYC_ENV`, `CASHFREE_KYC_API_VERSION` (in `.env.example`). No migration.
  **Owner:** whitelist the IP, register the webhook
  `https://<api>/v1/kyc/webhooks/cashfree`; ask Cashfree about hosted liveness + face match against the DigiLocker
  photo, webhook event names, `x-api-version`. Decide whether reviewers may approve a
  DigiLocker-only result (no face to compare).
  Checks: backend **666 passed, 0 failed** (local DB; 12 new tests in `test_cashfree_kyc.py`); ruff + format + mypy clean; contract re-exported, app + web tsc clean.

- **K3 console shows hosted check results: code done 18 Dec 2026, committed in `ecc7e45` (guide 100). K4 done (above).**
  `GET /admin/v1/kyc/{id}` adds `provider`, `submitted_at` and per check `score` + `result_code` (staff only; the
  app's status has no scores). Console: "DigiLocker" queue rows, a check-results table with scores and provider codes,
  why it needs a person, 2 approve ticks, hosted reject reasons. No migration. Contract re-exported, `schema.d.ts`
  regenerated in `app/` and `web/`. **Restart the API** to see it.
  Checks: backend **654 passed, 0 failed** (local DB), ruff + format + mypy clean; console **184 passed** (23 files), tsc + lint clean;
  app tsc clean. One full backend run failed `test_admin_jobs::test_list_filters_and_pages` (KeyError 'items') while
  the console tests ran at the same time; it passed alone and in the clean re-run.

- **K2 hosted KYC in the app: code done 18 Dec 2026, committed in `ecc7e45` (guide 99). Not checked on a phone.
  K3 done (above).**
  KYC screen: consent tick, then "Verify with DigiLocker" (recommended) or "Use ID photos instead" (old form).
  Opens `verify_url` with `expo-web-browser` `openAuthSessionAsync`, back to `<scheme>://kyc/done` (new route
  `app/app/kyc/done.tsx` only reloads the status). Every result comes from `GET /v1/kyc/status`: pending
  (asks again at 2, 3, 5 ... 30 s, then "Check again"), approved, in_review, rejected (reason + "Try again"),
  none (back to the choice). Start errors 503 / 409 / 422 have their own messages; 503 points to photos.
  New package `expo-web-browser` ~58.1.0 (installed with `npx expo install`; plugin added in `app.json`).
  No API change. **Owner, to check on a phone:** the API must be reachable from the phone (the mock page lives on
  it); set `KYC_RETURN_URL` to the app's link (`gigssy-dev://kyc/done` dev build, `exp://<PC-IP>:8081/--/kyc/done`
  Expo Go) or the browser stays open until closed (the app still shows the right result). Consent wording: done as `2026-12b` (above).
  Checks: app jest **580 passed** (58 suites, 20 new tests), tsc + lint clean, Android export OK.

- **K1 hosted KYC backend (DigiLocker + selfie liveness + face match), mock provider: code done 18 Dec 2026,
  committed in `ecc7e45` (guide 98). K2 done (above).**
  Plan K1-K4 (owner chose 18 Dec 2026): K1 backend + mock, K2 app, K3 console shows check results, K4 real Cashfree
  adapter (owner first: confirm with Cashfree that KYC Studio does all three in one hosted flow and matches the face
  against the DigiLocker photo; get sandbox keys). Photo KYC is unchanged and stays as the fallback.
  Migration `0021_hosted_kyc` (local DB done by the owner 18 Dec; **Supabase still at 0020 or older**). New API:
  `POST /v1/kyc/hosted/start`, `POST /v1/kyc/webhooks/{provider}`; `GET /v1/kyc/status` + admin queue/detail have
  `method`, `decided_by`, `checks`. New variables: `KYC_PROVIDER` (local default `mock`, server default `none` =
  start answers 503), `KYC_WEBHOOK_SECRET`, `KYC_RETURN_URL`. Rule: approved only when all three checks pass and
  face score >= 80; clear failures refused with a reason; the rest goes to the reviewer queue.
  Error hit: the first `0021` had several statements in one `op.execute` -> asyncpg "cannot insert multiple commands
  into a prepared statement"; nothing applied (transaction). Fixed with one `op.execute` per statement; checked
  upgrade -> downgrade -> upgrade in a rolled-back transaction before the owner re-ran it.
  Checks: backend **654 passed, 0 failed** (local DB at `0021`), ruff + format + mypy + import rules clean, contract
  re-exported; console **177 passed**, tsc clean; app tsc clean, jest **560 passed** (56 suites; an earlier run alongside other test runs had 1 failure, unnamed, likely a timing flake; the clean re-run passed). Not done: duplicate-identity check
  across accounts (needs a stable provider id, K4), K2-K4.

- **S3 logs: code done 18 Dec 2026, committed in `ecc7e45` (guide 97).**
  JSON log lines on servers with a request id; personal data removed; Sentry off until `SENTRY_DSN` is set; admins
  see whether the worker runs. New: migration `0020_worker_heartbeats`, package `sentry-sdk` (in `uv.lock`),
  variables `LOG_FORMAT`, `SENTRY_DSN`. No API contract change (the KPI response has 2 more numbers).
  Checks: console **177 passed**, tsc + lint clean; backend ruff + format + mypy + import rules clean, contract up to
  date, pip-audit clean; backend suite **624 passed, 0 skipped** (local DB at `0020`).

- **S2 container limits: code done 17 Dec 2026, committed in `ecc7e45` (guide 96).**
  One API process works on 10 requests at a time, opens at most 15 connections (12 + 2 + 1 chat) and checks 2
  passwords at once; the worker opens at most 3. Old + new copies during a deploy: 66 connections. Package versions
  are fixed in `backend/uv.lock` (image and CI use it). Container start-up is in `backend/gunicorn.conf.py`.
  New variables, all optional: `API_THREADS`, `DB_POOL_MAX`, `PASSWORD_HASH_PARALLEL`, `WEB_CONCURRENCY`,
  `DATABASE_DIRECT_URL`. No migration, no API change. After changing packages in `pyproject.toml`: `uv lock` in `backend/`.
  Checks, on the locked versions: backend **600 passed, 0 skipped**, ruff + format + mypy + import rules clean, contract up to
  date, pip-audit finds nothing. **Owner still to do: build and start the image (guide 96).**

- **S1 safe settings for Railway: code done 17 Dec 2026, committed in `ecc7e45` (guide 95).**
  Plan: `docs/SCALE_AND_RAILWAY_PLAN.md` (S1-S11, one per chat; audit in guide 94). On Railway the API and worker
  refuse to start without `APP_ENV=staging|production`. Outside local/test they refuse short or missing secrets,
  missing Razorpay keys and, in production, Razorpay test keys. A plain `postgresql://` URL works. The caller's
  address comes from `X-Real-IP` on Railway (`CLIENT_IP_HEADER`). No migration, no API change; local use is unchanged.
  Checks: backend **589 passed, 0 skipped** (local DB at `0019`, 41 new tests), ruff + format + mypy + import rules
  clean, contract up to date. Nothing deployed: **don't deploy before S1-S5.**
  Owner decides before S6: database on Railway Singapore (recommended) or India hosting.

- **Post a gig, step 2 without typing: done 17 Dec 2026, committed in `96daaac` (guide 93). Time and map selection
  checked by the owner on the phone: works.** App only, no API change. Start time: tap hour, minutes, AM / PM. Hours: − / + and 2, 4, 8, 12,
  with the end time. Place: `react-native-maps` (new package, 1.29.11) shows the pin; "Choose on map" moves
  it or searches an address. The address comes from the pin; only flat, floor or landmark is asked,
  optional. If the phone finds no address, it is asked for. **Bug fixed:** red errors stayed after the
  field was corrected. **Owner, before a store / dev build:** a Google "Maps SDK for Android" key in EAS
  as `GOOGLE_MAPS_API_KEY`. Expo Go needs none. Without it the build hides the map and offers GPS + search.
  Checks: app jest **560 passed** (56 suites), tsc + lint clean, Android export OK, `expo install --check` clean.

- **Four-tab bar, one search for gigs, one category box, back arrows: code done 17 Dec 2026, committed in `fac079f`
  (guide 92). Not checked on a phone. Restart the API** (`GET /v1/jobs` has a new `q`; no migration).
  Bar: Find work, Need help, Chat, Profile. **Bug fixed:** the dock looked for `options.hidden`, but Expo
  Router turns `href: null` into `tabBarItemStyle.display = "none"`, so all six tabs were drawn.
  Removed as duplicates (owner asked): the top Find work / Need help switch, Profile's "Active mode" card,
  the Post a gig tab. Applications is now a page (`/applications`) opened from Find work; "Post a new gig"
  is a button on Need help. Find work search covers title, details, area and category name on the server.
  Post a gig, profile step and edit profile use `CategorySelect` (type or open the list).
  Back: arrow and phone button on Chat / Profile return to your side; on Post a gig they go one step back.
  Checks: app jest **545 passed** (55 suites), tsc + lint clean, Android export OK; backend **548 passed**
  (local DB), ruff + mypy clean; web **173 passed**, tsc clean.

- **App moved to Visual system v3 (light, peach, pill buttons, logo on every page) + Expo warnings fixed:
  code done 17 Dec 2026, committed in `fac079f` (guide 91). Not checked on a phone.** App only, no API change.
  New `AppHeader` (back, title, Gigssy icon; adds the status-bar height) replaces the native headers;
  `HomeHeader` (full logo, alerts, role switch) on Jobs and My gigs; full logo on sign-in, terms and
  profile step. **Bug fixed:** "Before you start" was drawn under the clock (it had no header and no top
  inset). Buttons: pills, readable grey when off, centred on empty pages, `grow` shares a row. Empty gap
  above the bottom bar on ID check / code / post a gig removed (inset was added twice). White tab bar.
  Expo SDK patch updates (expo 58.1.4, react-native 0.88.2, expo-router 58.1.1 and others); `expo-status-bar` added
  to plugins; `expo-notifications` is loaded on first use, so Expo Go no longer prints its two warnings.
  Checks: app jest **538 passed** (53 suites), tsc + lint clean, Android export OK, `expo install --check` clean.
  **Not built from the v3 canvas:** Anek heading font, Nearby map button, gig search and filters, the
  performance screens, round category tiles, two-column ID photos.

- **Full backend suite on the local DB at `0019`: 547 passed, 0 failed, 0 skipped (17 Dec 2026, 4 min 12 s).**
  This covers the DB tests that older entries below call "not run" (plan, email codes, address, cities).
  The first run had 2 failures: (1) `test_schema_matches_doc_4` did not list the three `0016` plan
  tables: list updated; (2) real bug: after paying with free days left, `in_free_period` stayed true, so
  the app and console showed "Free". `paid_cover` now also counts a paid month booked to start later.

- **All-India launch, home city from the phone's location: code done 17 Dec 2026, committed in `fac079f`
  (guide 90).** Migration `0019_all_india_cities`: `lat`/`lng` on `kernel.cities` + 136 cities in all
  36 states and UTs, all live. `/v1/meta.cities` now reads the DB (was hard-coded to Bengaluru). A gig's
  `city_code` is the open city nearest its pin (every gig used to be saved as `BLR`). App: new
  `CityPicker` picks the nearest city from the location (worked out on the phone), or by search (old
  names work too); Profile shows the city name. Privacy, terms, store and console texts updated.
  Supabase and the local DB are both migrated to `0019` (checked 17 Dec 2026).
  Google Maps: city, feed and pins need no key (phone GPS). A key is only needed for a map drawn inside
  the app: not built, `react-native-maps` is not installed.
  Checks: ruff + format + mypy clean; backend no-DB tests **372 passed**, 175 skipped; app jest **533
  passed** (52 suites), tsc + lint clean, Android export OK; web vitest **173 passed**, tsc + lint clean.
  0019's SQL was run up and down on the local DB in a transaction and rolled back. **Not checked on a phone.**

- **Photo upload fixed + optional address: code done 17 Dec 2026, committed in `fac079f` (guide 87).**
  **Bug (owner's phone):** `POST /v1/media/{id}/complete` gave 422 for every photo. Found by reading
  the installed Expo code: its `fetch("file://...")` doesn't decode the Expo Go cache path and
  resolves with a 404 whose body is "File not found"; the app uploaded that text as the photo.
  `uploadPhoto` now takes the bytes from the resizer's base64 (covers avatar, KYC, police, 360°).
  Address: line, city, state, PIN, all optional, any place in India, in the profile step and Edit
  profile; AES-GCM in `identity.users.address_enc`, only its owner sees it, in the data export,
  cleared on erasure. **Migration `0018_profile_address`: run it BEFORE restarting the API**, or every
  account read fails.
  **Email code still not arriving (23 Dec 2026):** `EMAIL_PROVIDER=msg91` is set now, but MSG91 answers
  401 with `apiError` 418: this computer's IP is not whitelisted for the key. The email sender now always uses
  IPv4 (it was going out over IPv6; 09:05 IST: still 418). Owner: restart the API, whitelist the IPv4 in MSG91
  (guide, Troubleshooting), and put `MSG91_EMAIL_FROM` on `MSG91_EMAIL_DOMAIN` (still different domains).
  The API now logs `msg91_error` and `reason` (`adapters.py`, tests in `test_email_codes.py`). Checks: ruff,
  format, mypy clean. Full backend run on the local DB at `0024_disputes` (owner migrated it), ~08:52 IST:
  **884 passed, 4 failed, 8 skipped**. The 4 (`test_admin_jobs` list, `test_admin_kpis`, 2 in `test_admin_metrics`)
  hit the 3 s `statement_timeout` while the computer was at 100% CPU (lint, mypy and a second pytest ran beside
  them); the same SQL takes 0.02 to 0.5 s and all 4 passed when rerun. No single all-green run yet.
  After the IPv4 change: `test_email_codes.py` **38 passed**, ruff + format + mypy clean.
  Skipped: 8 Redis tests (nothing on port 6380). `test_disputes.py::test_support_contact_is_sent_only_when_set`
  passes with a DB, but errors instead of skipping without one.
  Storage: no S3 code or settings exist; photos go to `backend/.local-storage` (local) or GCS.
  Checks: ruff + format + mypy clean; backend no-DB tests **362 passed**, 174 skipped; app jest
  **527 passed** (51 suites), tsc + lint clean, Android export OK; web tsc clean. DB tests not run
  (local DB at `0015`). Photo fix not yet confirmed on the phone.

- **Sign-up and forgot-password flow audited and completed: code done 17 Dec 2026, committed in `fac079f`
  (guide 86).** Flow: name, email, mobile, password, confirm password -> emailed code -> terms ->
  profile step (photo required, name, city, role, skills) -> ID check -> app. The ID check can be
  left with "Do this later" (the server still refuses posting / applying without a verified ID);
  staff review it later. **Bug fixed:** `/v1/auth/signup` saved the default city `BLR`, so
  `profile_complete` was true at once and new accounts never saw the profile step. `city_code` is
  now optional with no default (no migration). Accounts made before this are not asked again.
  Also: resend with a 30 s countdown on sign-up; forgot password asks the new password twice, has
  the countdown, "Change details" for a mistyped email, and resend errors next to the code; the
  wrong-code text no longer says "SMS" (4 languages). New `ProfilePhotoEditor` (shared with Edit
  profile). Contract re-exported, `schema.d.ts` regenerated.
  Checks: ruff + format + mypy clean; backend no-DB tests **356 passed**, 174 skipped; app jest
  **524 passed** (50 suites), tsc + lint clean, Android export OK; web vitest **152 passed**, tsc clean.
  **DB tests not run: local DB is at `0015`, the code needs `0018`.** Not checked on a phone.
  **Owner, for real Gmail codes:** `backend/.env` still has `EMAIL_PROVIDER=console` (the code prints
  in the API terminal). Set `msg91`, and check `MSG91_EMAIL_FROM`: it is on the parent domain, not on
  `MSG91_EMAIL_DOMAIN`. It should be an address on the verified domain. No real email sent yet.

- **Console shell: scrolling, page width, small sidebar, search bar: code done 17 Dec 2026, NOT
  committed (guide 89).** Web only, no API change. All 18 pages share one content width and none is
  wider than the window (measured at 1920, 1280, 1024 and 375 px with a fake API, **not real data**;
  the fake API has no worker-plan answer, so that page was seen only in its error state). Tables
  scroll inside their card with pinned headings; sidebar shrinks to icons (saved per computer);
  Ctrl K search opens pages and searches Users / Jobs. Checks: web vitest **173 passed**
  (23 files), tsc + lint clean, production build OK.

- **Side-by-side KYC and Reports review: code done 17 Dec 2026, committed in `fac079f` (guide 88).** Web
  only, no API change. Queue on the left, one person on the right. KYC keys: J next, K previous,
  O show images, A approve, R reject. J / K never open images (each opening logs `pii.view`).
  **New rule in the console:** Approve works only after all four checks are ticked (console only;
  the API does not enforce it). Reports: Skip, next report after a decision, reviewers read only.
  First page tests for both pages (15 new). Checks: web vitest **167 passed** (23 files), tsc + lint
  clean; looked at in the browser at 1440 px and 375 px with a temporary fake API, **not with real data**.

- **Staff console redesign (look of the "Staff console" design page): code done 15 Dec 2026, NOT
  committed (guide 85).** Web only, no API change. New `web/src/styles/staff.css`, scoped to
  `.staff-theme`, so the public site is unchanged. Light sidebar in 5 groups with live counts,
  Overview with a "Needs attention" list (late queues first) above all 19 KPI tiles, new sign-in
  page, and one heading / tab / table / button / badge style on every console page.
  Checks: web vitest **152 passed** (21 files), tsc + lint clean, production build OK; looked at in
  the browser at 1440 px and 375 px with a temporary fake API (Docker was off), **not with real data**.
  Not built from the design: the bell, charts on Weekly metrics,
  Jobs extra filters / CSV.

- **Email codes through MSG91 (SMS waits for DLT): code done 12 Dec 2026, since committed (guide 84).**
  `OTP_CHANNEL=email` (default): sign-up proves the EMAIL with a 6-digit code
  (`POST /v1/auth/email/code`), the typed mobile is stored encrypted + hashed but unchecked
  (`users.phone_verified = false`) and can't be used by a second account (409 `PHONE_TAKEN` /
  `ACCOUNT_EXISTS`); code sign-in `POST /v1/auth/email/verify`; "forgot password" emails the
  account's address (`channel: "email"` in the reply); the web deletion page takes email + code;
  `/auth/otp/request` answers 503 `SMS_CODES_OFF`; `/v1/meta.auth.code_channel` tells the app.
  A texted code never opens an account whose phone was only typed. Same limits as SMS (3 per
  target / 10 min, 10 per IP / hour, 5 tries, 5 min, only an HMAC of the code stored).
  Migration `0017_email_codes` (users.phone_verified, credentials.email_verified_at,
  otp_challenges.channel). Adapter `Msg91EmailCodeSender` (API checked on docs.msg91.com:
  `POST /api/v5/email/send`, template variable `otp`); `EMAIL_PROVIDER=console` prints
  `[DEV OTP] email a***@...`; production refuses console email when the channel is email.
  App: sign-up, sign-in code card, code screen and forgot password follow the channel (4
  languages). Console: staff code sign-in and `/delete-account` take an email.
  Checks: ruff + format + mypy clean; backend no-DB tests **355 passed** (29 new email-code +
  27 new JWT/role tests); web vitest **145 passed**, tsc + lint clean; app jest **511 passed**
  (48 suites), tsc + lint clean, Android export OK. **DB tests (incl. 3 new email API tests and
  `test_plan.py`) not run: the local Docker DB was not running.**
  **Owner (MSG91 -> Email):** verify a sending domain (DNS), make a template with `{{otp}}`,
  then set in `backend/.env`: `EMAIL_PROVIDER=msg91`, `MSG91_EMAIL_DOMAIN`, `MSG91_EMAIL_FROM`,
  `MSG91_EMAIL_TEMPLATE_ID` (the `MSG91_AUTH_KEY` is the same). Later, after DLT:
  `OTP_CHANNEL=sms` + decide who keeps a number typed by an email-signup account.

- **Worker plan, first version (₹49 + GST a month, 12 Dec 2026, guide 83): replaced on 24 Dec** by the three plans at the top of this file (guide 155).

- **Railway later (owner, 11 Dec 2026): not deploying now.** Kept one ready piece:
  `gigssy/shared/google_credentials.py` (Google key from `GOOGLE_CREDENTIALS_JSON`, raw or
  base64, written to a mode-600 file at start-up; does nothing when unset), called from
  `get_settings()`; `tests/test_google_credentials.py` 8 passed. NOT done until the owner
  decides: `railway.json` for API + worker, privacy text (Railway + Supabase Mumbai), runbook.

- **Google Play rules (terms, deletion without the app, sign out everywhere): code done 11 Dec
  2026, since committed (guide 82). Readiness list: `docs/PLAY_STORE_READINESS_2026-12-11.md`.**
  Backend: `LEGAL_VERSION = "2026-12"`; `POST /v1/me/legal` stores Terms + Privacy acceptance
  with its version; `/v1/me` has `terms_accepted`; posting and applying refuse with 403
  `TERMS_REQUIRED` until accepted; `/v1/meta.legal` gives the document links. `POST
  /v1/auth/logout-all`. Public `POST /v1/account/deletion-request` (phone + texted code, same
  7-day undo; 404 if no account, never creates one). Real client IP via `TRUSTED_PROXY_HOPS`
  (audit O1; Terraform default 1). Gigs and applications are never deleted (checked every SQL
  DELETE); erasure keeps them without the name and admins still see them (new asserts in
  `test_dpdp`). Web: public `/terms`, `/privacy`, `/delete-account` (texts are drafts:
  `LEGAL_TEXT_REVIEWED = false` shows "Draft" until a lawyer checks them). App: terms screen
  gate before the tabs, links + "Sign out on all phones" in Privacy, 4 languages; Android
  `blockedPermissions` adds storage and "draw over apps" (production manifest checked).
  Test helpers in 14 backend files now accept the terms (`tests/legal_helper.py`).
  Checks: ruff + format + mypy clean; backend no-DB tests **122 passed** (incl. 9 new unit
  tests + contract); web vitest **131 passed**, tsc + lint clean; app jest **488 passed** (46
  suites), tsc + lint clean, Android export OK. **Backend DB tests (incl. 6 new in
  `test_play_store_rules.py`) not run: local DB still at `0014`.** `.expo/types/router.d.ts`
  was patched for `/terms`; `npx expo start` regenerates it the same way.
  **Backend on the local DB (0015, migrated 11 Dec): 431 passed, 0 failed, 0 skipped (2 min 49 s).**
  The first full run found 11 failures, fixed: a turned-off category still took gigs for up to
  5 minutes (cache) -> `SqlCategoryRules.is_active` now reads the DB on every post; the review
  test-account seed tool now accepts the terms; tests updated for the new rules (privacy consent
  present, unknown category -> `CATEGORY_CLOSED`, revoked refresh -> 403 `SESSION_REVOKED`,
  deleted client has no public name in the admin gig list).
  **Owner:** lawyer review of the texts + a real Grievance Officer contact (privacy page says
  privacy@gigssy.com), payments policy decision (P1), MSG91, server, Razorpay, Play account.

- **Categories (21 pilot categories, admin-managed): code done 11 Dec 2026, since committed (guide 81).**
  Migration `0015_more_categories` (+14, no baby care; police check for lifeguard, security
  guard, house cleaning, home cook, handyman; prices ₹49/₹29 unlock, ₹49/₹29 boosts).
  `/v1/meta` now reads categories + unlock price from the DB. Admin API `GET/POST/PATCH
  /admin/v1/categories` (audited); posting in a turned-off category -> `CATEGORY_CLOSED`.
  Console page `/admin/categories`. App icons + colours for the new codes. Contract
  re-exported, `schema.d.ts` regenerated.
  Checks: ruff + format + mypy clean; web vitest **126 passed**, tsc + lint clean; app jest
  **480 passed** (45 suites), tsc + lint clean, Android export OK. Backend DB tests: see the Play rules entry (431 passed).
  **Not done (next step, owner's request):** gigs longer than a day (weekly / monthly pay, up to
  ~1 month) and an optional "applications close at" date and time on posting.

- **Backend audit Day 1 (money safety): code done 11 Dec 2026, since committed (guide 80).**
  Audit list and 7-day plan: `docs/BACKEND_AUDIT_2026-12-11.md`. Fixed P1 (Razorpay event id from
  the `X-Razorpay-Event-Id` header), P6 (`payment_capture: 1`), P2/P3 (every captured payment
  that can't buy anything is refunded in full by payment id and logged), P4 (completing a gig
  closes unpaid applications; unlocks refused with `JOB_CLOSED` on a closed gig). Contract
  re-exported (one optional header), `schema.d.ts` regenerated in app and web.
  Checks: ruff + format + mypy clean; pytest on the local Docker DB **403 passed, 0 skipped**
  (2 min 14 s; incl. 3 new tests in `test_unlocks.py` + `test_razorpay_adapter.py`); app + web tsc
  clean. (A first run right after `docker compose up` skipped 68 DB tests: the DB was still
  starting and each file's 3 s connection check gave up. Run again once the DB is ready.)
  **Next:** owner commits Day 1; then categories (owner's new request: ~20 categories, admin
  category management, longer gigs, optional "applications close at").

- **UI redesign U6 (ID check, police check, report, privacy): done and committed 11 Dec 2026
  (guide 79). This completes the redesign (U1-U6). Owner reported the phone pass done and merged
  it into `master` (`0b1da57`) on 11 Dec 2026.**
  App only, no API change. New `PhotoTile` (dashed camera box -> preview, "Added", Retake;
  gallery link except for the selfie) used by KYC and police. KYC: shield hero, icon per
  photo, privacy promise in a teal strip by the consent, status screens with a big icon,
  Submit in a bottom bar. Police: status icon, three photo tips, "usually within 2 working
  days". Report: tappable coral "Call 112" strip first, reasons as a radio list. Privacy:
  Download -> What you agreed to -> Delete (coral, danger button), icon headers.
  Checks: app jest **466 passed** (45 suites), tsc + lint clean, Android export OK.
  **Next:** implementation is complete; what is left needs the owner's accounts (see "Next step" at the end).

- **UI redesign U5 (applicants, rate, applications, chat, profile, inbox): done and committed 11 Dec
  2026 (guide 78); owner phone check pending.** App only, no API change.
  Applicant card: no pill while waiting, note in a grey bubble, Decline | Accept side by side.
  Rate: big centred avatar, "Rate <name>", 36 px star icons, label under. Applications:
  "Active · n / Past · n", title + pill row, accepted next step in an amber box. Chats: tight
  rows with short time (3:02 pm / Yesterday / 3 Dec), amber unread count, footer note;
  thread header card (avatar, role, "Gig" button), round amber send button, tailed bubbles.
  Profile: stats (gigs done, rating, ratings), icon rows with KYC / skills subtitles.
  Inbox: Today / Earlier groups, icon per alert kind, settings link at the bottom.
  Not built (no API data): pay on application rows, distance on applicants, the no-shows
  count, the gig title in chat rows; "Mark all read" (opening the inbox already marks read).
  Checks: app jest **461 passed** (44 suites), tsc + lint clean, Android export OK.

- **UI redesign U4 (sign-in, code, onboarding, post a gig): done and committed 11 Dec 2026
  (guide 77); owner phone check pending.** App only, no API change.
  Sign-in opens on "+91 mobile number" + Send OTP (sends the code, then opens the code step);
  "Use password or email instead" shows the old password form unchanged. Code step: six
  boxes on one hidden input (paste / SMS autofill work), auto-verify on the 6th digit, "Send a
  new code in 0:30" timer, Verify in a bottom bar; opened directly it still asks for the
  number. Onboarding: intent cards with a line each, language chips, Continue in a bottom
  bar. Post a gig: 3 steps (what · when and where · check and post) with a progress bar,
  a − / + people stepper, Back / Edit, Android back = previous step, per-step checks from the
  same `validatePostJob`. Not built: the design's "Step 2 of 3" on onboarding (no real step 3
  follows). Checks: app jest **455 passed** (44 suites), tsc + lint clean, Android export OK.

- **UI redesign U3 (job detail + unlock): done and committed 11 Dec 2026 (guide 76); owner
  phone check pending.** App only, no API change. Job page: pay as the biggest number,
  three fact tiles (when / where / spots), "How this gig works" with the real unlock price
  from /v1/meta (shown only before applying), and a bottom bar that never scrolls away:
  "I'm interested" + "exact address stays hidden" before applying, "Unlock contact" once
  accepted, nothing on your own gig or while pending. Unlock screen: "<client> accepted
  you" first, what you get with icons, the refund promise apart in teal, the one-time fee on
  its own row. Also: unlock screen no longer crashes if a gig has no start time. Checks: app
  jest **437 passed** (42 suites), tsc + lint clean, Android export OK. Notion row added at commit time.

- **UI redesign U2 (client "My gigs" home): done and committed 11 Dec 2026 (guide 75); owner
  phone check pending.** Backend: `GET /v1/me/jobs` gains `area_label`, `pending` (applications
  waiting for accept/decline) and `unlocked` (contacts unlocked); additive, defaults 0, so old
  apps are unaffected. Contract re-exported, `schema.d.ts` regenerated in app and web. App:
  "Needs your decision" card (open gig with most people waiting, amber "Review applicants"),
  gig cards with filled / to review / unlocked, "No applicants yet" + "Boost this gig" on an
  open gig nobody applied to, gig count per filter; the top "Post a new gig" button moved into
  the empty state (posting is the amber dock tab). Not drawn: applicant avatars (no names in
  this list). Checks: backend **397 passed** (3 min, run alone), ruff + format + mypy clean;
  app jest **434 passed** (42 suites), tsc + lint clean, Android export OK; web **117 passed**,
  tsc + lint clean.
- **Committed and pushed 11 Dec 2026: `ba2ca79`** (U1 + Visual system v2 V1-V4, guide 70-74).
  Claude ran the commit and push at the owner's request.

- **Visual system v2, step V4 (inputs, headers, rows): done 11 Dec 2026, since committed (guide
  74); owner phone check pending. Visual system v2 is now fully applied (V1-V4).** Text fields:
  52 px, radius 14, soft grey outline, 2 px teal while typing, coral on error. Stack headers:
  Space Grotesk titles. Bordered boxes became shadow cards: Profile link rows, Edit profile photo
  box, sign-in card, the other person's chat bubbles. **Fix of a V1 side effect:** unread inbox
  alerts were marked by a teal card border that V1 removed; now a soft teal fill + the "New"
  pill. New `inbox-screen.test.tsx` (2) + 2 input tests. Checks: app jest **428 passed** (42
  suites), tsc + lint clean, Android export OK.
  **Next:** owner phone check of U1 + V1-V4 together, commit, then U2 (client My gigs home).

- **Visual system v2, step V3 (coloured category icons): done 11 Dec 2026, since committed
  (guide 73); owner phone check pending.** `categoryColors` in `tokens.ts` (one soft tile + dark
  icon colour per `kernel.categories` code, unknown codes look like Other), new
  `src/components/CategoryIcon.tsx` (Mic, Truck, Book, PawPrint, Car, Monitor, LayoutGrid),
  `Chip` takes an optional `icon`. Used on the feed's category chips, the job ticket and the job
  detail badges. Checks: app jest **424 passed** (41 suites), tsc + lint clean, Android export OK.
  **Next:** V4 (screen headers, inputs, bordered rows in Profile / inbox), then U2 client home.

- **Visual system v2, step V2 (floating navy tab dock): done 11 Dec 2026, since committed
  (guide 72); owner phone check pending.** New `src/components/FloatingDock.tsx`, used as the
  `tabBar` in `app/(tabs)/_layout.tsx`: rounded navy bar inset from the edges, active tab amber
  with navy text, others light grey-blue, unread counts as amber badges; hidden tabs skipped,
  `tabPress` emitted first so "Post a gig" still opens the form. Tests `floating-dock.test.tsx`
  (6). Checks: app jest **413 passed** (41 suites), tsc + lint clean, Android export OK.
  **Next:** V3 coloured category icons, then V4 (headers, inputs, bordered rows).

- **Visual system v2, step V1 (colours + UI kit): done 11 Dec 2026, since committed (guide 71);
  owner phone check pending.** Source: board "Visual system v2" on the design canvas. Page
  background is now cool light grey `#F3F4F8` with white cards (radius 20, soft shadow, no
  border); `accent` buttons are amber with navy text (the one "move the gig forward" action),
  default buttons dark navy, danger = white with a coral outline; status pills are rounded with
  a dot. Only `tokens.ts`, `Card`, `Button`, `Badge`, `Chip` (+ two small tweaks) changed, so
  every screen picks it up without a layout change. New guard test `visual-system.test.tsx`
  (contrast of every text colour pair >= 4.5:1). Checks: app jest **407 passed** (40 suites),
  tsc + lint clean, Android export OK.
  **Next v2 steps, one per chat:** V2 floating navy tab dock (done, entry above),
  V3 coloured category icons (feed chips + ticket), V4 restyle screen headers / inputs /
  remaining bordered rows (Profile links, inbox rows). Then the screen redesign parts U2-U6.

- **UI redesign U1 (role-aware tabs, feed header, job ticket): code done 10 Dec 2026, NOT
  committed (guide 70); owner phone check pending.** Source: the design canvas "Gigssy UI/UX
  audit and redesign" (claude.ai artifact, page "Phone app"). Worker tabs: Jobs, Applications,
  Chat, Profile; client tabs: My gigs, Post a gig (opens `/jobs/new`), Chat, Profile. "Find work
  / Need help" switch at the top of both home tabs (`RoleSwitch`), alerts bell with unread dot
  (`AlertsButton`), distance moved into a location button + bottom sheet, "Starting soon near
  you · N open", ticket with big pay and a spots-left meter. Not drawn as in the design (no API
  for it): area name, search box. Checks: app jest **389 passed** (39 suites), tsc + lint clean,
  Android export OK. Backend and web unchanged.
  **Redesign plan, one part per chat:** U2 client home (needs-your-decision card, per-gig
  filled / to review / unlocked counts, Boost button), U3 job detail with sticky CTA + unlock
  sheet, U4 sign-in OTP-first + onboarding + post-gig steps, U5 applicants / rate /
  applications / chat / profile / inbox, U6 trust and safety screens (KYC, police check,
  report, privacy).
  **Owner phone check (U1):** as a worker, the bar shows 4 tabs; tap the distance button and
  pick 5 km; tap "Need help": the bar changes to My gigs / Post a gig / Chat / Profile and
  "Post a gig" opens the form with a back button; the bell opens the inbox.

- **F2.6 push to Android phones: code done 10 Dec 2026 (guide 69); real push waits for a
  Firebase project + an EAS build.** App: `expo-notifications` ~58.1.11, `src/lib/push.ts`
  (asks only on "Turn on phone notifications" in Notification settings, quiet re-register on
  each signed-in start, token rotation, tap opens the inbox, clear texts for blocked / Expo Go /
  no Firebase / iPhone later). Backend: `DELETE /v1/me/devices` (own token only, always 204),
  called before sign-out, so a shared phone stops getting the old account's alerts.
  `google-services.json` is optional in `app.config.ts` (local file or EAS file variable
  `GOOGLE_SERVICES_JSON`) and git-ignored. iPhone push needs a server APNs sender (not done).
- **Area label can't carry an address (guide 68.7, 10 Dec 2026):** the public `area_label` was
  free text checked only for length, so a poster could put the door number, street, PIN or a
  phone number there (BR-06 bypass). Server: `area_label_too_exact` + `AREA_TOO_EXACT` (422) on
  `POST /v1/jobs` (new gigs only; old rows untouched). App: same rules on the area field
  (`postJob.ts`), messages in en/kn/hi/te. Shared cases `contracts/area_label_cases.json`.
  Checks: backend **396 passed** (2 min, run alone), ruff + format + mypy clean, contract
  unchanged; app jest **380 passed** (39 suites), tsc + lint clean, Android export OK.
  No maps API key is needed today (owner asked; guide 68.5).
- **Admin console on React Router 7 (guide 68.6, 10 Dec 2026):** `react-router-dom` 6.30.6 ->
  `react-router` 7.18.7 (v7 ships everything from one package); 22 files switch the import, no
  other code change. npm audit no longer lists react-router (it had a high open-redirect/ReDoS
  advisory). Still listed: vite/vitest/esbuild/tinypool (dev and test tools only; their fix is
  vite 8 + vitest 5, a separate upgrade). Web vitest **117 passed**, tsc + lint clean, build OK;
  browser check of public pages, admin->login redirect and the catch-all (staff pages after
  sign-in covered by tests only).
- **Map links use https (guide 68.5, 10 Dec 2026):** iPhone "Open in Maps" used
  `http://maps.apple.com` in `LocationBlock.tsx` and `jobs/new.tsx`; both now call
  `src/lib/maps.ts` `mapsUrl`. Guard test `maps.test.ts` fails on any outside `http://` link.
  App jest **353 passed** (39 suites), tsc + lint clean, Android export OK.
- **Jest timer leak fixed (guide 68.4, 10 Dec 2026):** `invite`, `job-detail-screen`, `pano` tests
  hung after passing (real `QueryClient` without `gcTime: Infinity`); fixed + guard test
  `test-hygiene.test.ts`. App jest **350 passed**, no worker warning; tsc + lint clean.
- **Admin console encodes every id it puts in a URL (guide 68.3, 10 Dec 2026):** ten API calls
  and three in-console links used raw ids; web **117 passed**, tsc + lint clean.
- **Audit leftovers fixed 10 Dec 2026 (guide 68.1, 68.2):** admin user search and admin job
  search treat `%` and `_` literally (`shared/db.py` `like_contains` + `ESCAPE`); production
  refuses `CORS_ORIGINS=*` and any non-https origin (empty is allowed). **Test-run lesson:** two
  runs timed out at random (`statement timeout` on a plain INSERT/SELECT) while other heavy work
  ran on the PC; a count of 17 k rows took 3.9 s then 8 ms. Run the backend suite alone.
- **Checks after all of this (10 Dec 2026, 15:22):** backend **369 passed** (6 min, run alone),
  ruff + format + mypy + import-linter clean, contract up to date; app jest **349 passed** (37
  suites), tsc + lint clean, Android export OK; web **116 passed**, tsc + lint clean.
- **F5.6 Release: config + runbook done 10 Dec 2026 (guide 68); the release itself waits for the
  Expo, Google Play and Apple accounts.** `app/eas.json` submit profiles: `beta` (Play internal
  track + TestFlight) and `production` (Play production, staged rollout from 10%). OTA: one
  channel per build profile, `fingerprint` runtime, check on launch in the background
  (`app.config.ts`). **Bug found and fixed before it shipped:** a bare `eas update` takes the API
  URLs from `app/.env` (localhost) or the code default, not from `eas.json` (that `env` is for
  builds only) -> a release app would crash on launch or talk to the wrong API; and `APP_ENV`
  changes the fingerprint (production `def43253...` vs preview `b8783898...`), so a wrong one
  reaches nobody. New `app/scripts/ota-update.js` (`npm run update:preview|update:production`)
  pins the profile's env, refuses http/Supabase URLs and starts production OTAs at 10%. CI
  (`mobile.yml`) uses it; a tag `app-v*` now submits to testers (`beta`) only. Runbook with every
  command: `app/store/RELEASE_RUNBOOK.md`. Checks: app jest **331 passed** (36 suites, +15 in
  `release-config.test.ts`), tsc + lint clean, Android export OK. Backend and web unchanged.
- **F5.5 Referral codes: done 10 Dec 2026 (guide 67); awaiting owner checks 96-100.** Local test
  DB migrated to `0014` (Claude ran it at the owner's request). Audit after F5.5 (guide 67.2):
  console Orders "paid in this list" counted free credit unlocks as money -> fixed; the two schema
  guard tests now read the migrations folder / list tables by name, so a failure names what
  changed. Checks: backend **364 passed** (7 min), ruff + mypy clean; web 116 passed. Every user gets an 8-character code
  (Profile -> Invite friends: share it, see free unlocks, enter a friend's code once, within 7
  days of joining and before a first finished gig). When the new person finishes their first gig
  (either role), both get **one free contact unlock**. The Unlock screen shows "Use a free unlock
  (n)": a `gateway='credit'` order, `paid` at once, no payment/ledger rows, same `ContactUnlocked`
  event; a BR-12 cancel gives the credit back. Migration `0014_referral_credits` (tables
  `payments.referral_codes`, `referrals`, `unlock_credits`; gateway check allows `credit`),
  `GET/POST /v1/me/referral`, `POST /v1/unlocks/credit`, weekly revenue excludes credits. Checks:
  app jest 316 passed, tsc + lint clean, Android export OK; web 115 passed, tsc + lint clean;
  backend ruff + mypy clean, web lint clean; `0014` applied cleanly to an empty DB (the demo DB below).
  **Possible:** if an earlier `alembic upgrade head` ran with `DB_TARGET=supabase` in that
  window, Supabase may already be at `0014` (harmless; check with `alembic current`).
- **Audit of backend + app + console: 10 Dec 2026 (guide 66).** Fixed: (1) the F5.3 cohort query
  still hit the 3 s `statement_timeout` after the morning rewrite: Postgres JIT (planner expects
  ~1.4 M rows for 13 k real, so it compiles for ~4.5 s). `SET LOCAL jit = off` for the metrics
  reads only: client cohort 3.76 s -> 0.24 s; (2) `/docs`, `/redoc`, `/openapi.json` now only in
  local/test (`docs_urls()` in `main.py`; contract export unchanged); (3) `ruff format` on
  `composition.py`. New test `tests/test_docs_exposure.py`. Checks after the fixes: backend **360
  passed**, ruff + format + mypy + import-linter clean, contract re-exported unchanged. **Still open from the audit:** web
  `react-router-dom` 6.30.6 has a high npm advisory (open redirect / ReDoS; fixed by the v7 upgrade, 68.6), `CORS_ORIGINS=*` isn't refused by the
  production guard (fixed, guide 68.2), admin user search doesn't escape `%`/`_` (fixed, 68.1), a few console calls don't
  `encodeURIComponent` a route id (fixed, 68.3), one Jest test leaks a timer (fixed, 68.4), `http://maps.apple.com` links (fixed, 68.5).
  App npm audit: 24 moderate (test/build tools, `css-what` in react-native-svg); never run
  `npm audit fix --force` (it downgrades Expo to SDK 52). Checked OK: staff auth on every
  `/admin/v1` route, production config guard, JWT pinned + audience, OTP/login rate limits,
  parameterised SQL, no PII in logs, upload limits + path checks, webhook signature, SecureStore.
- **Admin console works on phones and narrow windows: 9 Dec 2026 (guide 66).** Under 900 px the
  sidebar becomes a top bar with a Menu button (closes after picking a page); wide tables scroll
  inside their card (`.card { overflow-x: auto }`, `.admin-main { min-width: 0 }`); public header
  wraps and fits 375 px. `Layout.tsx`, `global.css`, test `Layout.test.tsx`. Signed-in admin pages
  were **not** checked in a browser at phone width (needs a staff sign-in in the browser pane).
- **Backend B0-B4 done**; B5 code done (MSG91, GCS, FCM, Razorpay adapters, boosts,
  admin-managed prices, Terraform written). Real use waits for those outside accounts.
- **Frontend F0: phone sign-in works** (owner, 4 Dec 2026). Still open for sign-off:
  1. Everything up to F5.6, F2.6 push and audit 68.1-68.7 committed and pushed in `54324f4`
     (10 Dec 2026).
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
  Committed.
- **F2.1 Feed and F2.2 Job detail: code + tests done (4 Dec 2026, guides 37-38), both
  awaiting the owner's phone check.** F2.1: filters, cursor paging, honest states, poster
  photo (feed items carry `client_id`). F2.2: detail with poster photo and police badge,
  optional note, and a reason card with the fix for every refusal (new codes `OWN_JOB`,
  `ALREADY_APPLIED`, `JOB_NOT_OPEN`; contract unchanged). Owner asked for F2.2 in the same
  chat as F2.1 ("if F2.1 is done go to next").
- **F5.4 part 2 (every screen) + Telugu: done 10 Dec 2026 (guide 65).** Every remaining screen,
  component and wording helper now reads from `app/src/i18n` (auth, onboarding, gig detail/new/posted,
  applicants, applications, chats + thread, unlock, boost, KYC, police check, privacy, alert settings,
  inbox, blocked, rate, report, 360° photo, edit profile, header titles, password eye). Owner asked
  mid-step for **Telugu**: new `te.ts`, fourth choice తెలుగు on the Language card (1.3x line height).
  Helpers in `src/lib/*.ts` return keys or call `translate()` at call time, so a language switch
  shows on the next render. The KYC consent shown is translated; the recorded consent version still
  refers to the English `KYC_CONSENT_TEXT` (kept as the legal reference). Also fixed: the F5.3
  weekly/cohort metrics SQL hit the 3 s `statement_timeout` on a busy local DB (one LEFT JOIN per
  metric over every week); rewritten as one grouped pass per table (52 weeks: 0.23-0.71 s).
  Checks: app jest 308 passed (34 suites; i18n test now 11, incl. Telugu), tsc + lint clean,
  Android export OK; backend 358 passed, ruff + mypy clean. **The kn/hi/te text is a developer
  draft: native speakers must review it before release.** Sample names (e.g. the signup
  placeholder) stay as they are.
- **F5.4 Kannada + Hindi, part 1 (setup + main screens): done 10 Dec 2026 (guide 64).**
  `app/src/i18n/`: `en.ts` (source of truth), `kn.ts`, `hi.ts` (typed `Strings`: tsc fails on a
  missing key), `index.tsx` (`LanguageProvider`, `useT()`, `translate()` for code outside React,
  saved in SecureStore `gigssy.language`, default English). No new package. Profile tab (and the
  signed-out profile) has a **Language** card: English / ಕನ್ನಡ / हिन्दी, each in its own script,
  read out as "ಕನ್ನಡ, Kannada". Translated: tab bar, Profile, Feed, loading/error/offline views,
  and all 46 server error messages (`friendlyMessage`). `Text` gives Kannada 1.3x and Hindi 1.25x
  line height so vowel signs aren't clipped. KYC badge now says "ID check in review" etc. instead
  of the raw `in_review`. Gig titles, chats and names stay as people wrote them.
  Tests: `__tests__/i18n.test.tsx` (10: every key in every language, same `{placeholders}`, really
  in the script, switching + remembering, saved value on start, unknown value ignored, Hindi feed,
  taller Kannada lines). App 307 passed, tsc + lint clean, Android export OK.
  The rest was finished in part 2 (entry above).
- **F5.3 Daily ops view + cohort export: done 9 Dec 2026 (guide 63).**
  KPI page gets a **Money** group: refunds waiting (+ oldest), refunds failed, and "paid, not
  unlocked > 10 min" (stuck unlocks), each linking to its queue. New admin-only
  `GET /admin/v1/metrics/weekly?weeks=4..52` (`admin/infra/metrics.py`): per IST week (Mon-Sun)
  new workers/clients, gigs, applications, hires, unlocks, unlock-to-hire, median response
  (apply -> accept/decline), no-show rate (counted ÷ completed + no-show, by gig end), revenue;
  plus freelancer and client signup cohorts (weeks 1-4 active %, null until the week is over).
  Console `/admin/metrics` (Weekly metrics): tables, "N of 8 full weeks" badge (seed goal),
  definitions, and Weekly / Cohorts CSV downloads (oldest first, rupees, formula-safe, UTF-8
  BOM). Counts only, no personal data. Path is `/metrics`, not `/reports` (Safety owns that).
  Tests: backend `test_admin_metrics.py` (3: planted data, exact weekly deltas; cohort; 403/422 +
  money KPIs); web `metrics/logic.test.ts` (7) + `metrics/MetricsPage.test.tsx` (6) + a Money
  KPI UI test. Web 115 passed, tsc + lint clean.
  Debugged: the test's backdated job broke the DB rule "a gig ends after it starts"
  (moved both dates); `safety.strikes.id` has no DB default (the test gives one).
- **F5.2 Admin prices page: done 9 Dec 2026 (guide 62).** Console `/admin/prices`: tabs for
  contact unlock, URGENT boost and wider reach; every category (from `/v1/meta`) with its price
  now, since when, and any scheduled change ("Not priced" when none). Admins change one category
  or all, now or on a date (up to 90 days), with a reason for the audit log; the form shows the
  exact sentence of what will happen before saving and mirrors the server limits (₹1-₹1,000).
  A category with a scheduled change must have it cancelled first (with a reason). Support
  staff can read, not change. `GET /admin/v1/prices` now has a typed response in the contract.
  Tests: web `prices/logic.test.ts` (9) + `prices/PricesPage.test.tsx` (6 UI); web 101 passed,
  tsc + lint clean; backend price + contract + boost tests pass.
- **F5.1 Boost / URGENT in the app: code done 9 Dec 2026 (guide 61); paying waits for Razorpay.**
  New `GET /v1/jobs/{job_id}/boost-options` (job owner only, 404 for others): each tier's price,
  whether it can be bought now and why not (`active`, `pending`, `not_open`, `starts_too_late`,
  `too_short`, `no_price`), when a running boost ends, and an unpaid order to resume. App: the
  owner's gig page has a "Need people faster?" card with "Urgent until 18:30"-style badges; the new
  screen `boost/[jobId]` shows both tiers and buys with one idempotency key per tier (a retry is
  the same order), polls `GET /v1/boosts/{id}`, and shows on / pending / honest errors. Checkout
  still refuses until Razorpay + the EAS build exist, so nothing is ever charged by mistake.
  Tests: backend `test_boost_options_tell_the_client_what_can_be_bought_now`; app `boost.test.tsx`
  (12: helpers + screen). App 297 passed, tsc + lint clean, Android export OK.
- **F4.8 Store prep: the code part done 9 Dec 2026 (guide 60); the build part waits for your Expo account.**
  Permissions cut to what the app uses (no microphone, background location, Face ID or motion);
  each permission text names every real use; iOS privacy manifest (no tracking + required-reason
  APIs) and `ITSAppUsesNonExemptEncryption: false`. Icons/splash measured: OK for both stores.
  `app/store/STORE_LISTING.md`: store text, Play Data safety and Apple privacy answers taken from
  the code, content rating, screenshot sizes + shot list, and the blockers (B1-B6). New test
  `store-config.test.ts` (8 checks). App: 285 passed, tsc + lint clean, Android export OK.
  **Not done (needs you):** `eas init` + development build, the privacy policy URL, the account
  deletion web page (Play rule), screenshots from a preview build.
- **F4.7 Admin no-shows, deletions, KPIs: code + tests done 9 Dec 2026 (guide 59), awaiting the owner's check.**
  No-shows page: counted / voided lists, an admin voids a disputed no-show with a note (audited);
  it stops counting and ends the apply ban if fewer than 2 remain; the worker gets an inbox item.
  Deletions page: DPDP tracker with undo-window countdown, modules not done, Stuck tab and the
  Dead letters fix. KPI page: grouped (marketplace, trust, safety, privacy), each number opens
  its queue, amber/red edge when it misses its target, "none waiting" for an empty queue.
  Migration `0013_no_show_disputes`. Schema check: `/readyz` is 503 with the fix when the DB is
  behind the code, the API prints the schema state at startup, and pytest stops with
  "run alembic upgrade head" instead of 3 confusing failures (what happened on 9 Dec).
  Tests: backend unit + API integration on the local DB; web unit (logic) + UI tests that render
  each page with only the network faked (`@testing-library/react` + `jsdom`, dev only).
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
- **Databases (9 Dec 2026):** local Docker at `0013_no_show_disputes` (head). Supabase: the
  owner reported `0013` on 9 Dec; check with `alembic current` in a Supabase window.
  Lesson: a window with `$env:DATABASE_URL` set sends Alembic to that database even when
  `DB_TARGET=local`; use a fresh window for local work.

## Commits

- `54324f4` (10 Dec 2026, pushed to `origin/feature/marketplace`): F4.7-F5.6, F2.6 push, audit
  fixes 68.1-68.7 (search escaping, CORS guard, encoded console ids, Jest timer leak, https map
  links, React Router 7, area-label guard), migrations `0013` + `0014`. Tests at commit time:
  backend **396**, app **380**, web **117** passed. `Claude outputs/` (personal PDFs,
  screenshots) is git-ignored. Claude ran this commit and push at the owner's request.
- `f880f8e` (9 Dec 2026): F3-F4.6.
- 10 Dec 2026: `feature/marketplace` merged into `master` (owner's choice: `master` is the one main
  line; `main` was fast-forwarded to the same commit so the two can't drift). Merged locally in a
  separate worktree and pushed (no `gh` CLI on this PC), so the working folder kept another
  session's uncommitted app tab redesign untouched; that work is NOT in the merge.
- CI fixed in the same commit: backend and web ran on pushes to `main`, mobile on `master`; all
  three now run on `master` (and on `contracts/**` changes). The deploy jobs are skipped, not
  failed, until the accounts exist: backend `build-and-deploy` needs repository variables
  `GCP_PROJECT`, `WIF_PROVIDER`, `DEPLOY_SA`; mobile `ship` needs secret `EXPO_TOKEN` + variable
  `EXPO_READY=true`. Backend CI upgrades pip first (pip-audit flags pip < 26.2; local venv pip
  24.2 too: `python -m pip install --upgrade pip`). Local CI dry run: backend 396 passed, 92%
  coverage (gate 80%), import-linter + strict mypy clean; app/web generated types match.

## Next steps (owner runs these by hand, in order)

0. Design check on the phone: stop Expo (Ctrl+C), then
   `cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\app; npx expo start -c`, and look at every page.
1. Start Docker Desktop, then `docker compose up -d db` (in `D:\Gigssy_Architecture_Bundle\gigssy_bundle`).
   With `backend/.env` pointing at the local DB (port 5434, never Supabase) and nothing in
   `$env:DATABASE_URL`, run `alembic upgrade head` (applies `0016_worker_plan`,
   `0017_email_codes` and `0018_profile_address`), then the backend tests (command in `CLAUDE.md`). Expect 0 failed, 0 skipped.
2. Commit the worker plan + email codes on `feature/marketplace`. Supabase: `alembic upgrade
   head` for `0017` and `0018` too (it already has `0016`).
3. MSG91 Email set-up (see the email codes entry), restart the API, then phone check: sign up
   with an email code, sign in with an email code, forgot password by email; My plan screen;
   console "Worker plan" page and staff sign-in by email code.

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
F4.8 Store prep (owner, needs an Expo account; see `app/store/STORE_LISTING.md` section 1):
80. In `D:\Gigssy_Architecture_Bundle\gigssy_bundle\app`: `npx eas-cli login`, then `npx eas-cli init`;
    paste the project id into `EAS_PROJECT_ID_FROM_INIT` in `app.config.ts` (tell Claude, it adds a test).
81. `npx eas-cli build --profile development --platform android`; install the APK: the icon on your home
    screen and the splash look right; the first feed visit asks only for location "while using".
82. Decide B2 (privacy policy URL), B3 (account deletion web page) and the 18+ rule.
F5.5 Referral codes (two phones, API + worker running; local DB at `0014`):
96. A: Profile -> Invite friends shows an 8-character code; Share opens the share sheet with it.
97. B (new account, joined today, no finished gig): Invite friends -> enter A's code in lower case
    with a space: accepted, the card turns into "You joined with code ...". Entering again is gone.
98. B finishes a first gig (as worker or client). A minute later both A and B show 1 free unlock.
99. A (as a worker, accepted on a gig): Unlock screen -> "Use a free unlock (1)": contact shows at
    once, no payment. Console Orders shows the order with gateway `credit`; no ledger lines.
100. The client cancels that gig: A's free unlock comes back (Invite friends shows 1 again).
F5.6 Release (follow `app/store/RELEASE_RUNBOOK.md`; nothing here works before `eas init`):
101. In `D:\Gigssy_Architecture_Bundle\gigssy_bundle\app`: `npm run update:production -- --message "test" --dry-run`
    prints channel production, 10%, `https://api.gigssy.com` (no Expo account needed for the dry run).
102. After S1-S2 of the runbook: push a small text change to `master`; the CI `ship` job publishes an
    OTA to `preview`; a preview build shows it after two cold starts.
103. After S3-S8: first release by runbook part 3 (tag -> internal/TestFlight -> 10% -> 100%).
F2.6 push + audit fixes:
104. Admin console -> Users: search `__` (two underscores): only names that really contain `__`,
    not everyone. Jobs page: search `%`: no results unless a title has a real `%`.
105. After the Firebase steps in guide 69: dev build, Profile -> Notification settings -> "Turn on
    phone notifications" -> allow; post a gig nearby from a second account: the phone shows a
    banner; tapping it opens the inbox. Sign out: the next alert doesn't reach this phone.
106. In Expo Go the same card says push doesn't work in Expo Go (expected).
F5.4 Language (on the phone):
90. Profile → Language → ಕನ್ನಡ: tab names, Profile and the Jobs feed switch at once; close and
    reopen the app: still Kannada. Same for हिन्दी, then back to English.
91. In Kannada and Hindi no letters are cut at the top or bottom (vowel signs), and long words
    wrap instead of running off the screen. Turn on airplane mode: the offline strip is translated.
92. Ask a Kannada speaker and a Hindi speaker to read `app/src/i18n/kn.ts` and `hi.ts` and mark
    anything unnatural (the text is a draft).
F5.4 part 2 (on the phone):
93. In ಕನ್ನಡ walk sign in, post a gig, apply, chat, unlock, KYC, privacy and report: no English left
    except names, gig text and the PAN/Aadhaar labels; header titles switch too.
94. Profile → Language → తెలుగు: tabs, Profile and feed switch; reopen the app: still Telugu; no
    clipped vowel signs. Ask a Telugu speaker to review `app/src/i18n/te.ts`.
95. Admin console → Weekly metrics with Weeks = 52 loads without a timeout error.
F5.3 Ops + metrics (console as an admin; API running):
87. KPIs & Ops shows a Money group; numbers match Refunds and Orders; a failed refund card is red.
88. Weekly metrics: weeks newest first, this week says "so far"; change Weeks to 26. Download
    Weekly CSV and Cohorts CSV and open them in Excel/Sheets: ₹ amounts and dates look right.
89. As a reviewer (not admin): Weekly metrics says only admins can see it.
F5.2 Prices (console as an admin; API running):
85. Prices → Contact unlock lists every category with today's price. Change one to ₹39 "Now" with
    a reason: the row shows ₹39; the app's unlock screen for that category shows ₹39.
86. Schedule a change for next week: the row shows it in amber and "Change…" is disabled; cancel
    it with a reason and the row goes back. As a support (non-admin) user there are no buttons.
F5.1 Boost (API + worker running, an open gig of yours starting within 24 h):
83. Your gig page shows "Need people faster?"; "Boost this gig" lists URGENT ₹49 and Wider reach ₹29
    (or the admin's prices). For a gig 3 days away, URGENT says it's only for gigs within 24 hours.
84. Tap a boost: the message says online payment isn't switched on and nothing was charged.
    (Paying for real waits for Razorpay keys + the EAS build, like F3.7 Part B.)
F4.7 Admin (console as an admin; API and worker running):
76. KPIs: each card opens its queue; with nobody waiting the "oldest" cards say "none waiting".
77. Mark a worker as no-show twice (F4.1 flow): No-shows lists them with "2 in 30 days · can't apply".
78. Void one with a note: the message says the ban ended; the worker's phone gets "A no-show was removed"
    and can apply again; the Voided tab shows your note.
79. Request deletion on a throwaway account: Deletions shows the undo-window countdown; undo it in the
    app and it moves to "Undone".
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
**Next step: every build step up to F5.6 is done in code, F2.6 push included.** What is left needs your accounts: F4.8 checks 80-82 (`eas init` + dev build), the Firebase setup for push (guide 69), then F4.9 closed beta and the first release by `app/store/RELEASE_RUNBOOK.md`. All audit leftovers from guide 66 are fixed (68.1-68.6); optional: web dev tools to vite 8 + vitest 5. Owner still to run: F3.7 Part A (chat), F4.1 checks 49-53,
F4.2 checks 54-57, F4.3 checks 58-61, F4.4 checks 62-65, F4.5 checks 66-70, F4.6 checks 71-75, F4.7 checks 76-79, F4.8 checks 80-82, F5.1 checks 83-84, F5.2 checks 85-86, F5.3 checks 87-89 and F5.4 checks 90-95 and F5.5 checks 96-100 and F5.6 checks 101-103 and checks 104-106; F3.7 Part B waits for Razorpay test keys. Native review of kn/hi/te before release. Start a new chat with:
`Read CLAUDE.md, docs/DEVELOPMENT_STATUS.md and docs/BUILD_PHASES.md. Do step F4.9 only (closed beta).` (after `eas init` and the store accounts). All guide 66 audit leftovers are fixed; optional code-only work: web dev tools to vite 8 + vitest 5.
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

- 18 Dec 2026: payment reconciliation takes the 100 oldest unpaid orders each run; 100+ orders that are still unpaid but under 24 h old block every newer one (found when `test_unlocks.py` reconciliation test failed with 115 leftover test orders). **Fixed 22 Dec 2026** (S9 entry).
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
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\admin; npm run dev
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

- **15 Dec 2026: red error in Expo Go on Android after sign-in** (`addPushTokenListener ... removed
  from Expo Go`). `push.ts` detected Expo Go with `Constants.executionEnvironment`, which let it
  through on SDK 58; it now uses `isRunningInExpoGo()` from `expo`, the check expo-notifications
  itself uses. Test `app/__tests__/push-expo-go.test.tsx` (fails with the old check). since committed;
  owner still to reload on the phone.
- **15 Dec 2026: `alembic` WinError 1225 and API 500 `connection timeout` on port 5434:** Docker
  Desktop was off while the window used the local DB. Start Docker, or for manual testing set
  `$env:DB_TARGET = "supabase"` in that window (no Docker needed).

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
- While `OTP_CHANNEL=email` the mobile number is not verified. `LOGIN_LOCKED` reveals that an account exists. Both accepted for now (guide 32.6).
- Supabase database password was once exposed in chat: rotate it.

## Architecture decisions log

- 22 Dec 2026: Railway staging deploys **`master` only** (owner). Work stays on `feature/marketplace`; merging into `master` and pushing is the deploy. Only `backend/**` changes rebuild.
See "Key decisions" in `docs/ARCHITECTURE.md`. Add new ones there with the date.
