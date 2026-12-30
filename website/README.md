# Gigssy public website

React 18 + TypeScript + Vite: home, pricing, safety, help, refunds, terms, privacy, delete account.
The staff console is a separate project: [`../admin`](../admin).

```bash
npm install
npm run dev      # http://localhost:5174 (needs the API on port 8080 for plans and categories)
```

Settings are in `.env.example`. They are built into the pages, so rebuild after a change.
