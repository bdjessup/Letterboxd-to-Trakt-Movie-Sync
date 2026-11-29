import type { LetterboxdImport } from "./types";

/** A rolling feed can lose entries between visits. Watch dates can be backdated, so compare entry IDs. */
export function hasDiaryGap(previous: LetterboxdImport, fresh: LetterboxdImport): boolean {
  if (previous.feed?.possibleGap) return true;
  if (!previous.diary.length || !fresh.diary.length) return false;
  const previousIds = new Set(previous.diary.map((entry) => entry.id));
  return !fresh.diary.some((entry) => previousIds.has(entry.id));
}

/** Derive watched films and, in the absence of ratings.csv, the latest dated ratings. */
export function applyDiaryEntries(
  diary: LetterboxdImport["diary"],
  watched: LetterboxdImport["watched"],
  ratings: LetterboxdImport["ratings"] | null,
) {
  diary.sort((a, b) => a.watchedDate.localeCompare(b.watchedDate));
  for (const entry of diary) {
    watched[entry.filmKey] ??= { date: entry.watchedDate };
    if (ratings && entry.rating !== null) {
      ratings[entry.filmKey] = { rating: entry.rating, date: entry.watchedDate };
    }
  }
}
