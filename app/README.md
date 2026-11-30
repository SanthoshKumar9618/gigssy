# Gigssy Mobile App (Expo / React Native / Expo Router)

TypeScript mobile client serving both **"Find work" (Freelancer)** and **"Need help" (Client)** in one account:
- **Zero business rules in app** — server owns eligibility, row-locked slot acceptance, and signed-webhook unlocks.
- **Custom domain only** (`https://api.gigssy.com`, never `*.supabase.co`, protecting against Indian ISP DNS blocks).
- **Design tokens** (`src/theme/tokens.ts`): Ink, Paper, Amber, Teal, Coral + Space Grotesk / Inter / IBM Plex Mono.
- **State machine mirror** (`src/state/transitions.ts`): kept identical to backend Python & Postgres trigger.

## Setup

```bash
npm install
npx expo start
npm run typecheck
npm test
```
