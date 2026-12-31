# Gigssy public website

React 18 + TypeScript + Vite: home, for clients, for workers, cities, pricing, safety,
help, refunds, terms, privacy, delete account.
The staff console is a separate project: [`../admin`](../admin).

```bash
npm install
npm run dev      # http://localhost:5174, with the live data from Railway
```

Texts: `src/words.ts`, `src/wordsHelp.ts` and `src/categoryLines.ts` hold every sentence in English, Hindi, Kannada and
Telugu side by side. Terms, privacy, delete account and refunds are in English only.

Settings are in `.env.example`. They are built into the pages, so rebuild after a change.

gigssy.com is served by a web host outside Railway. To update it: `npm run build`, then upload everything inside `dist/`
to the site's folder there. Keep the `.htaccess` that is already on the host.
