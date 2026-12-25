# Architecture

A TanStack Start app (React 19, TypeScript, Tailwind CSS) running on one Cloudflare Worker. The browser does the import, planning and progress. The Worker makes every call to Trakt and Letterboxd. Trakt tokens sit in an encrypted cookie that only the Worker can read. Nothing about a user's library is stored on the server.

## Code map

| Path | What it holds |
| --- | --- |
| `src/server.ts` | Worker entry. Serves the app and exports the `ReadBudget` Durable Object. |
| `src/start.ts` | Request middleware: CSRF check for server functions, and security headers. |
| `src/routes/` | The page, and the OAuth routes `api/auth/login` and `api/auth/callback`. |
| `src/server/functions.ts` | Server functions the browser calls: app state, sign-out, diary feed, library page, film matching, manual search and writes. |
| `src/server/trakt.ts` | The Trakt client: requests, retries, error mapping and OAuth calls. |
| `src/server/resolve.ts` | Film matching with Trakt search and the edge cache. |
| `src/server/letterboxd-feed.ts` | Reads and parses a public diary feed. |
| `src/server/read-budget.ts`, `read-pacing.ts` | The shared read limit for each Trakt account. |
| `src/server/session.ts`, `env.ts`, `validate.ts` | Session cookie, configuration checks and input validation. |
| `src/hooks/use-sync-engine.ts` | Runs the stages in the browser, saves progress and owns cancellation. |
| `src/lib/compare-import.ts` | Reads the library and matches films. |
| `src/lib/plan.ts`, `plan-history.ts` | Works out the changes. |
| `src/lib/execute-sync.ts` | Sends approved changes. |
| `src/lib/sync-run.ts` | Progress and outcome types shared by both. |
| `src/lib/review-state.ts`, `storage.ts` | Saved matches and decisions in IndexedDB. |
| `src/components/` | Screens and shared UI. |
| `scripts/mock-trakt.mjs` | An in-memory stand-in for the Trakt API. |

`compareImport` and `executeSync` take their server calls as arguments and know nothing about React. That lets tests run a complete comparison or sync without a browser or Trakt.

### Files left from the earlier Next.js version

`src/app/`, `src/utils/`, `src/types/`, `src/atoms.ts`, `next.config.ts`, `jest.config.ts`, `jest.setup.ts`, `eslint.config.mjs`, `postcss.config.mjs`, `tailwind.config.ts` and `.env.sample` belong to the version before the move to TanStack Start. Type checking, linting and tests exclude the code, and the app doesn't use it. Don't copy patterns or environment names from it.

## Sign-in and sessions

- OAuth uses PKCE (S256) and a one-time `state` value. Both are kept for 10 minutes in `HttpOnly` cookies limited to `/api/auth`.
- The scopes are `public offline_access`. Sign-in pages and tokens are on `auth.trakt.tv`, and the API is on `api.trakt.tv`.
- PKCE means sign-in doesn't need the client secret. `TRAKT_CLIENT_SECRET` is optional and is only sent when refreshing or revoking a token.
- Tokens and the basic profile live in an encrypted, `HttpOnly`, `SameSite=Lax` cookie that lasts 90 days. The access token never reaches browser code.
- Tokens are refreshed on the next Trakt call once they have expired or have less than 10 minutes left, and once more if Trakt answers 401. A 401 means the request wasn't applied, so repeating it is safe even for a write.
- The OAuth code works once, so the profile lookup after it can wait up to 60 seconds for a rate limit instead of sending the user through sign-in again.
- Signing out revokes the token at Trakt and clears the cookie. A failed revocation doesn't block signing out.

## Trakt rate limits

Trakt's standard limit is 500 reads per five minutes for each user. The app stays under it by giving each Trakt account one shared budget.

- `ReadBudget` is a SQLite-backed Durable Object, bound as `TRAKT_READ_BUDGET`. There is one instance per account, named by a SHA-256 hash of the client ID, API address and account. It stores only two timestamps: when the next read may start, and when a pause ends. It holds no tokens, imports or library data.
- Library pages, matching, manual searches and their retries each reserve a slot first, 667 ms apart. The profile lookup during sign-in and all writes are outside the budget. Idle time doesn't build up credit for a later burst.
- Because the budget is shared, several tabs and Worker instances for one account can't add up to more than the limit. Other apps using the same Trakt account are outside it, so a 429 can still happen.
- When Trakt answers one of these reads with 429, the pause it asks for is stored in the budget and applies to all of that account's reads.
- The Worker waits for a slot for at most 10 seconds. A longer wait, or any pause Trakt asked for, goes back to the browser. A comparison shows a countdown and can be cancelled. It waits up to five minutes at a time and gives up after 12 pauses in one call. A manual search shows the message and doesn't retry by itself.
- Matching runs up to four films at once in a batch. After a failure it starts no new films but lets the ones in progress finish.
- Reads are retried after network and server errors. Writes are not. See [how-sync-works.md](how-sync-works.md#writing-to-trakt).

The matching estimate on the options screen assumes one to two reads per film at `TRAKT_READS_PER_SECOND` in `src/lib/client-api.ts`. Keep it in step with `READ_INTERVAL_MS` in `src/server/read-budget.ts`.

## Browser storage

IndexedDB database `letterboxd-to-trakt`, store `state`:

| Key | Contents |
| --- | --- |
| `import` | The current import |
| `review` | Film matches, review decisions and the import they belong to |
| `options` | What to include |
| `diaryProfile:<account>` | The Letterboxd username last used with that Trakt account |

- Every value carries a version, currently 2, set by `VERSION` in `src/lib/storage.ts`. Raise it only for an incompatible change, because older data is then ignored.
- The older separate `resolutions` and `selection` keys are still read when there is no `review` value. Manual matches carry over. Every film with an old selection, ticked or not, starts left out, because old ticks never recorded which film was approved.
- New matches are saved about once a second during a comparison.
- **Change source** removes the current import and decisions but keeps matches. **Clear saved data** removes everything.
- If IndexedDB isn't available, the app still works but can't resume after a reload.

## Logs

Workers logs and traces are on, and `redact_query_string` in `wrangler.jsonc` keeps OAuth callback codes out of request logs. The app writes these structured events:

| Event | Contents |
| --- | --- |
| `trakt_read_summary` | Kind of read, upstream reads, retries, time spent waiting for the budget, rate-limit responses and duration. Matching adds films requested, films completed and cache hits. |
| `trakt_rate_limited` | Endpoint path, retry delay, response type and Trakt's quota header when it sends one |
| `trakt_signin_failed` | Error message, status and retry delay |

Keep film titles, account names and tokens out of logs. Waiting times from lookups running side by side overlap, so don't add them up as elapsed time.

## Interface

- The landing page shows a history, ratings and watchlist preview with labeled sample films. It works before connecting Trakt, and its artwork is drawn in CSS.
- A skip link leads to the main content. When the stage changes, focus moves to the new stage's heading.
- Light and dark follow the device setting. The completion animation is off when the device asks for reduced motion.
- Manrope and DM Sans are served from `public/fonts`, with their license files alongside.
- A rewatch is any diary entry Letterboxd marks as one, or any later entry for a film already in the diary. The options screen counts each entry once.

## Search and social

Page titles, canonical and Open Graph tags are set in `src/routes/__root.tsx`. The canonical and Open Graph URLs come from the request's own origin, so they follow the site to another domain. `public/robots.txt`, `public/sitemap.xml` and `public/llms.txt` contain the hosted site's address as plain text, so change those by hand if the domain changes. Update `public/llms.txt` when behavior described there changes.
