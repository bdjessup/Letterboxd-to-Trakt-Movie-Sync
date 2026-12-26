# Deployment

The [README](../README.md#deploy-your-own) covers a first setup and lists the configuration names.

Merging to `main` deploys the hosted site to production through Cloudflare Workers Builds, including a docs change. Pull requests don't deploy. To undo a release, revert its pull request.

These settings are in the Cloudflare dashboard. Last recorded on November 15, 2026, and not checked since:

- Build command: `npm ci && npm run check && npm run build`, on Node 22. A failed check stops the deploy.
- Deploy command: `npx wrangler deploy`.

## Careful with

- **`SESSION_SECRET`:** changing it signs everyone out.
- **`TRAKT_API_URL` and `TRAKT_WEB_URL`:** for the mock server only. Never set them in production.
- **Durable Object migrations:** never edit one that has been applied. Add a new tag for any later change to the class list.
- **Callback addresses:** the Trakt app must list the exact address of every place the site runs, such as `https://<your-domain>/api/auth/callback`.
- **Trying writes:** use `npm run mock:trakt`. A real Trakt account receives real changes.

## Changing the domain

Add the new callback address to the Trakt app, and update the address in `public/robots.txt`, `public/sitemap.xml` and `public/llms.txt`.

Film matches are shared between users through Cloudflare's Cache API, which is documented as working on custom domains. On a `workers.dev` address the app may do more Trakt searches, with the same results.
