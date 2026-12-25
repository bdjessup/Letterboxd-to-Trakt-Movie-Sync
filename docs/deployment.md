# Deployment

For a first setup, including creating a Trakt app, follow the [README](../README.md#deploy-your-own). This page covers how configuration, checks and deploys work.

## Configuration

Set secrets with `npx wrangler secret put <NAME>`, or in `.dev.vars` locally. `.dev.vars` is ignored by git. `src/server/env.ts` checks the values on each request.

| Name | Needed | Notes |
| --- | --- | --- |
| `TRAKT_CLIENT_ID` | Yes | From your Trakt app |
| `SESSION_SECRET` | Yes | At least 32 characters. Changing it signs everyone out. |
| `TRAKT_CLIENT_SECRET` | No | Only used for refreshing and revoking tokens |
| `TRAKT_REDIRECT_URI` | No | Defaults to `<request origin>/api/auth/callback` |
| `TRAKT_API_URL`, `TRAKT_WEB_URL` | No | Only for a mock server. Must be `https`, or `http` on localhost. Never set them in production. |

The Trakt app must list the exact callback address of every place the site runs, for example `https://<your-domain>/api/auth/callback` and `http://localhost:3000/api/auth/callback`.

`wrangler.jsonc` holds the rest: the Worker name, compatibility settings, logging, the `TRAKT_READ_BUDGET` binding and the Durable Object migration. It also names the hosted site's Cloudflare account, so set `account_id` to your own before deploying a fork.

## Checks

`npm run check` runs Biome, type checking and the Vitest tests. `npm run typecheck` first runs `npm run cf-typegen`, which generates the ignored `worker-configuration.d.ts` from `wrangler.jsonc`.

`.github/workflows/ci.yml` runs lint, type checking, tests and a production build on every pull request and every push to `main`, with Node 22.

## Automatic deploys

Merging to `main` deploys the hosted site to production through Cloudflare Workers Builds, which is connected to the GitHub repo. No GitHub workflow deploys.

These settings are in the Cloudflare dashboard. They were last recorded on November 15, 2026, and have not been checked against the live settings since:

- Build command: `npm ci && npm run check && npm run build`, on Node 22. A failed check or build stops the deploy.
- Deploy command: `npx wrangler deploy`.
- Every path is included, so a docs-only change to `main` also redeploys.
- Pull requests and other branches don't deploy.

The build reports its result on the commit as `Workers Builds: letterboxd-to-trakt`. The GitHub `check` job runs separately and does not hold the deploy back. Runtime secrets stay on the Worker and aren't needed by the build.

## Manual deploys

```bash
npm ci
npm run check
npm run deploy
```

`npm run deploy` builds, then runs `wrangler deploy` with the generated `dist/server/wrangler.json`. Secrets already on the Worker are kept.

## Durable Object migration

Wrangler applies the `read-budget-v1` migration, which creates the SQLite-backed `ReadBudget` class, on the first deploy. Add a new migration tag for any later change to the class list. Don't edit an applied one.

## Custom domains and the shared cache

The site needs no custom domain, upload bucket or scheduled job. The one thing a `workers.dev` address may lose is the shared cache of exact film matches: Cloudflare documents the Cache API as working on custom domains. Without it the app does more Trakt searches but gives the same results. Matches saved in each user's browser are not affected.

If you move to a custom domain, add its callback address to the Trakt app and update the address in `public/robots.txt`, `public/sitemap.xml` and `public/llms.txt`.

## Testing against the mock server

`npm run mock:trakt` starts an in-memory Trakt stand-in on port 4010. The [README](../README.md#try-it-without-trakt-credentials) has the `.dev.vars` values. It covers sign-in, search, library pages and writes, uses pages of three items, and answers the fifth search with a 429, so paging and recovery both get exercised. Its data resets when it restarts.

Use the mock to try writes. A real Trakt account receives real changes.
