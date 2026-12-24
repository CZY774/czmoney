# CZmoneY

Personal finance PWA built with SvelteKit, Supabase, and Google Gemini API.

Live app: https://czmoney.vercel.app

This repository is intentionally documented conservatively. Do not claim financial accuracy, production-grade security, audited compliance, guaranteed uptime, or benchmarked performance unless there is dated evidence that can be shown during review.

## Stack

- SvelteKit 5
- TypeScript
- Tailwind CSS 4
- Supabase Auth and PostgreSQL
- GSAP for the motion on Month and the landing page, loaded after the page has painted
- Self-hosted variable fonts: Mona Sans for text, Anybody for display type (`static/fonts/`, latin subset)
- Google Gemini API
- IndexedDB through `idb-keyval`
- Upstash Redis for optional server-side rate limiting and idempotency cache
- Vercel

## Features

- User authentication through Supabase.
- Signed out: the landing page is the calendar of Month with a made-up month that fills itself in, day after day, and can then be tapped and dragged. Its amounts are random on every visit, under the label "Example, not your data". Sign in, create account and the two reset pages set their title as wide as the screen and show errors in one line above the fields. After signing up, the page says that a confirmation email was sent and stays there.
- Month: one figure set as wide as the screen from three digits on (the balance), a calendar where the days that cost more are set heavier, and the transactions grouped by day. Tapping a day or dragging across the calendar shows what that day cost and lists only its transactions. The arrows step through months and a tap on the month name opens a month picker. The figure includes transactions that are not synced yet. From 1024px it is one screen: the figure and the calendar fill the height, and the list beside them scrolls by itself, with whole descriptions and the sum of a day with several expenses. With the mouse on a date the figure shows that day and the list scrolls to it; with the mouse on a transaction its date lights up.
- Adding and editing: a screen of its own below 1024px, with a keypad on touch screens. From 1024px it stands in the right column and the calendar stays in use: the balance and the weight of the date change while the amount is typed, and a click on a date is the date. There a click on a transaction opens it, with Delete in the form; below 1024px a tap shows Edit and Delete in the row.
- Navigation: a text tab bar (Month, Budgets, Reports) with an add block at the right edge below 1024px. From 1024px four words across the top (Settings is the fourth) that always fill the line, the open page the widest, with the add block beside them and what is offline or not synced under them. Keys: N adds a transaction from any page, / goes to the search, and the left and right arrows change the month on Month and Reports. `/transactions` redirects to Month.
- An address that does not exist: the page it resembles most as one word as large as the screen, and a tap on it opens that page. What was typed stands there first and turns into the right word. A page that does not load shows its name with the letters out of proportion, and a tap loads it again. Offline it opens by itself when the connection is back.
- Add and edit a transaction on one full-screen page: the amount as wide as the screen, categories as a row of words with the ones used most in the shown month first, an optional description, and the date with a button for the day before and after. It has its own keypad on touch screens and takes the keyboard with a mouse. A new transaction starts on the day chosen in the calendar, else on today, and an empty description is saved as the category's name ("Expense" or "Income" without a category). The next transaction can be entered while the last one is still being sent.
- The page grows out of the add button and, on Save, shrinks into its date in the calendar, in the month of that date. The date and the figure change once it is gone. With reduced motion it opens and closes at once.
- Transaction update and delete from the list. Search matches the description and the category name; one filter covers type and category. Both narrow the list, not the calendar.
- Budgets: what is left of all limits this month as one figure, then the name of each category set as wide as the page and filled up to the share that is spent, with a line for today. Over the limit it turns orange, and past its alert percentage the amount left is marked. Opening a name changes the limit, with a slider or by typing, and the alert percentage; both are saved at once. Removing a limit offers an Undo. Transactions that are not synced yet count. Limits have no history, and changing one needs a connection. From 1024px the names share the height of the screen, in two columns when there are many, pointing at one puts its own figure at the top, and an opened budget stands in the right column with what was spent in it this month.
- Archived categories: hidden from the add form, while their transactions stay on Month and Reports. The filter on Month lists them for months that use them. Budgets does not offer to set a limit on them, and a limit already set on one stays. There is no archive control in the app; set `categories.archived` in Supabase.
- Smart insights endpoint for budget alerts, spending projection, and savings target checks.
- AI monthly summary using Google Gemini, with cached summaries and stale-data indication.
- Reports: twelve months as their first letters, as tall as what was spent. Tap a letter or drag over them to choose a month, tap a category to see its year. The arrows and the month name reach older years, twelve months at a time. The usual month is the middle one of the months that are over. Income, what is left of it and the savings target only show for a month with income. Transactions that are not synced count. From 1024px the year fills the screen with the categories beside it. There pointing at a letter or a category shows what it cost, and a click chooses it.
- Below them on Reports: CSV and PDF export and the AI summary of the chosen month and, for the current month, Insights, spending pace against the day of the month, expense so far this year against the same period last year, and the 4% rule.
- Settings: what is left to spend each month after the savings target, with income split into two words, KEEP and SPEND, each as wide as its share. Dragging the line between them or typing changes the target, and it is saved on letting go. Below that, what your investments were worth on each date you wrote down. Transactions that are not sent yet stand at the top, with Retry and Discard. Dragging, removing and discarding offer an Undo. From 1024px KEEP and SPEND fill what is left of the screen, and the investments and unsent transactions stand beside them.
- Supabase Realtime subscriptions for transaction refresh.
- Basic PWA support through a SvelteKit service worker, web manifest, and app icons. The page never reloads on its own: when a new version is ready a toast offers Refresh, and without a tap it takes over once the app is closed.
- Opens without a connection, or when the server takes longer than 3 seconds: the service worker keeps the pages Month, Budgets, Reports, Settings and Sign in. An expired session does not sign anyone out while the auth server cannot be reached. What was never loaded on this device says so, and loads when the connection returns.
- Offline viewing: every month opened on this device is kept in IndexedDB per account, and so is what Budgets, Reports and Settings last showed. The pages open with it at once and refresh it in the background. After signing in, Month reads what this device does not have yet of the other pages, once. Signing out deletes all of it, also without a connection. The add form keeps the category list from the last online visit to Month, also in IndexedDB.
- Offline queue for transaction create and update operations. A save made online is queued too when it gets no usable answer: the request fails, runs past 15 seconds, gets a 502, 503 or 504, or the session cannot be refreshed within 5 seconds. Those saves retry after 15, 30 and 60 seconds, then every 120 seconds, and when the app comes back to the foreground. Until they reach the server, the transaction list shows them with "Not synced" and without Edit or Delete. Other errors are not retried on their own: in the form they remove the row and show the error, and in the queue they wait in Settings for Retry or Discard.
- Toasts: one at a time, above the bottom bar and, from 1024px, at the bottom right. A toast stays for 1 second, or 8 seconds for errors and toasts with a button, and a tap dismisses it. Saving a transaction while online shows no toast; the new or edited row is highlighted instead.
- Deleting asks in the row itself; empty states and a setup checklist.

## Limits

- This is a personal finance tracker, not financial advice.
- The database schema is managed outside this repository. Keep `src/lib/types/database.ts` synchronized with the actual Supabase schema.
- Some client-side flows call Supabase directly and rely on Row Level Security. Server API hardening does not cover every user action.
- An AI summary is only written when you ask for it, one month at a time. When a transaction in the months it covers is added, edited or removed, or its category is renamed, Reports marks the summary as stale and you refresh it.
- Every page opens without a connection once the app has been opened with one, and an address that does not exist gets the app's own error page. What works there is limited to cached views and queued transaction create/update actions. Initial authentication, fresh data loading, and deleting a transaction require internet access. Signing out without a connection ends the session on this device only; the server is not told.
- If the access token has expired on a weak signal, a save waits up to 5 seconds for a new one before it is queued.
- There is no `npm test`. `tests/harness/` holds Playwright scripts that are run by hand against the dev server with Supabase and `/api` mocked. `playwright-core` is a dev dependency; the headless browser it launches is installed separately, see `tests/harness/README.md`.

## Project Structure

```text
src/
  lib/
    components/        App UI components
    config/            Validation, timeout, and cache constants
    middleware/        Server-side auth helper
    security/          Rate limiting and validation helpers
    services/          Supabase, sync, page data, category cache, realtime, PDF, update, and error services
    stores/            Toast store
    types/             App and database TypeScript types
    utils/             Idempotency, performance, and idle logout helpers
  routes/
    +layout.svelte     App shell, navigation, auth state, updates
    +page.svelte       Month and public landing screen
    auth/              Login, register, forgot password, reset password
    budgets/           Budget management
    reports/           Reports, AI summary, CSV/PDF export
    settings/          Income, savings target, investments, unsent transactions
    transactions/      Redirect to Month, for old links
    api/               Server endpoints for transactions, insights, AI summary, trends, version
static/
  icon.svg
  icon-192.png
  icon-512.png
  favicon.ico
  manifest.json
  robots.txt
  sitemap.xml
tests/
  harness/             Hand-run Playwright checks against the dev server, with Supabase and /api mocked
```

## Additional Database Setup

Four database objects sit outside the base schema, and the app runs without them. The SQL that creates them is kept outside this repository (`scripts/` is gitignored), so create them in the Supabase SQL editor:

- `public.expense_total(p_from date, p_to date) returns numeric`: the sum of the signed-in user's expenses between two dates, inclusive. Declare it `security invoker`, so row level security on `transactions` still applies, and grant execute to `authenticated`. "Expense this year" and the 4% rule line call it.
- `investment_snapshots`: `user_id` (default `auth.uid()`), `as_of` date, `amount` numeric of at least 0, unique on `(user_id, as_of)`, with row level security and select, insert, update and delete policies limited to the row's owner. Settings saves snapshots into it, and the 4% rule line reads the latest one.
- `categories.archived`: boolean, not null, default `false`. The add form hides archived categories, and editing a transaction keeps its archived category selectable. The column is optional: without it every category shows.
- `ai_summaries.data_hash`: text, nullable. The AI summary endpoint stores a hash of the transactions a summary used, and Reports shows the summary as stale when the hash no longer matches. Summaries saved before the column existed show as stale until refreshed. Add the column before deploying: without it, saving a summary fails, so it is gone at the next visit.

Without `expense_total` or `investment_snapshots`, Reports hides the lines that depend on them and the rest of the page works.

## Environment Variables

Create `.env` from `.env.example`.

```env
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
GEMINI_API_KEY=your-gemini-key
PUBLIC_APP_NAME=CZmoneY
PUBLIC_PWA_THEME_COLOR=#000000
UPSTASH_REDIS_REST_URL=https://your-redis.upstash.io
UPSTASH_REDIS_REST_TOKEN=your-redis-token
```

`VITE_*` variables are exposed to the browser. `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, and Upstash credentials must stay server-side.

## Local Development

Install dependencies:

```bash
npm install
```

Run the development server:

```bash
npm run dev
```

Check before deployment:

```bash
npm run check
npm run lint
npm run build
```

`npm run lint` runs `prettier --check .`, then ESLint. `.prettierrc` loads `prettier-plugin-svelte`, so `.svelte` files are checked along with the rest; `npm run format` rewrites anything that fails. A few elements carry `<!-- prettier-ignore -->` because rewrapping them would change the text shown on screen.

## Deployment

The intended target is Vercel. Configure environment variables in Vercel before deploying.

If `npm run build` behaves differently on Windows/WSL, verify the same commit in Vercel or a clean native Node environment before treating it as a source-code failure.

## Security Notes

- Server endpoints authenticate bearer tokens before accessing protected data.
- Transaction and AI summary endpoints use Zod validation.
- Transaction descriptions and string fields are sanitized server-side for API writes.
- Transaction API requests use rate limiting with Upstash Redis when configured, with in-memory fallback for development.
- Transaction create/update requests support idempotency keys. A queued save reuses the key of its first attempt, and the server keeps a successful response for 24 hours (in Upstash Redis when configured, otherwise in memory). A retry of a save that already finished on the server gets that stored response instead of a second insert.
- Browser-accessible Supabase operations must be protected by the Supabase RLS policies in the deployed database.

## Known Review Items

- Add automated tests for transaction API behavior and AI summary cache invalidation. Offline sync is checked only by the hand-run harness (`sync.cjs`, `flaky.cjs`), not in CI.
- Review bundle size after each large dependency addition.
- Recheck `npm audit` output before deployment.
- Keep README claims aligned with implementation.

## License

Personal project. Add a formal license only if this repository is intended for reuse.
