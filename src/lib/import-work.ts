import { type Film, type LetterboxdImport, LIBRARY_KINDS, type LibraryKind } from "./types";

export interface PlanOptions {
  history: boolean;
  /** Include films marked watched without a diary entry. */
  undated: boolean;
  ratings: boolean;
  watchlist: boolean;
  /** Skip adding plays for films already watched on Trakt. */
  skipWatchedFilms: boolean;
  overwriteRatings: boolean;
}

export const DEFAULT_OPTIONS: PlanOptions = {
  history: true,
  undated: false,
  ratings: true,
  watchlist: true,
  skipWatchedFilms: false,
  overwriteRatings: false,
};

/** The films selected by this export and the Trakt lists needed to compare them. */
export function selectImportWork(imported: LetterboxdImport, options: PlanOptions) {
  const films = new Map<string, Film>();
  const categories = { history: false, ratings: false, watchlist: false };
  function include(key: string, kind: LibraryKind) {
    const film = imported.films[key];
    if (film) {
      films.set(key, film);
      categories[kind] = true;
    }
  }

  if (options.history) {
    for (const entry of imported.diary) include(entry.filmKey, "history");
    if (options.undated) for (const key of Object.keys(imported.watched)) include(key, "history");
  }
  if (options.ratings) for (const key of Object.keys(imported.ratings)) include(key, "ratings");
  if (options.watchlist)
    for (const key of Object.keys(imported.watchlist)) include(key, "watchlist");

  return {
    films: [...films.values()],
    categories,
    // Existing plays protect watched films from being added to the watchlist.
    libraryKinds: LIBRARY_KINDS.filter(
      (kind) => categories[kind] || (kind === "history" && categories.watchlist),
    ),
  };
}
