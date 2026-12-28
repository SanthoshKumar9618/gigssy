# Gigssy app: release runbook (F5.6, 10 Dec 2026)

How a version of the app reaches people: store builds with a staged rollout, and OTA
(over-the-air) updates for JS-only fixes. Every command here is run by the owner by hand.
Store text and privacy answers live in `STORE_LISTING.md`; this file is only about shipping.
`__tests__/release-config.test.ts` checks the settings this file relies on.

All commands start in the app folder:

```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\app
```

## 0. What is where

| Thing | Where | Value |
|---|---|---|
| Build profiles | `eas.json` `build` | `development` (dev client, your PC's API), `preview` (staff, staging API), `production` (stores, real API) |
| OTA channel | `eas.json` `build.<profile>.channel` | same name as the profile: a build only takes updates from its own channel |
| Runtime version | `app.json` `runtimeVersion` | `{"policy": "fingerprint"}`: a hash of the native side (native packages, app config, icons). An update only reaches builds with the same hash |
| Update check | `app.config.ts` `updates` | on every cold start, in the background (`ON_LOAD`, `fallbackToCacheTimeout: 0`); the new JS runs on the **next** cold start |
| Submit profile `beta` | `eas.json` `submit.beta` | Play **internal** testing track (released at once to testers); TestFlight on iOS |
| Submit profile `production` | `eas.json` `submit.production` | Play **production** track, **staged rollout starting at 10%** (`releaseStatus: inProgress`, `rollout: 0.1`) |
| OTA publish | `scripts/ota-update.js` via `npm run update:preview` / `update:production` | needs `EXPO_PUBLIC_MAP_STYLE_URL` (app/.env, or repo secret in CI; for store builds `npx eas-cli env:set --environment production --name EXPO_PUBLIC_MAP_STYLE_URL --visibility sensitive`; the build stops without it); pins the API URLs and `APP_ENV` from `eas.json`; production defaults to 10% of users |
| CI | `.github/workflows/mobile.yml` | push to `master` touching `app/**`: tests, then OTA to `preview`. Tag `app-v*`: store build + submit with `beta` |
| Version | `app.json` `version` | what people see (1.0.0). Build numbers (`versionCode` / `buildNumber`) are kept by EAS (`appVersionSource: remote`, `autoIncrement`) |

### Never run a bare `eas update`

The `env` blocks in `eas.json` apply to **`eas build` only**. `eas update` bundles the JS on
your PC (or in CI), so it would take `EXPO_PUBLIC_API_URL` from `app/.env`
(`http://localhost:8080`). Two things then go wrong:

1. The release build's safety check (`src/config/env.ts`) refuses a non-https API on launch:
   the app crashes for everyone on that channel.
2. `APP_ENV` changes the app name and package id, which are part of the fingerprint. Checked
   10 Dec 2026: `production` resolves to runtime `def43253...`, `preview` to `b8783898...`. An
   update published with the wrong `APP_ENV` has a runtime that no build has, so nobody gets it.

`npm run update:*` copies the profile's env into the process first (Expo never overwrites a
variable that is already set, so `.env` can't win) and refuses non-https/wss or Supabase URLs.

## 1. One-time setup (blocked: needs your accounts)

Do these once, in order. Nothing in parts 2-4 works before them.

| # | Step | Command / where | Why |
|---|---|---|---|
| S1 | Log in to Expo and create the project | `eas login` then `eas init` | Gives the project id. Paste it into `EAS_PROJECT_ID_FROM_INIT` in `app.config.ts` (not a secret). Until then OTA is off (`updates.enabled: false`) and EAS builds refuse |
| S2 | Let CI use Expo | expo.dev > Account settings > Access tokens > create; GitHub repo > Settings > Secrets > Actions > `EXPO_TOKEN` | The `ship` job in `mobile.yml` logs in with it |
| S3 | Play Console: create the app | play.google.com/console > Create app, package `com.gigssy.app` | Google's API can't create an app |
| S4 | First Android upload **by hand** | `eas build --platform android --profile production`, download the `.aab` from the build page, upload it in Play Console > Testing > Internal testing > Create release | Google refuses API uploads until one bundle was uploaded in the console. After this, `eas submit` works |
| S5 | Play service account for `eas submit` | Google Cloud console: service account + JSON key; Play Console > Users and permissions > invite it with release rights. Then `eas credentials --platform android` > Google Service Account > upload the JSON | The key is stored on EAS, not in the repo, so CI and your PC both use it. Delete the downloaded JSON afterwards |
| S6 | App Store Connect: create the app | appstoreconnect.apple.com > My Apps > +, bundle id `com.gigssy.app` | Needs the Apple Developer Program |
| S7 | First iOS build **interactively** | `eas build --platform ios --profile production` | EAS asks for your Apple login once and creates/stores the certificate and provisioning profile |
| S8 | iOS submit without prompts | `eas credentials --platform ios` > App Store Connect API key > create/upload. Add `"ios": { "ascAppId": "<App ID from App Store Connect > App Information>" }` to **both** `submit.beta` and `submit.production` in `eas.json` | CI is non-interactive: without these, the iOS half of a tagged release fails at submit |

Before the first production rollout also finish `STORE_LISTING.md` part 1 (privacy policy URL,
account deletion URL, review test account, real MSG91/Razorpay/FCM keys) and the native-speaker
review of Kannada, Hindi and Telugu.

## 2. Store build or OTA?

| Change | How it ships |
|---|---|
| JS/TS code, screens, texts, translations, images imported in JS | **OTA** (part 4) |
| A new or upgraded package with native code, Expo SDK upgrade | **Store build** (part 3) |
| `app.json` / `app.config.ts`: permissions, plugins, icon, splash, name, version | **Store build** |
| A new API field the app needs | Deploy the backend **first**, keep the old field for old builds, then the app |

To check: `npx expo-updates runtimeversion:resolve --platform android` with `$env:APP_ENV = "production"`
set prints the runtime version. If it differs from the one on the build in the Expo dashboard,
it needs a store build. Or `eas fingerprint:compare --build-id <id>`.

Store rules: OTA is for bug fixes and small changes. A new feature or anything that changes
what the app is about goes through store review (Apple App Review guideline 2.5.2, Google Play
device and network abuse policy).

## 3. Releasing a new store version

### 3.1 Pre-flight (every release)

```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\app; npx jest; npx tsc --noEmit; npm run lint; npx expo export --platform android
```

- Backend for this version is already deployed to production, and old app builds still work
  with it (old ones stay on phones for weeks).
- Bump `version` in `app.json` (e.g. `1.0.0` -> `1.1.0`). This changes the fingerprint, which
  is what you want: old builds keep their own OTA updates.
- Commit, then tag. The tag is what starts the release in CI.

### 3.2 Build and send to testers

```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle; git tag app-v1.1.0; git push origin app-v1.1.0
```

Why: CI (`mobile.yml`, `ship` job) runs the tests, then
`eas build --platform all --profile production --auto-submit-with-profile beta`. The Android
bundle lands on the Play **internal** track, the iOS build in **TestFlight**. Nobody outside
your tester lists gets it.

Without CI (same thing from your PC):

```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\app; eas build --platform all --profile production --auto-submit-with-profile beta
```

Test it on a real phone from the internal track / TestFlight: sign in with OTP, feed, post a
gig, apply, chat, unlock, rate.

### 3.3 Android: staged rollout to everyone

Promote the tested build (the same bundle; a version code can't be uploaded twice):
Play Console > Testing > Internal testing > the release > **Promote release > Production**,
set the rollout to **10%**, release notes, **Start rollout**.

Skipping internal testing (e.g. a hotfix build): `eas submit` with the `production` profile
uploads straight to the production track at 10%:

```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\app; eas build --platform android --profile production --auto-submit-with-profile production
```

Rollout plan (Play Console > Production > Releases > **Manage rollout > Update rollout**):

| Day | Rollout | Move on only if |
|---|---|---|
| 0 | 10% | Play Console > Android vitals: crash rate and ANR rate no worse than the last version; API error rate (Cloud Monitoring) normal; no new support complaints |
| 1-2 | 25% | same |
| 3 | 50% | same |
| 4-5 | 100% | same |

Bad numbers: **Halt rollout** (same page). People who already updated keep it; nobody new
gets it. Fix with an OTA (part 4) if it is JS, or a new build with a higher version code and
**Resume** / new release. Google Play can't roll a version back.

### 3.4 iOS: phased release

1. App Store Connect > the app > **+ Version**, pick the build from TestFlight, release notes,
   screenshots (from `STORE_LISTING.md` part 8).
2. Version Release: **Manually release this version**, and turn on **Phased Release for
   Automatic Updates** (Apple's fixed 7 days: 1%, 2%, 5%, 10%, 20%, 50%, 100% of people with
   automatic updates; anyone can still update by hand from the store).
3. **Submit for Review** (usually 1-2 days). After approval press **Release**.
4. Problems: **Pause Phased Release** (up to 30 days in total). As on Android, there is no rollback:
   fix with an OTA or a new build.

## 4. OTA updates for fixes

Only for JS-only changes (part 2). Users get it on the cold start after the download.

```powershell
cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\app; npx jest; npx tsc --noEmit; npm run lint
```

1. **Staff first** (preview builds, staging API). CI does this on every push to `master` that
   touches `app/`; by hand:

   ```powershell
   cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\app; npm run update:preview -- --message "fix: feed crash on empty list"
   ```

   Close and reopen the preview app twice (first open downloads, second runs it) and check the fix.

2. **Production, 10% first** (the script's default):

   ```powershell
   cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\app; npm run update:production -- --message "fix: feed crash on empty list"
   ```

   Add `--dry-run` to see the channel, URLs and the exact `eas` command without publishing.
   `--rollout-percentage 50` picks another start; `--full` sends it to everyone at once (only
   for an urgent fix where the 10% step would hurt more than it helps).

3. Watch for an hour or two (Expo dashboard > Updates shows installs and crash-free rate per
   update; API error rate). Then raise it:

   ```powershell
   cd D:\Gigssy_Architecture_Bundle\gigssy_bundle\app; eas update:edit --rollout-percentage 100
   ```

   It asks which update group (or pass the group id shown by `eas update:list`).

### 4.1 Rolling back an OTA

| Situation | Command | What happens |
|---|---|---|
| The newest update is bad, the one before was fine | `eas update:republish --channel production` (pick the last good group) | The good update is published again as the newest; phones switch on the next cold start |
| Every OTA on this runtime is suspect | `eas update:roll-back-to-embedded --channel production --runtime-version <runtime>` | Phones go back to the JS that shipped inside the store build |
| Still rolling out | `eas update:edit --rollout-percentage <lower>` or `eas update:revert-update-rollout` | Fewer people get it; those who got it keep it until a newer update |

Production OTAs are never published from CI, only by the owner with the commands above.

## 5. Release checklist (copy into the Notion work log entry)

- [ ] Pre-flight checks pass (3.1), real counts noted
- [ ] Backend deployed and compatible with the previous app version
- [ ] `version` bumped in `app.json`, committed, tag `app-v<version>` pushed
- [ ] Internal track + TestFlight build tested on a real Android phone and iPhone
- [ ] Android: promoted to production at 10%; vitals checked before each step to 100%
- [ ] iOS: submitted with phased release, released after approval
- [ ] Notion work log: version, build ids, rollout steps with dates

## 6. Still blocked (10 Dec 2026)

| Blocked on | Unblocks | Owner command |
|---|---|---|
| Expo account | OTA, every EAS build | `eas login`, `eas init` (S1), `EXPO_TOKEN` (S2) |
| Google Play developer account | Android release | S3-S5 |
| Apple Developer Program | iOS release | S6-S8 |
| Real MSG91 / Razorpay / FCM keys, privacy policy URL, deletion URL, review account | Store review | `STORE_LISTING.md` part 1 |
