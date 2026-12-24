# Browser harness

Node scripts that drive czmoney in headless Chromium against the local dev
server. Supabase and `/api` are mocked inside the browser, so no account, key
or real data is involved: the user is "Pengguna Uji" (`uji@example.com`) and
the fixtures are at the top of `shoot.cjs`.

Recovered on 2026-11-11 from session transcripts, after the copies in `/tmp`
were wiped by a WSL restart.

## Running

```sh
npm run dev            # from the repo root, serves http://localhost:5173
cd tests/harness
node nav.cjs
```

Run the scripts from this folder. Output folders (`out/`, `out3/`) are relative
to the working directory, and `out*/` is gitignored here.

`playwright-core` 1.62.1 is a dev dependency, so `npm install` provides it. It
launches its own Chrome headless shell (build 1234) from `~/.cache/ms-playwright`.
On a machine without that build, run `npx playwright-core install
chromium-headless-shell` once from the repo root.

Three environment variables override the defaults:

- `BASE_URL`: defaults to `http://localhost:5173`. To check a production build,
  run `npm run build`, then `npx vite preview --port 4173`, and set
  `BASE_URL=http://localhost:4173`. `sync.cjs` still needs the dev server (see
  below).
- `PLAYWRIGHT_CORE`: another playwright-core path.
- `CHROME_EXE`: another browser binary.

## Scripts

| Script | Checks | Passing result (2026-11-11) |
| --- | --- | --- |
| `shoot.cjs <outDir> [widths] [tags]` | Screenshot of each page at each width; horizontal overflow, clipped text and page errors. Tags are `in_` (signed in) or `out_` plus the path, e.g. `in_home,in_reports,out_auth_login` | every line `off=0 clip=0 err=0`. Two runs on unchanged code (2026-11-13) gave byte-identical files except the 16 `in_reports_*` screenshots, which differ between runs for a reason not yet looked into; leave them out when comparing runs with `cmp`, and `out_home_*` too, whose amounts are random |
| `form.cjs <outDir>` | "+" opens the add form on four device sizes, Close closes it, it reopens on the same page, the page behind it does not scroll (touch on the phone sizes, mouse wheel on the laptop size) and scrolls again after closing | `closedAfterClose true`, `reopenedOnSamePage true`, `pageStaysBehindForm true`, `pageScrollsAfterClose true` (false on the laptop size, where Month has nothing to scroll), `errors []`. On a production build (2026-11-13, five fresh runs) the first click opened the form in 79 to 95ms, against 240ms on a freshly started dev server |
| `edit.cjs` | Add a transaction, open its row and Edit it: once with the POST answered at once, once with it answered after 3 seconds | Each case: one row, one PUT, the PUT carries the server id, no "Failed to save" toast, `ALL OK: true` |
| `add.cjs [outDir]` | The Add screen against a mock that keeps state. At 11 sizes from 280 to 1920, two of them phones on their side: nothing cut off, targets at least 44px high, a 9-digit amount as wide as its box, while one digit takes a third of it. Keypad, hardware keys and a pasted amount; categories in order of use and cleared by another type; the day before and after; an empty description; two saves while the first is on its way; a rejected save says so above the open screen; Tab, Escape and where the focus goes. With motion on: it grows out of the add button, shrinks into the date or back into the button, and the month changes only after that; a date in another month opens that month; edit. At 1440 beside the calendar: the balance follows the typing, a click on a date sets it and leaves the focus in the form, a date in another month brings that month, Tab never lands under the form, a click on a row opens it, Delete asks, a message stands above Save, and the form flies into the date while the figure stands still. Prints the time per frame on a CPU slowed 4 times. With `outDir` it writes a screenshot per size | `ALL OK: true`, 62 checks, about 70 seconds (2026-12-25) |
| `budgets.cjs [outDir]` | The Budgets page against a mock that keeps state: the figure, the amount a day and the share each name is filled to; a limit changed with the finger (sent once, on letting go), with the arrow keys (ten presses need few requests and the last value arrives last) and by typing; the alert percentage; Remove without a question and Undo, also before the server has answered; Set a limit; a rejected change goes back and says so; offline nothing can be changed; a transaction that is not synced counts; no limits at all; archived categories are not offered. At 1440 the name under the mouse has its own figure, a click opens it beside the names with its transactions, and Escape closes it; twelve budgets stand in two columns. At 11 sizes from 280 to 1920, with a 3-letter and a 37-letter name: nothing cut off, targets at least 44px high, names as wide as the page. With `outDir`, screenshots of every size | `ALL OK: true`, 55 checks, about 40 seconds (2026-12-25) |
| `settings.cjs [outDir]` | The Settings page against a mock that keeps state: the figure, the amount a day, KEEP and SPEND as wide as their share; the line between them moved with a finger (by as much as the finger moves, sent once, on letting go, with Undo) and with the arrow keys; scrolling or tapping on the words changes nothing; income and target typed, with only the changed one sent; a rejected change goes back; an older answer does not undo a change; investments added, changed, given another date, removed and put back; offline nothing can be changed; a new account; unsent transactions above the figure, Discard and Undo with the same Idempotency-Key, and when the last one went out, also after a run that starts by itself; data kept by the version before; Reports opens with what Settings changed; answers that arrive after Log out are not kept. At 1440 the words fill the screen and an unsent transaction appears beside the figure without moving it. At 11 sizes from 280 to 1920: nothing cut off, targets at least 44px high. With `outDir`, screenshots of every size and of the other states; `ONLY=dragging,typing` runs only those parts | `ALL OK: true`, 67 checks, about 45 seconds (2026-12-25) |
| `reports.cjs [outDir]` | The Reports page: the figure, the usual month, the sentence and the categories add up to the year in the mock; letters as tall as their months; a month chosen by tap, finger, arrow keys, arrows and the month field, with one request per year and one for the summary; a late answer for another year is dropped; a category keeps its place in other months; no income; CSV with quotes and a PDF without a picture; a summary is only written when asked for, and stays with its month; a transaction that is not synced counts; offline and a failing server. At 1440 the mouse on a letter or a category shows it without a request and without choosing it. At 11 sizes from 280 to 1920, with a 37-letter category: nothing cut off, targets at least 44px high. With `outDir`, screenshots of every size and the PDF | `ALL OK: true`, 55 checks, about 50 seconds (2026-12-25) |
| `month.cjs` | The Month page against a mock that keeps state: tap, drag, arrow keys and Escape on the calendar; search and filters leave the figure alone; deleting asks in the row, where a double click, Keep and Escape delete nothing; a rejected and an accepted delete; an edit that moves a row to last month; offline, a month seen before shows its own rows and one never seen says so; a queued expense counts in the balance and becomes one row after the sync; sign-out deletes the stored months and keeps the queue; a second account sees none of the first one's rows; a read that answers late does not hide a new row; `/transactions` lands on Month; reduced motion | `ALL OK: true`, about 25 seconds |
| `auth.cjs [outDir]` | The signed-out pages. Landing: it says that it is an example, the month plays and ends on the sum of its days, another visit has other amounts, a tap shows a day, a tap during the play ends it, a toast stays above the buttons, Create account opens with one view transition and with none under reduced motion. Sign in, create account, reset and new password: which field is named when one is missing, errors from the server on the page, "Email sent" with the address and no toast, a new password is saved once and ends on sign in and stays there, a link without a session says so. A server that cannot be reached or answers 503 is said in words on all four forms. Offline, each form says that nothing was sent and keeps what was typed, and a reset link is not called expired but checked once the connection is back. Every page at 11 sizes from 280 to 1920: nothing wider than the screen, targets at least 44px high, the title as wide as its box, a 41-character address readable from end to end. With `outDir`, screenshots of all of it | `ALL OK: true`, about 59 seconds |
| `error.cjs [outDir]` | The error page. A mistyped address offers the page it resembles, signed in and signed out, and a tap opens it; the wrong letter is orange before the word turns; a page that does not load shows its own name, says nothing untrue and loads again on a tap; offline it opens by itself once the connection is back; no way back out of the app in a new tab; eleven sizes. `ONLY=typo,sizes` runs parts of it. Works on the dev server and on a build. |
| `update.cjs` | The service worker on a production build, so it needs `npm run build` and `npx vite preview --port 4173` instead of the dev server. Small proxies on ports 4174 to 4184 stand in for a deploy by changing the worker file, for a slow server and for one that does not answer. A first visit does not reload and keeps what was typed; a new version shows "Update ready", waits, and leaves the form alone; Refresh reloads once into it; a second tab is not reloaded and its own Refresh still works; after closing every tab the new version is there without a tap; a file that is not in the cache may take longer than 3 seconds. Without a connection and with an expired session Month opens with its stored month and Reports with the same one, pages that Month could not read ahead say what could not be loaded, an added transaction is sent once afterwards, and Budgets then loads by itself. Pages opened before show what this device kept, and so do pages never opened that Month read ahead, and an answer that arrives after Log out is not kept. Every page in `src/routes` opens without a connection, so a new one that is not stored fails here; an address that does not exist gets the error page, with up to 30 parts, `/transactions` opens Month and a slash at the end does no harm. A server slower than 3 seconds gives the stored page. Log out and 30 minutes without a touch remove the session and everything kept for the account, also when the server cannot be told; a session the server rejects is signed out | `ALL OK: true`, about 23 seconds |
| `desktop.cjs [outDir]` | From 1024px. Navigation: four words fill the line and the open page is the widest, also while they move to another page; Offline is said on every page; under 1024px the tab bar comes back and what was typed stays. Keys: N from Budgets, / to the search, arrows for the months, and none of them while typing, in the calendar or with Ctrl. Mouse: a date shows what it cost and its rows, a row lights its date and a click opens it in the form, a click on a date keeps the day, and dates that move under a still mouse change nothing. At 7 sizes from 1024x600 to 2560x1300: Month without a page scroll, the figure from end to end, nothing past the side, targets at least 44px high. `ONLY=mouse,sizes` runs parts of it | `ALL OK: true`, 32 checks, about 40 seconds |
| `nav.cjs` | `__data.json` requests per tab click | 0 on all three tabs |
| `revisit.cjs` | Supabase and `/api` delayed 2000ms on a revisit; content 300ms after the click; an amount typed into Settings survives the refresh. Budgets, Reports and Settings opened again in a new tab at 390 and 1440, with the fonts from the disk because the service worker keeps them: no Loading and no skeleton, and the page keeps its height when the answers arrive. The first visit after signing in, with answers 2 seconds late: Month has read the other pages ahead, so each opens filled with one height, and Month reads them only once. Reports opened before that is done, with every answer at another time: Targets and Insights come in one go, nothing on screen moves, and the categories never show without the letters. A page left before its font is there does not throw | `ALL OK: true` |
| `order.cjs` | Reports section order at 390, 1024 and 1366 wide | Categories, AI summary, Targets, Insights. From 1024 they are the right column |
| `active.cjs` | After each tab click at 390, 1024 and 1440: `aria-current` and text color of every tab; Settings at 1440; the mobile header close button on /settings, after an in-app visit and after a direct open | `tab highlight checks all ok: true`, both closes land on `/` |
| `info.cjs` | The info buttons on "Spent this year" and "4% rule target" on Reports: open, note text, close, row height at 280, 344, 390 and 1440 | notes open and close; label and amount on one line from 344 up. At 280 the 4% amount wraps under its label, accepted |
| `logout.cjs` | Log out sits beside the Settings title at 280, 390 and 1440, visible without scrolling, only one on the page, and signs out | every width `visibleWithoutScroll=true`, `logoutButtons=1`, `urlAfterClick=/auth/login` |
| `sync.cjs` | Offline queue with `context.setOffline` and a mocked `/api/transactions` that can succeed, fail or fail slowly: no label when synced, offline toast after 3s but not on a 1s flap, failed sends stay queued after four runs, Retry, Discard, sync on startup, and two race cases (discard during a send, Retry during a run) | `ALL OK: true` |
| `categories.cjs` | Month requests the category list once on mount (online), besides the expense categories it reads ahead for Budgets; offline, the categories request is aborted and "+" still lists the expense categories; a transaction added offline syncs with the chosen `category_id` | `ALL OK: true` |
| `flaky.cjs` | Add form and queue on a flaky connection (Playwright fake clock, so the 15s timeouts and the retry backoff are skipped): network failure, hung request, 503 and an unrefreshable session (given up on after 5s, also on a page that has been open for a while) are queued as "network" and retried by the timer with the same Idempotency-Key, with a 30s step after a second 503; a stalled retry is cut off after 15s; a 400 removes the row and queues nothing; a 500 is not retried and a visibility change sends nothing; a queued row stays listed with "Not synced" (no edit or delete) across a client-side navigation while offline and becomes one server row after a sync; Settings "Sync now" while unreachable shows the retry warning; a list read that fails during a retry keeps the rows on screen and in the stored month | `ALL OK: true` |
| `toast.cjs <outDir>` | Toast placement at 390 (8px above the nav, equal side gaps, height, no overflow at 280 and 390), signed out on `/auth/login` (16px above the bottom) and at 1440 (24px from the right and bottom edges); timing (1.2s present, 1.8s gone; error 6s present, 8.8s gone; action toast 6s present); one toast at a time; tap dismisses in under 300ms and the action runs its callback; the Z line (part drawn at 200ms, hidden and bar shrinking at 600ms); reduced motion (no pen animation, toast still appears and leaves); an online add logs no toast and the new row animates; screenshots in `<outDir>` | `ALL OK: true` (2026-11-13) |
| `sheet.cjs <out.png> <maxHeight> <img...>` | Utility: tiles screenshots side by side into one image | writes the image |

## Toast checks

`mock()` installs `toastRecorder` in every context. It runs as an init script,
watches the DOM with a MutationObserver and pushes each toast's text and kind
into `window.__toasts`. Checks read that log instead of the screen, because a
toast leaves about 1.6s after it shows. The log grows for the life of a page,
so a check that must see a new toast takes `toastMark(page)` before its action
and passes that index as `from`. Otherwise an earlier toast with the same text
would satisfy it. `flaky.cjs` keeps its own equivalent log (`window.__toastLog`).

## How the files depend on each other

`form.cjs` starts with a copy of everything in `shoot.cjs` above its checks
(browser setup, fixtures, mocks and the toast recorder), then adds the form
check after the `// ---- form check` marker. `nav`, `order`,
`revisit`, `active`, `info`, `logout`, `sync`, `categories`, `flaky`, `toast`, `edit`, `add`, `budgets`, `reports`, `settings`, `month`, `auth` and `error` read
`form.cjs`, keep everything above that marker, and `eval` it with their own check appended. `update.cjs`
takes only the fixtures and mocks from it, once for every address it uses. The
toast log helpers (`toastMark`, `toastLogged`, `toastLoggedCount`) live above
the marker too.

`sync.cjs` only works against the dev server. Step 12 imports
`/src/lib/services/sync.ts` inside the page, which only Vite serves, to drive
the race cases. The service worker is off in dev, so a route not yet loaded
cannot open offline; the script opens the add form while online, then goes
offline before submitting. In production the service worker caches every build
file, so the form opens offline too. A change to fixtures or mocks has to go into both `shoot.cjs`
and `form.cjs`.

The folder is excluded from `npm run lint` (`.prettierignore` and the
`ignores` entry in `eslint.config.js`). The scripts use `require()` and are
kept as recovered rather than reformatted.
