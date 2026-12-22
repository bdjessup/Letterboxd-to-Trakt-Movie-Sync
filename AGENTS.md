# Letterboxd-to-Trakt-Movie-Sync

## Documentation

<!-- home-repo:docs-policy start -->
- Project docs live in this repo as Markdown. Start at `docs/README.md`, which lists every doc.
- Read the docs for the area you're changing first. In the same PR, update them for changes to behavior, setup/run steps, environment names, architecture, data/migrations, integrations, or releases/deployments. If no doc fits, add one in `docs/` and list it in `docs/README.md`.
- If a doc and the code disagree, go by the code and fix the doc.
- Plans and roadmaps go in `docs/plans/`. Update or delete them when the work ships. Don't keep a changelog; pull requests and git history are the record.
- Notion only holds trackers that bots write across all repos, such as changelogs, release status and usage numbers. Don't write docs there, and don't copy those trackers here.
- Never include secret values.
<!-- home-repo:docs-policy end -->

## Checks and deploys

- Pull requests run `ci.yml` (lint, typecheck, test and build), and merging to `main` deploys to production through Cloudflare Workers Builds, so never auto-merge.

## Shared rules

These rules apply in every one of Ben's repos. Repo-specific rules in this file add to them.

### Git and merging

- Name branches for what the change does, for example `fix-widget-refresh` or `add-export-button`. Never put the agent's or tool's name in a branch name (no `claude/`, `codex/`, `cursor/`, `copilot/` or `gemini/`).
- Every change goes through a pull request. Never push to `main`.
- Auto-merge is allowed only when required checks pass and the PR description documents what changed, why, how it was verified and how to roll it back.
- Do not auto-merge when the repo runs no checks on pull requests, or when merging deploys to production or ships a store build. Those merges need Ben's go-ahead.
- Report actual check results and say which checks were not run. Do not assume a failure already existed; compare with the base branch.

### Production and money

- No production deploys, remote (`--remote`) data changes, store uploads or store metadata pushes without Ben's explicit go-ahead in the current task.
- Be extremely conservative with billing, subscription, in-app purchase and payment code. Every change needs Ben's review and a test. Never create or change store products or prices.
- Never commit secrets. Document secret names only, never values.

### Working style

- Say when you are unsure instead of guessing.
- Default stack for new work: Cloudflare Workers with TanStack Start on the web, Railway for larger backends, and Expo with `@expo/ui` wherever possible for mobile. Do not migrate an existing app's framework or host without Ben's approval.
- On Apple platforms, follow Apple's Human Interface Guidelines and use native controls and Liquid Glass. On Android, keep native Material views.
