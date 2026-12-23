# How the sync works

The app copies Letterboxd diary entries, ratings and watchlist films to Trakt. Nothing is written to Trakt until the user has seen the changes and chosen **Sync to Trakt**.

A run has these stages, held in `src/hooks/use-sync-engine.ts`:

1. **Upload**: choose a source.
2. **Options**: choose what to include.
3. **Analyzing**: read the Trakt library and match films.
4. **Review**: check the proposed changes.
5. **Syncing**: send the approved changes.
6. **Done**: show what was added and what went wrong.

## Sources

### Letterboxd export

The ZIP or a single CSV is parsed in the browser by `src/lib/letterboxd.ts` and never uploaded.

- Files read: `diary.csv`, `ratings.csv`, `watched.csv` and `watchlist.csv`. If the ZIP was repacked with an extra folder, the copy nearest the top is used.
- Folders ignored: `deleted`, `orphaned`, `likes` and `lists`.
- Limits: the upload can be up to 50 MiB, and the CSVs read from a ZIP can total up to 100 MiB once decompressed.
- If there is no `ratings.csv`, ratings come from the latest rated diary entry for each film.
- Films are identified across files by normalized title and year, because the export has no TMDB or IMDb IDs.

### Public diary

A signed-in user can enter a public Letterboxd username or profile URL and choose **Check recent diary**. The Worker (`src/server/letterboxd-feed.ts`) reads that profile's public RSS feed and returns normalized film data. If the feed has films to compare, the comparison starts straight away with the saved options, and the usual review follows.

- The Worker takes only a validated username and builds the feed URL itself. It doesn't follow redirects, stops after 15 seconds and refuses feeds over 4 MiB.
- The feed supplies watch dates, separate rewatches, and ratings attached to dated film entries. TV entries are skipped.
- A full export is still needed for older or private entries, ratings without a dated entry, undated watches and the watchlist.
- The feed is a rolling window. If two checks have no entry IDs in common, the app warns that entries may have been missed and suggests an export (`hasDiaryGap` in `src/lib/diary.ts`). Entry IDs are compared rather than dates because a watch date can be backdated.
- Checks run on demand while the site is open. There is no scheduled job.
- The browser remembers the profile separately for each Trakt account.

## What gets read

`selectImportWork` in `src/lib/import-work.ts` decides, from the source and the options, which films need a match and which Trakt lists to read:

| Included | Trakt lists read |
| --- | --- |
| Diary entries, or undated watches when that option is on | History |
| Ratings | Ratings |
| Watchlist | Watchlist and history, so watched films aren't added to the watchlist |

A category with nothing in it is not read at all. For example, a file with only `watched.csv` causes no Trakt reads until undated watches are turned on.

`compareImport` in `src/lib/compare-import.ts` then reads each list page by page, reuses matches it can take from the library, and sends the rest to the Worker in batches of 8.

## Matching films

Each film ends up as `exact`, `likely`, `manual` or not found. The rules are in `src/lib/matching.ts`, `src/lib/library-matches.ts` and `src/server/resolve.ts`.

1. **Saved matches** from earlier runs in this browser are reused. Manual matches are never replaced by automatic ones. Films saved as not found, including ones the user marked **It's not on Trakt**, are looked up again.
2. **The Trakt library** comes next. A film already returned in a history, ratings or watchlist page is reused without a search when its normalized title and year name one Trakt ID.
3. **Trakt search** handles what is left: first with the year, then without it if that gave no exact match, to catch off-by-one release years. That is one or two reads per film.

Exact means the normalized title and a known year are the same and only one distinct Trakt ID has them. Normalizing ignores case, accents and punctuation. Repeated results for the same ID count once.

These are likely, not exact:

- Two Trakt IDs share the title and year.
- The library and a saved match disagree about which film it is.
- The year is off by one or unknown, or the title is only close.
- It is Trakt's top hit for the right year but the display title differs, which is often a translation.

Likely matches appear under **Check matches** and are left out until the user approves them.

Exact search matches are cached at the edge for 30 days and shared between users (see [the note on custom domains](deployment.md#custom-domains-and-the-shared-cache)). Likely and manual matches are not put in that cache.

## Working out the changes

`src/lib/plan.ts` builds one plan that both the Review screen and the write requests use. `src/lib/plan-history.ts` handles plays.

### Plays

- Every diary entry should have one play on its watch date, in the user's Trakt time zone (or the browser's if Trakt gives none).
- An existing play covers one entry, so separate rewatches are kept.
- A Trakt play stored at exactly midnight UTC can cover either its UTC date or its local date.
- If two Letterboxd titles point to the same Trakt film, their entries are reconciled together. Selected films claim existing plays first.
- New plays are dated to noon local time, which keeps them on the right day. Trakt removes duplicate plays by minute, so further plays on that date move to the next free minute. Entries dated in the future are skipped, and today's plays are never later than now.
- **Skip films already watched on Trakt** adds plays only for films with no plays at all.

### Undated watches

Off by default. When on, a film marked watched without a diary entry gets one play dated to the day it was marked, but only if it has no plays yet.

### Ratings

Half-stars double to Trakt's 1 to 10 scale. A different rating already on Trakt is kept unless **Replace different Trakt ratings** is on.

### Watchlist

A film is added unless it is already on the Trakt watchlist or already watched there.

## Review decisions

Films are grouped into **To sync**, **Check matches**, **Not found** and **Up to date**.

- An approval stores the Trakt ID that was approved, not just a tick. If the match later changes to another film, the old approval doesn't carry over.
- `false` records that the user left the film out.
- A manual match and its approval are saved in one IndexedDB transaction, so a reload can't restore one without the other.
- Loading an export, even the same one again, or a different diary clears decisions but keeps matches. Refreshing the same diary keeps both.
- Saves merge with edits made in another tab rather than overwriting them. See `src/lib/review-state.ts`.

## Writing to Trakt

`executeSync` in `src/lib/execute-sync.ts` sends only the selected changes.

- Order: history, then ratings, then watchlist.
- Batches of up to 100 items, with at least 1.2 seconds between writes.
- Trakt's account limit response (HTTP 420) skips the rest of that category and carries on with the others. Any other error stops the run.
- A write is repeated only when Trakt certainly didn't apply it: a rate-limit response (429) or a rejected token (401). After a network or server failure the write may already have landed, so it is never replayed. **Check again** compares with Trakt and shows what is left.

## Stopping and resuming

- Stopping a comparison keeps the films matched so far. Stopping a sync keeps the counts for writes Trakt has acknowledged.
- A matching batch that fails partway returns the films it finished, and only the unfinished ones are retried.
- If a new run replaces an old one, late progress or results from the old run are ignored.
- When Trakt asks for a pause, the app shows a countdown and carries on by itself.

Large first imports can take tens of minutes because of Trakt's read limit. Later runs reuse saved matches and are much faster.

## Tests

The rules above are covered by `plan.test.ts`, `matching.test.ts`, `match-confidence.test.ts`, `library-matches.test.ts`, `resolve-pending.test.ts`, `review-state.test.ts`, `letterboxd.test.ts`, `dates.test.ts`, `client-api.test.ts` and `sync-runs.test.ts` in `src/lib/`, and by `resolve.test.ts`, `letterboxd-feed.test.ts` and `trakt.test.ts` in `src/server/`. `sync-runs.test.ts` runs whole comparisons and writes with fake adapters, so change it when the order, batching or recovery rules change.
