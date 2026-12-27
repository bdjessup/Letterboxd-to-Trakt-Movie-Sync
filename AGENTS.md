# Letterboxd-to-Trakt-Movie-Sync

## Checks and deploys

- Pull requests run `ci.yml` (lint, typecheck, test and build), and merging to `main` deploys to production through Cloudflare Workers Builds, so never auto-merge.

<!-- home-repo:shared-rules start -->
## Shared rules

These apply in every one of Ben's repos, on top of its own rules. The stricter rule wins. Only Ben changes a rule.

### Write the best solution

- Existing code is not a pattern to copy. Find the simplest design that fully solves the task, and change the code to fit.
- Improve the code the task touches, and delete what your change replaces.
- A refactor bigger than the task gets its own PR first. List problems elsewhere in the PR and leave them alone.
- Keep saved data, APIs that released apps call, and what users see, unless the task is to change them.

### Comments and docs

- Trust code, tests and git history over comments and docs. Fix or delete a wrong one in the same PR. If the code may be what's wrong, ask Ben.
- Comment only a reason or a risk the code can't show, such as an outside service's bug, in a line or two. Leave comments that tools read, such as lint directives and licenses.
- Write a doc only for what the code can't show: setup, releases, outside accounts and limits, legal text, decisions, and anything that could lose data or money. Plans, status and audits go in the PR or a GitHub issue.
- Delete, don't archive: no "outdated" notes, commented-out code or legacy folders. First save any true fact or warning written nowhere else.

### Git and merging

- Name branches for the change, such as `fix-widget-refresh`, never for the agent or tool.
- Every change goes through a pull request. Never push to `main`.
- Auto-merge only when required checks pass and the PR says what changed, why, how it was verified and how to roll it back. Merging needs Ben's go-ahead if the repo runs no PR checks, or if it deploys to production or ships a store build.
- Report real check results, including checks not run. Compare a failure with the base branch before calling it old.

### Production and money

- No production deploys, remote (`--remote`) data changes, store uploads or store metadata pushes without Ben's explicit go-ahead in the current task.
- Be extremely conservative with billing, subscription, in-app purchase and payment code: change only what the task needs, with a test and Ben's review every time. Never create or change store products or prices.
- Never commit secrets. Document secret names only, never values.

### Stack

- Say when you are unsure instead of guessing.
- New work: Cloudflare Workers with TanStack Start, Railway for larger backends, Expo with `@expo/ui` wherever possible. Do not migrate an app's framework or host without Ben's approval.
- Apple platforms: native controls, Liquid Glass and the Human Interface Guidelines. Android: native Material views.
<!-- home-repo:shared-rules end -->
