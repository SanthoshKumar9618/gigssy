# Gigssy Web (Public Portal + Admin Console)

React + TypeScript + Vite SPA serving:
- **Public Web** (`/` and `/safety`): Hyperlocal Bengaluru gig overview, verified trust explainer, live job-ticket preview (area label only, exact address hidden pre-unlock), and DPDP privacy/refund policy.
- **Staff Admin & Ops Console** (`/admin/*`): KYC review queue (oldest-first, 60s signed URL view), reports & moderation queue, orders/unlocks, two-person refund approval, and dead-letter replay.

## Setup

```bash
npm install
npm run dev
```
