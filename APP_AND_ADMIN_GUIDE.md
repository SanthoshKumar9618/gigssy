# Gigssy: every section of the app and the admin console

What each section is for, how to use it, where its data comes from and how its numbers are worked
out. Written from the code on 31 Dec 2026. How it is *built*, step by step, is in
`DEVELOPER_GUIDE.md`.

Contents: [1. How everything works together](#1-how-everything-works-together) ·
[2. The app](#2-the-app) · [3. The admin console](#3-the-admin-console) ·
[4. How the numbers are worked out](#4-how-the-numbers-are-worked-out) ·
[5. Rules and limits](#5-rules-and-limits) · [6. One gig from start to end](#6-one-gig-from-start-to-end) ·
[7. Many people at once](#7-many-people-at-once-measured) · [8. See it with demo data](#8-see-it-with-demo-data)

---

## 1. How everything works together

| Part | What it does |
|---|---|
| **App** (`app/`) | Workers find gigs, clients post them. One account can do both. |
| **Admin console** (`admin/`) | Staff check IDs, answer problems, handle money and settings. |
| **Website** (`website/`) | Public pages, help and account deletion. |
| **API** (`backend/`) | The only part that talks to the database. Every rule is checked here, never only on a screen. |
| **Worker** (`python -m gigssy.workers`) | Everything that happens later: alerts, reminders, refunds, clean-up. |
| **Database** (Postgres) | One area per topic: `identity`, `jobs`, `payments`, `chat`, `safety` and so on. |

**When you open a screen:** the screen asks the API → the API checks who you are (a token valid for 15
minutes) and whether you may see it → it reads the database → it sends back only the fields that
screen needs. The app keeps the answer for a while, so going back is instant and a weak connection
still shows the last data, with a note that it is old.

**When you press a button:** the API checks the rule again, saves the change **and** a short event ("gig
accepted") together. The worker picks the event up and does the rest: inbox message, push, counting.
If one of these steps fails, it is tried again; after every try it lands in **Dead letters**.

**Three kinds of staff access**

| Role | May |
|---|---|
| Reviewer | Decide ID checks, read reports and cases, write staff notes |
| Admin | Everything, but some things need **two different admins** (refunds, phone and email changes, announcements) |
| Nobody | Decide anything about their own account |

Every staff action is written to the audit log and can't be changed afterwards.

---

## 2. The app

At the top of the home page a switch changes between **Find work** and **Need help**. The tabs change with it.

### 2.1 For workers ("Find work")

| Section | What and why | How to use it | Where the data comes from |
|---|---|---|---|
| **Nearby** | Open gigs around you | Search, filter by type, day and pay, or open the map. Tap a gig for details | Gigs that are open, not over, not hidden by staff and not from somebody you blocked, inside your distance. Order: urgent boost, then today, then the rest; nearest first inside each group |
| **Gig page** | Everything before you decide | **Apply** with a short note, **save**, **share** or report | The area is shown, never the exact address. The address opens after you are accepted and open the contact |
| **Applied** | Your applications and where each stands | Tap one to see the next step | Your applications: waiting, accepted, contact open, done, declined, withdrawn |
| **Open contact** | Address, phone and chat for a gig you got | Tap "Open contact", free once you are accepted | The API writes down who opened which contact |
| **Day of the gig** | Where to go and what is next | Route, then **I've arrived** (from 2 hours before the start) | The gig plus the route from the map service |
| **Saved gigs** | Gigs to think about | The heart on a gig | A closed gig stays one day, so you see what happened to it. A reminder comes before it starts |
| **My plan** | The plan that lets you apply | Pick 1 month, 6 months or 1 year; auto-pay is optional | Free days first, then paid days. New days are added behind the ones you still have |
| **When can you work** | Free today, your usual week, a break from alerts | Tick and save | Clients see "Free today"; alerts follow your week |
| **Your performance** | Earnings, goal, weeks in a row, badges | Set a monthly goal | Counted from your finished gigs each time you open it. Only you see it |

### 2.2 For clients ("Need help")

| Section | What and why | How to use it | Where the data comes from |
|---|---|---|---|
| **Post** | A new gig in three steps: what, when and where, check | Leave half way and it is kept in **Drafts** | Type, times, pay and place are checked by the API. The address is stored encrypted |
| **My gigs** | What needs a decision first, then the rest | Tap a gig | Your gigs with the number of applicants |
| **Applicants** | Who applied | **Accept** or **Decline**; compare up to three side by side | Rating, gigs done, ID badge and note of each person |
| **Workers near you** | Is anybody around? | Look at the map before posting | Only counts per area, never a person's position; areas with fewer than 3 people are left out |
| **Boost** | More people see the gig | "Urgent" (start within 24 hours) or "wider area" (24 hours) | Price from the Prices page of the console. It starts only after the payment company confirms |
| **People you liked** | Invite workers you gave 5 stars | Pick up to 20; they get 30 minutes before everybody else | Your own 5-star ratings |
| **Mark as done** | Ends the gig | "Mark as done"; say who did not come | If you forget, the worker ends it 24 hours after its end time |

### 2.3 For everyone

| Section | What and why | Good to know |
|---|---|---|
| **Chat** | Talk about one gig | Opens when a client accepts. Phone numbers are masked until the contact is open. Saved first, then delivered, so nothing is lost when a phone is offline |
| **Online / Last seen** | Green "Online", red "Last seen" | Online = the app is open and gave a sign in the last minute. Settings → "Show when I'm online" turns it off for other people; admins still see it |
| **Alerts** | Everything that happened, newest first | Read alerts are removed after 90 days. Messages from Gigssy staff and announcements arrive here too |
| **Profile** | Photo, name, text, skills | The photo, name and text are what makes people choose you. Staff can remove one only if it breaks the rules |
| **Share** | A gig, or your own profile | Opens the phone's own share window: WhatsApp, mail and others. Never contains an address or a phone number. Other people's profiles can't be shared |
| **ID verification** | Needed to apply or post | ID and selfie; a reviewer looks, target under 2 hours |
| **Money** | Pay per month, and what you paid Gigssy | Clients pay workers directly, so "received" is what the worker ticked |
| **Rate your gig** | Stars and a comment | Up to 72 hours after the gig |
| **Help** | Answers, your cases, "Ask Gigssy" | A case can be about a gig, a payment, the ID check, the account or the app |
| **Invite friends** | Your code | When the new person's ID is approved, both get free plan days |
| **Report or block** | For somebody who behaves badly | Blocking hides both from each other. A report goes to staff |
| **Settings** | Language (English, Hindi, Kannada, Telugu), alerts, phone, email, password | A new phone or email needs a code sent to the new one |
| **Privacy** | Download or delete your data | Deletion can be undone for 7 days |

---

## 3. The admin console

The round **share** button at the top of each page (WhatsApp, email, copy) sends the page's name and link.
A gig's and a person's page also share a short line about them. Phone numbers, emails and ID details are never in it,
and the link opens only for staff who sign in.

### 3.1 Every day

| Page | What and why | How to use it |
|---|---|---|
| **Overview** | "What needs me now?" | On top, the numbers of today. "Needs attention" has every queue with something waiting, late ones first; "All clear" has the empty ones. Admins also see charts of the last 12 weeks. Numbers refresh each minute |
| **To decide** | All waiting items of all queues in one list, longest wait first | **I'm on it** tells colleagues that you have it. **Open** goes to the page where you decide. What you asked for yourself says "Another admin decides" |
| **Weekly metrics** | Health of the marketplace per week | Pick the range, look at charts or a table, download CSV |
| **Growth** | Who joins, comes back and what is in demand, per month | Read only |
| **Excel reports** | Records as an Excel file | Phone numbers and emails are in full, so be careful with the file. Each download is in the audit log |

### 3.2 Trust and safety

| Page | What and why | How to use it |
|---|---|---|
| **KYC review** | Is the ID real, and the same person? | Open the oldest. Photos show for 60 seconds. Approve, or reject with a reason; the person is told |
| **Reports** | People reported by others | Dismiss, warn or suspend. Three different reporters in 24 hours hide an account until you decide |
| **Disputes** | Cases about a gig, a payment or the account | Take it, ask a question, decide with a message. "The client didn't come" can be counted here |
| **No-shows** | Who did not come | Void one that is wrong: it stops counting and a pause it caused ends |
| **Feedback** | Ratings the word filter marked | Hide only what breaks the rules. Words are never edited |
| **Fraud signals** | Patterns worth a look | Read, then act on the person's page, or dismiss. A signal blocks nobody |

### 3.3 Marketplace

| Page | What and why | How to use it |
|---|---|---|
| **Users** | Everybody, with Online / Offline | Find by full phone number, full email or part of the name |
| **A person's page** | All about one person | Applications, gigs, plan, restrictions. **Staff notes** (they never see them). **Messages** (land in their inbox). Suspend or reinstate. Remove a photo, name or text that breaks the rules. Keep evidence from being erased. Help with a lost phone or email |
| **Phone and email** | Changes a second admin has to approve | Compare, then approve or reject with a note |
| **Announcements** | An outage, a new city, a new rule | Pick city and role, see how many people get it, write, look at the preview. **Another admin approves**; at most 2 a day. It can be stopped while it is being sent |
| **Jobs** | Every gig | Search and filter by status |
| **A gig's page** | One gig with people and history | Cancel it, **hide** it while you check it, or put it back when it was marked as done by mistake (within 48 hours, and only if nobody rated) |
| **Categories** | Types of gigs | Add, rename or switch off. Running gigs continue |

### 3.4 Money

| Page | What and why | How to use it |
|---|---|---|
| **Orders** | Every checkout | **Ask the bank now** when somebody paid and still waits. **Receipt** opens a paid order as a page to print or save as PDF. **Refund** asks for money back |
| **Refunds** | Refunds waiting for a second admin, and what happened to them | Approve or reject. The worker sends the money back, up to 5 tries |
| **Prices** | Boost prices | Change now or on a date up to 90 days ahead. Old orders keep their price |
| **Boosts** | Boosts sold and what they brought | Alerts and applications while the boost ran |
| **Plans and GST** | Worker plans, free days, tax | A change counts for new payments only |

### 3.5 System

| Page | What and why |
|---|---|
| **Deletions (DPDP)** | Accounts being erased: 7 days to undo, then part by part. "Stuck" needs a developer |
| **Staff and roles** | Who can open the console, and who has set up the sign-in code. An admin adds and removes reviewers here; the admin role itself is only given on the server |
| **Audit log** | Who did what and when, also every look at personal data |
| **Webhook log** | Calls from the payment company, with or without a correct signature |
| **Dead letters** | Background steps that failed after every try. Fix the cause, then **Retry** |
| **System health** | Database, worker and outside services, live or test |
| **Settings** | The rules now in force, read only |

---

## 4. How the numbers are worked out

Nothing here is typed in or stored ready-made: each number is counted from the records when the page opens.
"Today" starts at midnight in India, weeks on Monday.

| Number | How |
|---|---|
| Open jobs | Gigs with status "open" now |
| Applications / unlocks today | Applications made, and contacts opened, since midnight |
| Paid for plans today | Sum of paid plan orders since midnight, GST included |
| Unlock → completed | Of the contacts opened in the last 30 days: finished gigs ÷ all × 100 |
| Oldest wait | Now minus the start of the longest waiting item. ID checks turn amber after 1 hour, red after 2; reports and cases after 4 hours and 1 day |
| Paid, not unlocked | An unlock order paid more than 10 minutes ago without an open contact. Target 0 |
| Weekly hires | Applications a client accepted in that week |
| Median response | The middle time from applying to the client's yes or no. Withdrawn ones don't count |
| No-show rate | Counted no-shows ÷ (finished + no-shows), for gigs that ended that week |
| Came back (cohorts) | Of the people who joined in a week or month, the % who applied or posted later. Empty until that time is over |
| Fraud: fee bypass | 2 or more different reporters in 30 days: high |
| Fraud: no-show after unlock | 2 or more in 30 days: medium |
| Fraud: cancels after unlock | 3 or more in 30 days: low |
| Rating | Average of the stars received |
| Gigs done | Finished gigs, counted again after each change |
| Earnings | Pay agreed on finished gigs. By the hour: rate × hours |
| Weeks in a row | Weeks with at least one finished gig, without a gap |
| Distance | Measured to a point rounded to about 500 m, so nobody can work out an address |
| Plan end | The later of now and the current end, plus the bought days |
| Order total | The price at checkout. A later price change never touches it |

---

## 5. Rules and limits

| Rule | Number |
|---|---|
| Two no-shows of a worker in 30 days | 7 days without applying |
| Three in 30 days, worker or client | A person looks at it (reports queue) |
| Different reporters in 24 hours that hide an account | 3 |
| Reports one person can send a day | 10 |
| Cases a day / messages per case and day | 5 / 30 |
| Time to rate | 72 hours |
| Undo a deletion | 7 days |
| Keep evidence | up to 180 days, can be renewed |
| Wrong passwords | 5, then 15 minutes' wait |
| Sign-in code valid | 5 minutes, 3 codes in 10 minutes per phone |
| Staff code asked again | after 12 hours |
| Announcements | 2 a day, two admins |
| Alerts distance | up to 25 km |

---

## 6. One gig from start to end

1. **Priya posts** "Help desk, Saturday". The API checks it and saves the gig and an event.
2. **The worker** finds people within their alert distance who have the skill, and sends alerts, but not in their quiet hours.
3. **Ravi applies.** The API checks: ID approved, plan active, not paused, not blocked, gig still open. Priya gets an alert.
4. **Priya accepts.** One place is taken; when all are, the gig is "filled" and leaves the list. The chat opens.
5. **Ravi opens the contact** and sees the address and phone number.
6. **On the day** he taps "I've arrived"; Priya sees it.
7. **Priya marks it as done.** Both can rate for 72 hours. Ravi's finished gigs, earnings and rating follow.
8. **If something goes wrong**, either opens a case from the gig. Staff see both sides, the history and the messages, and answer both.

---

## 7. Many people at once (measured)

31 Dec 2026, on the development PC: **one** API process, a test database with 100,000 people and 20,000 chats.
The test program ran on the same PC, so a server does better.

| Test | Result |
|---|---|
| 500 people in 250 chats, a message about every 20 seconds, and 100 others browsing | 757 of 757 messages delivered live; half in under 56 ms, 95% in under 195 ms; no errors |
| The same people: gig list | half in under 64 ms, 95% in under 427 ms |
| 200 people typing non-stop (a message every 4 seconds) and 50 browsing | no errors; 95% of messages in under 0.45 s |
| 500 people typing non-stop and 150 browsing | **too much for one process:** messages took 8 to 18 seconds and some requests got no answer |
| "To decide" list / all Overview numbers | 12 ms / 18 ms |
| Announcement to 105,803 people (inbox only) | 5.5 seconds of work, sent 5,000 a minute |

**What that means.** One process carries about 40 messages a second next to normal browsing. A live server runs two
processes and more can be added without a code change: every process hears every message through the database.
**Known limit:** the gig list gets slower with very many *open* gigs in one area (0.2 seconds with about 14,000
within 10 km). With 1,000 it is no problem.

**What protects the system:** a limit on requests per person; long lists come in pages; a database question may take
3 seconds at most; slow work goes to the worker. **Security:** an automatic test calls every endpoint without a
token and every staff endpoint as a normal user; all must refuse. A new endpoint is included by itself.

---

## 8. See it with demo data

The demo has 41 invented people (3 of them staff), 21 open and 23 finished gigs, chats, payments, reports, cases, and one example
of each staff tool. It lives only in the local Docker database `gigssy_demo`. The live database is never touched.

First bring its tables up to date (`--reset` only empties and refills, it does not do this):

```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\backend; .venv\Scripts\python -c "from gigssy.run_demo import use_demo_settings as u; u(); from alembic.config import main; main(argv=['upgrade','head'])"
```

Fill it (this replaces the demo data that is in there):

```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\backend; .venv\Scripts\python -m gigssy.seed_demo --reset
```

Start the API, the worker and the console, each in its own window:

```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\backend; .venv\Scripts\python -m gigssy.run_demo
```
```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\backend; .venv\Scripts\python -m gigssy.run_demo worker
```
```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\admin; npm run dev
```

Six people with a green "Online" dot, until Ctrl+C:

```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\backend; .venv\Scripts\python -m gigssy.seed_demo --online
```

Emails and the password are in `backend/.env.demo`. In the demo, staff sign in without the phone code.

| Sign in as | To see |
|---|---|
| Meera Nair, Karthik Rao (admins) | Two admins: one asks, the other approves |
| Anjali Desai (reviewer) | What a reviewer can and can't do |
| Priya Sharma (app) | A client with running gigs and chats |
| Ravi Kumar (app) | A worker with a gig today, earnings and a goal |
