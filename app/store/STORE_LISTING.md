# Gigssy: store listing and privacy answers (F4.8, 9 Dec 2026)

What to type into Google Play Console and App Store Connect. Every answer comes from the
code as it is today (backend modules, `app.json`). If the code changes what it collects,
change this file in the same commit. `__tests__/store-config.test.ts` checks the parts that
live in config (icons, permissions, privacy manifest).

**Not legal advice.** The privacy policy text itself must come from the owner / a lawyer.

How builds and OTA updates reach people (submit profiles, staged rollout, one-time store
setup): `RELEASE_RUNBOOK.md` (F5.6).

## 1. Blockers before any store upload

| # | What | Who | Why |
|---|---|---|---|
| B1 | `eas login`, then `eas init` in `app/` and paste the project id into `EAS_PROJECT_ID_FROM_INIT` in `app.config.ts` | Owner (Expo account) | Without it there are no EAS builds and no OTA updates |
| B2 | A public **privacy policy URL** | Owner + lawyer | Both stores refuse an app that handles personal data without one. `gigssy.com/safety` is a short summary, not a policy |
| B3 | A public **account deletion URL** (web page where someone can ask to delete their account without the app) | Owner decides, then a later step builds it | Google Play requires it for apps with accounts. In the app it already exists (Profile > Privacy > Delete account, 7-day undo) |
| B4 | Google Play developer account (one-time fee) and Apple Developer Program (yearly) | Owner | F4.9 |
| B5 | Real Cashfree, MSG91 and FCM keys | Owner | Review needs a working login (OTP) and payment |
| B6 | A **review test account** (phone + fixed OTP or password) | Owner | Reviewers must be able to sign in. Give it in "App access" (Play) / "Sign-in information" (Apple) |

## 2. Store text (draft, edit freely)

- **Name:** Gigssy
- **Short description (Play, 80 chars):** Same-day local gigs in Bengaluru. Post work or find it near you.
- **Subtitle (Apple, 30 chars):** Same-day local gigs
- **Category:** Business (Play) / Business (Apple). Alternative: Lifestyle.
- **Full description:**

  Need help today? Post a gig: moving boxes, a driver for the evening, help at an event.
  Workers near you apply, you pick who you want, and you chat in the app.

  Looking for work? See verified gigs near you, apply in one tap, and get paid by the client.

  Safety first: every person is ID-verified (KYC), you can report or block anyone, and ratings come only from people who worked together.
  You decide what you share: change consents, download your data or delete your account
  from Privacy in your profile.

  Now live in Bengaluru.

## 3. Permissions and why (what review asks)

| Permission | Android | iOS | Used for | Asked when |
|---|---|---|---|---|
| Location (while using) | `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION` | When In Use | Gigs near you; your home city; the place of a gig you post; where job alerts are measured from | The profile step of sign-up (home city), or the first time you open the feed or post a gig |
| Camera | via the system picker | Camera | ID + selfie (KYC), profile photo, 360° photo of a gig site | When you tap "Take photo" |
| Photos | system photo picker (no storage permission) | Photo Library | The same photos, chosen from the gallery | When you tap "Choose photo" |

Not used, and removed on purpose: microphone (`RECORD_AUDIO` blocked), background location,
Face ID, motion. No advertising ID, no tracking.

## 4. Google Play: Data safety form

Answers: data is **encrypted in transit** (HTTPS only in store builds) · users **can ask for
deletion** (in the app; web URL = blocker B3) · **no data is sold** · **no data is shared** with
third parties in Play's sense: Cashfree, MSG91, Google Cloud and FCM act for Gigssy as service
providers.

| Play data type | Collected | Why (Play purposes) | Optional? | Notes from the code |
|---|---|---|---|---|
| Personal info > Name | Yes | App functionality, Account management | Required | `identity.users.display_name` |
| Personal info > Email address | Yes | Account management | Required at sign-up with password | Stored encrypted; HMAC hash for login |
| Personal info > Phone number | Yes | Account management, Fraud prevention | Required | Hashed + encrypted, shown in full only to admins (each view is logged), to other staff only partly. Sent to Cashfree when the person pays (required there) |
| Personal info > Other info (ID document details) | Yes | Fraud prevention, security and compliance | Required to apply / post | KYC: ID type + last 4 characters kept; images deleted 30 days after the decision |
| Location > Precise location | Yes | App functionality | Optional (feed works with an area) | Alert point (clients see only a rounded count of workers per area of 2 km or more) and gig addresses; other workers see a gig only at an approximate point, up to about 400 m off; an address is shown to the hired worker after unlock and, for gigs posted once `ADDRESS_VISIBLE_FROM` has started, to ID-verified workers while the gig is open |
| Financial info > Purchase history | Yes | App functionality | Only if you pay | Plan and boost orders, and refunds. Card / UPI details go to Cashfree, never to Gigssy |
| Messages > Other in-app messages | Yes | App functionality | Yes | Chat between client and hired worker; kept while a report about it is open |
| Photos and videos > Photos | Yes | App functionality, Fraud prevention | Partly (KYC required) | Selfie, ID, profile photo, 360° gig photo. EXIF location stripped on upload |
| App activity > Other user-generated content | Yes | App functionality | Yes | Gigs posted, applications, ratings, reports |
| App info and performance | No | | | No crash or analytics SDK in the app today |
| Device or other IDs | Yes | App functionality (push) | Yes | Push token + platform + app version (`identity.devices`) |

## 5. Apple: App Privacy ("nutrition label")

**Data used to track you:** none. **Data linked to you** (all for App Functionality; KYC data
also for "Other Purposes: fraud prevention"):

Contact Info (name, email, phone) · Location (precise) · Financial Info (purchase history) ·
User Content (photos, messages, other content) · Identifiers (user id; device push token) ·
Sensitive Info: **No** (ID documents are "Other User Content"/identity; Gigssy stores no
face template. With DigiLocker the selfie is compared with the Aadhaar photo by Cashfree, our
processor, and a person decides; photos are deleted 30 days after the decision. Ask the lawyer
whether this comparison must be declared as biometric data before the store form is sent).

**Data not linked to you:** none. **Diagnostics:** none today.

`app.json > ios.privacyManifests` declares no tracking and the "required reason" APIs that
React Native and Expo use (UserDefaults CA92.1, file timestamps C617.1, boot time 35F9.1,
disk space E174.1). `ITSAppUsesNonExemptEncryption: false`: Gigssy uses only standard HTTPS,
so no export paperwork.

## 6. Content rating answers (IARC questionnaire on Play; Apple age rating)

No violence, sex, drugs, gambling. **Users interact and can share their location** (chat,
gig addresses): say Yes. Purchases: Yes (worker plans, gig boosts). Expected: Play
"Teen"/"12+" because of user interaction. Gigssy is meant for adults (18+): **owner to
decide** how to enforce that. Today nothing checks age (KYC checks identity, not date of birth).

## 7. Icons and splash (new logo, 1 Jan 2027)

| Asset | Size | Check |
|---|---|---|
| `assets/images/icon.png` | 1024 x 1024, RGB | No transparency (App Store rule) ✅. Logo uses 71% of the width |
| `assets/images/adaptive-icon.png` | 1024 x 1024 on `#003B99` | Logo within 50% of the width: inside Android's 66% safe circle, so no launcher crops it ✅ |
| `assets/images/splash-icon.png` | 768 x 768 | Shown 200 pt wide on logo blue: sharp at @3x ✅ |

Still to look at on a real build: the icon on a light and a dark home screen, and the splash
on a small phone. Android 13 "themed icons" use `monochrome-icon.png`; the status bar uses `notification-icon.png`.

## 8. Screenshots (taken from the preview build, real staging data: no mock-ups)

Sizes: **Play** phone, 1080 x 1920 or larger, 2 to 8 shots, plus a 1024 x 500 feature graphic.
**Apple** 6.9" iPhone (1320 x 2868); `supportsTablet: false`, so no iPad shots.

Shot list (one idea per shot, a short caption on top):
1. Feed: "Same-day gigs near you"
2. Job detail with the pay, time and area: "Everything before you apply"
3. Post a gig: "Post in a minute"
4. Applicants with KYC badges and ratings: "Verified people only"
5. Chat after being accepted: "Talk directly, safely"
6. Privacy screen: "Your data, your choice"

Use test accounts with made-up names and Bengaluru areas; never a real person's face, ID or
phone number. Hide the status bar's carrier name and time if possible (Android demo mode).
