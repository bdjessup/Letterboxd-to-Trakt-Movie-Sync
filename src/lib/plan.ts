import { localNoonToIso, today } from "./dates";
import { type PlanOptions, selectImportWork } from "./import-work";
import { toTraktRating } from "./matching";
import { type HistoryFilm, planHistory } from "./plan-history";
import type {
  DiaryEntry,
  Film,
  HistoryItem,
  LetterboxdImport,
  LibraryKind,
  RatingItem,
  Resolution,
  ReviewDecisions,
  TraktLibrary,
  WatchlistItem,
} from "./types";

export interface PlannedPlay {
  /** Diary entry id, or null for an undated film. */
  diaryId: string | null;
  date: string;
  watchedAt: string;
  undated: boolean;
}

export type RatingStatus = "none" | "add" | "same" | "conflict" | "overwrite";
export type WatchlistStatus = "none" | "add" | "present" | "watched";
export type FilmStatus = "sync" | "synced" | "not_found" | "unresolved";

export interface FilmPlan {
  film: Film;
  resolution: Resolution | undefined;
  status: FilmStatus;
  /** A fuzzy match the user should confirm before it's synced. */
  needsReview: boolean;
  selected: boolean;
  plays: PlannedPlay[];
  /** Diary entries (or the undated watch) already on Trakt. */
  playsOnTrakt: number;
  /** Diary entries for this film, for display. */
  diaryEntries: number;
  rating: { value: number; stars: number; ratedAt?: string; previous?: number } | null;
  ratingStatus: RatingStatus;
  watchlistStatus: WatchlistStatus;
}

export interface SyncPlan {
  films: FilmPlan[];
  categories: Record<LibraryKind, boolean>;
  counts: {
    toSync: number;
    review: number;
    notFound: number;
    upToDate: number;
    ratingConflicts: number;
  };
}

export type ReviewGroup = "to_sync" | "review" | "not_found" | "up_to_date";

export function reviewGroup(f: FilmPlan): ReviewGroup {
  if (f.status === "not_found" || f.status === "unresolved") return "not_found";
  if (f.needsReview) return "review";
  return f.status === "sync" ? "to_sync" : "up_to_date";
}

function groupDiary(diary: DiaryEntry[]): Map<string, DiaryEntry[]> {
  const byFilm = new Map<string, DiaryEntry[]>();
  const seenIds = new Set<string>();
  for (const entry of diary) {
    if (seenIds.has(entry.id)) continue;
    seenIds.add(entry.id);
    const list = byFilm.get(entry.filmKey);
    if (list) list.push(entry);
    else byFilm.set(entry.filmKey, [entry]);
  }
  return byFilm;
}

export function buildPlan(
  imp: LetterboxdImport,
  resolutions: Record<string, Resolution>,
  library: TraktLibrary,
  options: PlanOptions,
  timeZone: string,
  decisions: ReviewDecisions = {},
): SyncPlan {
  const { films: targets, categories } = selectImportWork(imp, options);
  const diaryByFilm = groupDiary(categories.history ? imp.diary : []);
  const latestDate = today(timeZone);
  const films: FilmPlan[] = [];
  const historyById = new Map<number, HistoryFilm[]>();

  for (const film of targets) {
    const resolution = resolutions[film.key];
    const entries = categories.history ? (diaryByFilm.get(film.key) ?? []) : [];
    const plan: FilmPlan = {
      film,
      resolution,
      status: "unresolved",
      needsReview: false,
      selected: false,
      plays: [],
      playsOnTrakt: 0,
      diaryEntries: entries.length,
      rating: null,
      ratingStatus: "none",
      watchlistStatus: "none",
    };
    films.push(plan);

    if (!resolution) continue;
    if (resolution.status === "not_found") {
      plan.status = "not_found";
      continue;
    }

    const traktId = resolution.movie.trakt;
    plan.needsReview = resolution.confidence === "likely";
    const decision = decisions[film.key];
    plan.selected = decision === undefined ? !plan.needsReview : decision === traktId;
    const existingPlays = library.plays[traktId] ?? [];

    // Rating
    const lbRating = categories.ratings ? imp.ratings[film.key] : undefined;
    if (lbRating) {
      const value = toTraktRating(lbRating.rating);
      const date = lbRating.date ?? entries.at(-1)?.watchedDate ?? null;
      const ratedAt = date && date <= latestDate ? localNoonToIso(date, timeZone) : undefined;
      const previous = library.ratings[traktId];
      plan.rating = { value, stars: lbRating.rating, ratedAt, previous };
      if (previous === value) plan.ratingStatus = "same";
      else if (previous == null) plan.ratingStatus = "add";
      else plan.ratingStatus = options.overwriteRatings ? "overwrite" : "conflict";
    }

    // Watchlist
    if (categories.watchlist && imp.watchlist[film.key]) {
      if (library.watchlist[traktId]) plan.watchlistStatus = "present";
      else if (existingPlays.length > 0) plan.watchlistStatus = "watched";
      else plan.watchlistStatus = "add";
    }

    if (categories.history) {
      const undatedDate =
        options.undated && entries.length === 0 ? imp.watched[film.key]?.date : undefined;
      if (entries.length > 0 || undatedDate !== undefined) {
        const historyFilm = { plan, entries, undatedDate };
        const history = historyById.get(traktId);
        if (history) history.push(historyFilm);
        else historyById.set(traktId, [historyFilm]);
      }
    }
  }

  for (const [traktId, history] of historyById) {
    planHistory(history, library.plays[traktId] ?? [], options, timeZone, latestDate);
  }

  for (const plan of films) {
    if (plan.resolution?.status !== "matched") continue;
    const hasChanges =
      plan.plays.length > 0 ||
      plan.ratingStatus === "add" ||
      plan.ratingStatus === "overwrite" ||
      plan.watchlistStatus === "add";
    plan.status = hasChanges ? "sync" : "synced";
    if (!hasChanges) plan.selected = false;
  }

  const counts = { toSync: 0, review: 0, notFound: 0, upToDate: 0, ratingConflicts: 0 };
  for (const f of films) {
    const group = reviewGroup(f);
    if (group === "to_sync") counts.toSync++;
    else if (group === "review") counts.review++;
    else if (group === "not_found") counts.notFound++;
    else counts.upToDate++;
    if (f.ratingStatus === "conflict") counts.ratingConflicts++;
  }

  films.sort((a, b) => a.film.title.localeCompare(b.film.title));
  return { films, counts, categories };
}

export interface SyncRequests {
  history: HistoryItem[];
  ratings: RatingItem[];
  watchlist: WatchlistItem[];
}

/** Turn the selected films' changes into Trakt requests, dropping duplicates. */
export function buildRequests(plan: SyncPlan): SyncRequests {
  const history = new Map<string, HistoryItem>();
  const ratings = new Map<number, RatingItem>();
  const watchlist = new Map<number, WatchlistItem>();

  for (const f of plan.films) {
    if (!f.selected || f.resolution?.status !== "matched") continue;
    const trakt = f.resolution.movie.trakt;
    for (const play of f.plays) {
      const entry = play.diaryId === null ? `undated:${play.watchedAt}` : `diary:${play.diaryId}`;
      history.set(`${trakt}@${entry}`, { trakt, watchedAt: play.watchedAt });
    }
    if (f.rating && (f.ratingStatus === "add" || f.ratingStatus === "overwrite")) {
      const prev = ratings.get(trakt);
      if (!prev || (f.rating.ratedAt ?? "") > (prev.ratedAt ?? "")) {
        ratings.set(trakt, { trakt, rating: f.rating.value, ratedAt: f.rating.ratedAt });
      }
    }
    if (f.watchlistStatus === "add") watchlist.set(trakt, { trakt });
  }

  return {
    history: [...history.values()],
    ratings: [...ratings.values()],
    watchlist: [...watchlist.values()],
  };
}

export function countRequests(r: SyncRequests): number {
  return r.history.length + r.ratings.length + r.watchlist.length;
}
